"use client";

import { useSyncExternalStore } from "react";

import { AppearanceSegmented } from "@/components/tasteKit/TasteKit";
import { readAppearance, saveAppearance, subscribeAppearance } from "@/lib/appearance";

/** The account menu's light, dark or auto row (Taste Law 36). */
export function AppearanceRow() {
  const value = useSyncExternalStore(subscribeAppearance, readAppearance, () => "system" as const);
  return <AppearanceSegmented value={value} onChange={saveAppearance} />;
}
