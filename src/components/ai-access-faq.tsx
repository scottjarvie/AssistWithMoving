import policy from "../../shared/ai-connection-policy.json";
import { INLINE_LINK } from "@/lib/inline-link";

/** The answer body only: the FAQ entry around it already asks the question. */
export function AiAccessFaq() {
  return (
    <div className="max-w-3xl space-y-3 px-5 pb-5 text-sm leading-7 text-muted-foreground">
      <p>{policy.answer}</p>
      <p>
        <a className={INLINE_LINK} href="/settings/ai">
          Settings → AI
        </a>
      </p>
    </div>
  );
}
