// Support for Assist With Moving runs through one place: the central Assist
// With Life support desk. Moving runs no mailbox of its own. The /support and
// /feedback forms (the shared Feedback Kit) write to that desk, and the only
// email address they show is the desk's shared support@assistwithlife.com, as
// a fallback when a form cannot send. Never publish a Moving mailbox.
//
// The desk validates a registered source key, a contract version, and a small
// page-key allowlist (`assist-with-moving` and the keys below are registered
// there). Sending that context lets the desk label an incoming report with the
// product and area it came from without ever receiving a raw path or record id.
export const supportDesk = {
  name: "Assist With Life support desk",
  baseUrl: "https://assistwithlife.com/support",
  sourceId: "assist-with-moving",
  contextVersion: 1,
} as const;

/** Coarse areas the desk recognizes for Assist With Moving. */
export type SupportPageKey =
  | "home"
  | "inventory"
  | "boxes"
  | "layout-studio"
  | "transport"
  | "costs";

/**
 * Build the support desk link for a public page. Omitting `page` still sends
 * the product so the desk knows the report came from Assist With Moving.
 */
export function supportDeskUrl(page?: SupportPageKey) {
  const params = new URLSearchParams({
    v: String(supportDesk.contextVersion),
    source: supportDesk.sourceId,
  });
  if (page) params.set("page", page);
  return `${supportDesk.baseUrl}?${params.toString()}`;
}
