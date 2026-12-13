import type { Metadata } from "next";

import { SettingsFeatureSections } from "@/components/settings-feature-sections";

export const metadata: Metadata = {
  title: "Settings",
};

export default function SettingsPage() {
  return (
    <div className="p-4 sm:p-6">
      <div className="mb-6 max-w-3xl">
        <h2 className="manifest-title">Settings</h2>
      </div>
      <SettingsFeatureSections />
    </div>
  );
}
