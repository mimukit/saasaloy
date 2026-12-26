import { useCallback, useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";

import { Sheet, SheetPopup, SheetTitle } from "@repo/ui/components/shell/sheet";
import { dismissesDetail } from "@repo/ui/lib/shell/detail-dismiss";
import { useMediaQuery } from "@repo/ui/lib/shell/use-media-query";
import { cn } from "@repo/ui/lib/utils";

// What a route renders inside the shell's content panel: a column for the page itself,
// and — when the route has a row selected — a detail panel beside it.
//
// The detail node is a prop rather than a component this layout builds, because the
// selection belongs to the route. The route knows which row is open, what its fields are,
// and what closing the panel means; this file knows only where the node goes.
//
// Where it goes depends on the width. At `md` and up it docks as a column at the right of
// the content panel, behind a hairline. Below `md` there is no room for a second column,
// so the SAME node renders in a bottom sheet over the list. One node, two placements, so
// the two can never drift apart.
//
// `detail` doubles as the open state: a route that clears its selection passes
// `undefined`, and both the side panel and the sheet close. There is no second boolean
// to keep in step.
//
// The docked panel outlives `detail` by one transition. A cleared `detail` leaves nothing to
// draw, so the layout keeps the last node it was given and renders that one, inert, until
// the exit transition ends. Its width never animates: the table beside it would reflow on
// every frame.

// The width is read in JavaScript through `useMediaQuery("md")`, the same call DataTable
// and the sidebar make, rather than with CSS. `md:hidden` on the sheet would still mount
// it, and a mounted sheet traps focus and paints a backdrop even while it is invisible, so
// the detail panel would be modal at desktop. Reading the breakpoint lets one of the two
// placements render and the other not exist at all. The hook's server snapshot is
// `false`; each shell app is a client-rendered SPA, so that value is never used.

export function PageLayout({
  children,
  detail,
  detailLabel,
  onDetailClose,
  className,
}: {
  children: ReactNode;
  /** The detail panel, or `undefined` when nothing is selected. */
  detail?: ReactNode;
  /** The sheet's accessible name below `md`, e.g. the selected user's name. */
  detailLabel?: string;
  /**
   * Called when the sheet is dismissed below `md`, and at `md` and up when a click lands on
   * the list column outside a row or a control. The route clears its selection.
   */
  onDetailClose?: () => void;
  className?: string;
}) {
  const isDesktop = useMediaQuery("md");
  const open = detail !== undefined && detail !== null;

  const columnRef = useRef<HTMLDivElement>(null);
  const dockRef = useRef<HTMLElement>(null);
  // The last open detail, or `null` once the panel has left. Set during render, so the
  // panel never paints a frame without its content.
  const [lastDetail, setLastDetail] = useState<ReactNode>(null);
  if (open && detail !== lastDetail) {
    setLastDetail(detail);
  }
  const present = open || lastDetail !== null;
  const leaving = present && !open;

  useEffect(() => {
    let cancelled = false;
    const unmountAfterExit = async (): Promise<void> => {
      // Empty when nothing transitions, such as below `md`, where no dock is mounted.
      const animations = dockRef.current?.getAnimations() ?? [];
      await Promise.allSettled(
        animations.map(async (animation) => {
          await animation.finished;
        })
      );
      if (!cancelled) {
        setLastDetail(null);
      }
    };
    if (leaving) {
      void unmountAfterExit();
    }
    // A reopen during the exit runs this, so the wait it cancels cannot unmount the panel.
    return () => {
      cancelled = true;
    };
  }, [leaving]);

  // A native listener, not `onClick`: React bubbles a click in a portal to the component
  // that rendered it, so a menu or a dialog the page opens would close the panel. A native
  // click bubbles through the DOM, where a portal is not inside this column.
  useEffect(() => {
    const column = columnRef.current;
    const onClick = (event: MouseEvent): void => {
      if (
        event.target instanceof Element &&
        dismissesDetail(event.target, column, window.getSelection())
      ) {
        onDetailClose?.();
      }
    };
    if (isDesktop && open) {
      column?.addEventListener("click", onClick);
    }
    return () => {
      column?.removeEventListener("click", onClick);
    };
  }, [isDesktop, open, onDetailClose]);

  const handleOpenChange = useCallback(
    (next: boolean) => {
      if (!next) {
        onDetailClose?.();
      }
    },
    [onDetailClose]
  );

  return (
    // Clipped sideways, so the panel sliding in from the right adds no scrollbar.
    <div className={cn("flex min-h-0 flex-1 overflow-x-clip", className)}>
      <div ref={columnRef} className="flex min-h-0 min-w-0 flex-1 flex-col">
        {children}
      </div>

      {isDesktop && present ? (
        <aside
          ref={dockRef}
          data-closing={leaving ? "" : undefined}
          inert={leaving}
          // The fade stays under reduced motion; only the slide is dropped.
          className="border-border flex w-80 shrink-0 border-l transition-[opacity,translate] duration-200 ease-out data-closing:opacity-0 data-closing:duration-150 motion-safe:data-closing:translate-x-4 lg:w-96 starting:opacity-0 motion-safe:starting:translate-x-4"
        >
          {open ? detail : lastDetail}
        </aside>
      ) : null}

      {isDesktop ? null : (
        <Sheet open={open} onOpenChange={handleOpenChange}>
          <SheetPopup
            side="bottom"
            variant="inset"
            showCloseButton={false}
            // The detail node brings its own header and close control, so the sheet only
            // positions it, rounds it and supplies the backdrop.
            className="max-h-[85dvh] overflow-hidden"
          >
            <SheetTitle className="sr-only">
              {detailLabel ?? "Details"}
            </SheetTitle>
            {detail}
          </SheetPopup>
        </Sheet>
      )}
    </div>
  );
}
