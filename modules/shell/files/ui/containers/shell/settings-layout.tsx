import type { ComponentType, ReactElement, ReactNode } from "react";

import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "@repo/ui/components/shell/select";
import type { ShellLink } from "@repo/ui/containers/shell/shell-nav";
import { useMediaQuery } from "@repo/ui/lib/shell/use-media-query";

// The Settings frame: a column of settings pages beside the page itself. Each app's
// AppShell wraps the outlet in it when the current path is a settings row, so a settings
// page renders as any other page and never imports this file.
//
// Below `md` there is no room for the column, so the same rows become a Select above the
// page. The width is read in JavaScript, as PageLayout reads it, so only one of the two
// controls exists at a time and the keyboard never reaches a hidden one.

/** One settings page as the frame lists it. */
export interface SettingsLayoutItem {
  readonly to: string;
  readonly label: string;
  readonly icon: ComponentType<{ className?: string }>;
  /**
   * The heading the row sits under. Rows of one section render together, in the order the
   * first of each comes, and the headings show only when the rows name two or more.
   */
  readonly section: string;
}

/** The rows grouped by section, each section where its first row comes. */
function sectionsOf(
  items: readonly SettingsLayoutItem[]
): { label: string; items: SettingsLayoutItem[] }[] {
  const sections: { label: string; items: SettingsLayoutItem[] }[] = [];
  for (const item of items) {
    let section = sections.find(
      (candidate) => candidate.label === item.section
    );
    if (section === undefined) {
      section = { label: item.section, items: [] };
      sections.push(section);
    }
    section.items.push(item);
  }
  return sections;
}

const ROW =
  "text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:ring-ring aria-[current=page]:bg-accent aria-[current=page]:text-foreground flex h-8 items-center gap-2.5 rounded-md px-2.5 text-sm outline-none focus-visible:ring-2 aria-[current=page]:font-medium [&_svg]:size-4 [&_svg]:shrink-0";

export function SettingsLayout({
  items,
  current,
  link: SettingsLink,
  onSelect,
  title = "Settings",
  children,
}: {
  items: readonly SettingsLayoutItem[];
  /** The `to` of the settings page on screen. */
  current: string;
  link: ShellLink;
  /** Opens a page picked in the narrow-screen Select. The app passes its router's navigate. */
  onSelect: (to: string) => void;
  /** The heading over the column and the Select's accessible name. */
  title?: string;
  children: ReactNode;
}): ReactElement {
  const isDesktop = useMediaQuery("md");
  const sections = sectionsOf(items);

  if (!isDesktop) {
    return (
      <div data-slot="settings-layout" className="flex min-h-0 flex-1 flex-col">
        <div className="px-4 pt-4">
          <Select
            items={items.map((item) => ({ value: item.to, label: item.label }))}
            value={current}
            onValueChange={(next: string | null) => {
              if (next !== null && next !== current) {
                onSelect(next);
              }
            }}
          >
            <SelectTrigger aria-label={title} className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectPopup>
              {items.map((item) => (
                <SelectItem key={item.to} value={item.to}>
                  {item.label}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        </div>
        <div className="flex min-h-0 flex-1 flex-col">{children}</div>
      </div>
    );
  }

  return (
    <div data-slot="settings-layout" className="flex min-h-0 flex-1">
      <nav
        aria-label={title}
        className="border-border flex w-60 shrink-0 flex-col gap-4 overflow-auto border-r p-3"
      >
        <h2 className="px-2.5 pt-2 text-base font-semibold">{title}</h2>
        {sections.map((section) => (
          <div key={section.label} className="flex flex-col gap-0.5">
            {sections.length < 2 ? null : (
              <p className="text-muted-foreground px-2.5 pb-1 text-xs font-medium">
                {section.label}
              </p>
            )}
            <ul className="flex flex-col gap-0.5">
              {section.items.map((item) => {
                const Icon = item.icon;
                return (
                  <li key={item.to}>
                    <SettingsLink
                      to={item.to}
                      exact={item.to === "/"}
                      className={ROW}
                    >
                      <Icon />
                      <span className="truncate">{item.label}</span>
                    </SettingsLink>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">{children}</div>
    </div>
  );
}
