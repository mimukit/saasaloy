import type { ReactNode, Ref } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { NotificationMenu } from "../../../../modules/notification/files/ui/blocks/notification/notification-menu";
import type { NotificationMenuState } from "../../../../modules/notification/files/ui/blocks/notification/notification-menu";

interface PopupProps {
  children: ReactNode;
  initialFocus?: unknown;
  ref?: Ref<HTMLDivElement>;
}

const popup = vi.hoisted(() => ({ props: undefined as unknown }));

// The popover draws nothing on the server, so the test reads the props the menu gives it.
vi.mock(import("@repo/ui/components/shell/popover"), () => ({
  Popover: ({ children }: { children: ReactNode }) => children,
  PopoverPopup: (props: PopupProps) => {
    popup.props = props;
    return props.children;
  },
  PopoverTitle: ({ children }: { children: ReactNode }) => children,
  PopoverTrigger: ({ children }: { children: ReactNode }) => children,
}));

function popupProps(state: NotificationMenuState): PopupProps {
  renderToStaticMarkup(
    <NotificationMenu
      count={1}
      items={[]}
      onMarkAllRead={() => {}}
      onRetry={() => {}}
      onSelect={() => {}}
      open
      state={state}
    />
  );
  return popup.props as PopupProps;
}

describe("the notification menu's first focus", () => {
  it("is the popup itself while the rows load, not the footer link", () => {
    const { initialFocus, ref } = popupProps("loading");

    expect(initialFocus).toBeDefined();
    expect(initialFocus).toBe(ref);
  });

  it("is the first control once there is something to read", () => {
    expect(popupProps("ready").initialFocus).toBeUndefined();
    expect(popupProps("error").initialFocus).toBeUndefined();
  });
});
