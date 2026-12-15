"use client";

import { Badge } from "@/components/ui/badge";
import { TabsList, TabsTrigger } from "@/components/ui/tabs";

type MoveWorkspaceTab = {
  value: string;
  label: string;
  description?: string;
  count?: number | string;
  countLabel?: string;
  /** The panel's id, when it carries its own for deep links. */
  panelId?: string;
};

export function MoveWorkspaceTabList({
  tabs,
  activeValue,
  ariaLabel = "Workspace task views",
}: {
  tabs: MoveWorkspaceTab[];
  activeValue?: string;
  ariaLabel?: string;
}) {
  const activeTab = tabs.find((tab) => tab.value === activeValue);

  return (
    <div className="space-y-2">
      <div className="overflow-x-auto pb-1">
        <TabsList className="h-auto min-h-[50px] min-w-max" aria-label={ariaLabel}>
          {tabs.map((tab) => {
            const hasCount = tab.count !== undefined;
            return (
              <TabsTrigger
                key={tab.value}
                value={tab.value}
                {...(tab.panelId ? { "aria-controls": tab.panelId } : null)}
                className="min-h-11 min-w-11 gap-2 px-3 text-muted-foreground"
                aria-label={
                  hasCount
                    ? `${tab.label}: ${tab.countLabel ?? tab.count}`
                    : undefined
                }
              >
                {tab.label}
                {hasCount ? (
                  <Badge
                    variant={
                      activeValue === tab.value ? "secondary" : "outline"
                    }
                    className="h-5 min-w-5 px-1"
                  >
                    {tab.count}
                  </Badge>
                ) : null}
              </TabsTrigger>
            );
          })}
        </TabsList>
      </div>
      {activeTab?.description ? (
        <p className="sr-only">{activeTab.description}</p>
      ) : null}
    </div>
  );
}
