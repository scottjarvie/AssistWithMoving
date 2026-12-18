import { MovingIcon } from "@/components/icons/MovingIcon";
import { PromptLevelPips } from "@/components/tasteKit/TasteKit";
import { CopyPromptButton } from "./copy-prompt-button";
import type { MovingPrompt } from "./moving-prompts";
import "./moving-prompt-ladder.css";

/** Hover hint for the depth pips; the key above the list says the same in words. */
const levelHint: Record<MovingPrompt["level"], string> = {
  1: "Quick ask",
  2: "Takes a little digging",
  3: "Deep dive",
};

/**
 * Prompt ladder v2 (Law 42): the subject's drawn glyph, a short bold title with
 * the depth pips beside it, the prompt under that, and a quiet copy button. The
 * synced Taste Kit (0.2.1) has no titled row, so the row is Moving's own, built
 * from the kit's pips, key and icon button. Only the copy button needs
 * JavaScript; the glyphs arrive as HTML.
 *
 * `titles={false}` where a heading just above already names the prompt's part.
 */
export function MovingPromptLadder({
  prompts,
  label,
  titles = true,
}: {
  prompts: readonly MovingPrompt[];
  label: string;
  titles?: boolean;
}) {
  return (
    <div>
      <p className="awk-ladder-key">
        <span className="sr-only">Depth: </span>
        <PromptLevelPips level={1} decorative />
        <span>Quick</span>
        <span aria-hidden="true">→</span>
        <span className="sr-only"> to </span>
        <span>Deep</span>
        <PromptLevelPips level={3} decorative />
      </p>
      <ol className="moving-ladder" aria-label={label}>
        {prompts.map(({ level, title, prompt, icon }) => (
          <li key={prompt} className="moving-ladder-row" data-level={level}>
            <span className="moving-ladder-glyph">
              <MovingIcon id={icon} size={26} />
            </span>
            <div className="moving-ladder-body">
              <div className="moving-ladder-title">
                {titles ? <strong>{title}</strong> : null}
                <span title={levelHint[level]}>
                  <PromptLevelPips level={level} />
                </span>
              </div>
              {/* Prompts show whole: they are short, and the end is often the point. */}
              <div className="moving-ladder-prompt">{prompt}</div>
            </div>
            <CopyPromptButton prompt={prompt} title={title} />
          </li>
        ))}
      </ol>
    </div>
  );
}
