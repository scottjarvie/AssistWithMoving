"use client";

// Shared sort dropdown used by the Spaces & Transport detail list, the Items
// page, and the Movable Units page. Options + labels come from inventory-sort.ts
// so the three surfaces stay identical.

import { ArrowUpDown, Check } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { INVENTORY_SORT_OPTIONS, type SortFieldId } from "@/lib/inventory-sort";
import { cn } from "@/lib/utils";

export function SortMenu({
  value,
  onChange,
  disabled,
  align = "end",
  options = INVENTORY_SORT_OPTIONS,
}: {
  value: SortFieldId;
  onChange: (field: SortFieldId) => void;
  disabled?: boolean;
  align?: "start" | "end";
  /**
   * The orders to offer. A table view passes only the orders its column
   * headers cannot give (Law 26: tables sort from their headers; the menu is
   * for list and card views and for values that are not columns).
   */
  options?: readonly (typeof INVENTORY_SORT_OPTIONS)[number][];
}) {
  const active = INVENTORY_SORT_OPTIONS.find((option) => option.id === value);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="min-h-11 min-w-11"
          aria-label={`Sort by ${active?.label ?? "field"}`}
          disabled={disabled}
        >
          <ArrowUpDown aria-hidden="true" />
          <span className="hidden sm:inline">Sort:&nbsp;</span>
          <span className="hidden sm:inline">{active?.short ?? "Sort"}</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align={align} className="w-56">
        <DropdownMenuLabel>Sort by</DropdownMenuLabel>
        <DropdownMenuSeparator />
        {options.map((option) => (
          <DropdownMenuItem
            key={option.id}
            onSelect={() => onChange(option.id)}
            className="justify-between"
          >
            {option.label}
            <Check
              aria-hidden="true"
              className={cn(
                "size-4",
                option.id === value ? "opacity-100" : "opacity-0",
              )}
            />
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
