import type { Metadata } from "next";

import { AiConnectionManager } from "@/components/ai-connection-manager";
import { AiFamilyTabs } from "@/components/ai-family-tabs";

export const metadata: Metadata = {
  title: "AI connections",
};

export default function SettingsAiPage() {
  return (
    <div className="mx-auto max-w-3xl p-4 sm:p-6">
      <AiFamilyTabs current="connection" className="mb-5 block" />
      <div className="mb-5">
        <h1 className="manifest-title">
          Your AI, and what it may do
        </h1>
      </div>
      <AiConnectionManager />
    </div>
  );
}
