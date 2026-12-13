import { MovingIcon } from "@/components/icons/MovingIcon";
import { PromptLadder } from "@/components/tasteKit/TasteKit";
import type { MovingPrompt } from "./moving-prompts";

/** The shared prompt ladder with Moving's record glyphs as its drawings. */
export function MovingPromptLadder({
  prompts,
  label,
}: {
  prompts: readonly MovingPrompt[];
  label: string;
}) {
  return (
    <PromptLadder
      label={label}
      prompts={prompts.map(({ level, prompt, icon }) => ({
        level,
        prompt,
        art: <MovingIcon id={icon} size={36} />,
      }))}
    />
  );
}
