export const REPORTED_MODEL_HEADERS = ["X-AI-Model", "X-MCP-Model", "X-Model"] as const;

/** Accept bounded model labels and discard credential-shaped values in full. */
export function modelLabel(value: unknown): string | undefined {
  if (typeof value !== "string" || value.length > 80 || /\p{Cc}/u.test(value)) return;
  const label = value.trim();
  if (!/^(?:claude|opus|sonnet|haiku|gpt|o[0-9]+|chatgpt|gemini|gemma|grok|llama|mistral|mixtral|codex|deepseek|qwen|command)\b[a-z0-9 .()-]*$/i.test(label)) return;
  if (/\b(?:bearer|token|secret|password|oauth|key|sk|client|session)\b|[a-z0-9]{13}|[a-f0-9]{8}-[a-f0-9]{4}/i.test(label)) return;
  return label;
}

function field(value: unknown, key: string): unknown {
  return value && typeof value === "object" && !Array.isArray(value) && Object.hasOwn(value, key)
    ? (value as Record<string, unknown>)[key] : undefined;
}

/** Read one call's self-reported label from its protocol metadata or headers. */
export function readReportedModel(paramsMeta: unknown, envelopeMeta: unknown, headers: Headers): string | undefined {
  for (const meta of [paramsMeta, envelopeMeta]) {
    const info = field(meta, "io.modelcontextprotocol/clientInfo");
    for (const value of [field(meta, "model"), field(meta, "agentModel"), field(info, "model"), field(info, "agentModel")]) {
      const label = modelLabel(value);
      if (label) return label;
    }
  }
  for (const header of REPORTED_MODEL_HEADERS) {
    const label = modelLabel(headers.get(header));
    if (label) return label;
  }
}
