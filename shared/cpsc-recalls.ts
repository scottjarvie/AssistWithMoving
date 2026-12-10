export const CPSC_ATTRIBUTION =
  "Safety recall data from the U.S. Consumer Product Safety Commission (CPSC) SaferProducts API";
export const CPSC_DISCLAIMER =
  "Informational safety check only — verify exact model/serial numbers on cpsc.gov before packing, selling, or donating";
export const CPSC_KEYWORD_HELP =
  "Enter a product keyword (2–80 characters), such as space heater or jogging stroller. Leave out links, personal details, and serial numbers.";

// Accept product words and common brand/model punctuation. A narrow alphabet
// rules out email, web addresses, escaping, and pasted multi-line records.
export function normalizeCpscKeyword(input: string): string | null {
  if (input.length > 240 || /[\p{C}\p{Zl}\p{Zp}]/u.test(input)) return null;
  const keyword = input.normalize("NFKC").trim().replace(/ +/g, " ").toLowerCase();
  if (keyword.length < 2 || keyword.length > 80 ||
      !/^[\p{L}\p{M}\p{N} '&’()-]+$/u.test(keyword) || !/\p{L}/u.test(keyword)) return null;
  if (/(?:\(\d{3}\)|\b\d{3})[ -]?\d{3}[ -]?\d{4}\b/.test(keyword) ||
      /\b\d{1,6} (?:[\p{L}]+ ){1,5}(?:street|st|road|rd|avenue|ave|lane|ln|drive|dr|boulevard|blvd|court|ct|way|circle|cir|place|pl)\b/u.test(keyword)) return null;
  return keyword;
}

const officialRecallHosts = new Set(["cpsc.gov", "www.cpsc.gov", "saferproducts.gov"]);

export function officialCpscRecallUrl(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 1_024 || !/^https:\/\//i.test(value)) return null;
  try {
    const url = new URL(value);
    const href = url.href;
    if (url.protocol === "https:" && officialRecallHosts.has(url.hostname) &&
        !url.username && !url.password && !url.port && href.length <= 1_024) return href;
  } catch {
    // Legacy or malformed links are omitted from the compact notice.
  }
  return null;
}
