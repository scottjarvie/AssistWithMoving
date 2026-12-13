/**
 * Light, dark or auto (Taste Law 36). "Auto" is the default and stores nothing:
 * globals.css already follows the device. A choice sets `.light` or `.dark` on
 * <html>; `APPEARANCE_BOOT_SCRIPT` re-applies it before first paint.
 *
 * Only the signed-in account menu offers the choice, so it is stored with the
 * account that made it: signing out clears it (`clearMovingAccountClientState`)
 * and a different account never inherits it (`claimAppearance`).
 */
export type Appearance = "light" | "dark" | "system";

export const APPEARANCE_STORAGE_KEY = "assistwithmoving:appearance";
const CHANGED = "moving-appearance";

export const APPEARANCE_BOOT_SCRIPT = `try{var a=localStorage.getItem(${JSON.stringify(APPEARANCE_STORAGE_KEY)});a=a&&a.split("|")[0];if(a==="light"||a==="dark")document.documentElement.classList.add(a)}catch(e){}`;

export function parseAppearance(value: unknown): Appearance {
  return value === "light" || value === "dark" ? value : "system";
}

let account = "";

/** Stored as `dark|user_…`: the choice and the account that made it. */
function storedAppearance(raw: string | null) {
  const [value, owner = ""] = (raw ?? "").split("|");
  return { value: parseAppearance(value), owner };
}

/** Called once the signed-in account is known; drops another account's choice. */
export function claimAppearance(accountId: string | null) {
  account = accountId ?? "";
  try {
    const raw = window.localStorage.getItem(APPEARANCE_STORAGE_KEY);
    if (raw === null || storedAppearance(raw).owner === account) return;
  } catch {
    return;
  }
  saveAppearance("system");
}

/** The <html> class is the live value, so a blocked storage area still works. */
export function readAppearance(): Appearance {
  const { classList } = document.documentElement;
  return classList.contains("light") ? "light" : classList.contains("dark") ? "dark" : "system";
}

export function applyAppearance(value: Appearance) {
  const { classList } = document.documentElement;
  classList.remove("light", "dark");
  if (value !== "system") classList.add(value);
  window.dispatchEvent(new Event(CHANGED));
}

export function saveAppearance(value: Appearance) {
  try {
    if (value === "system") window.localStorage.removeItem(APPEARANCE_STORAGE_KEY);
    else window.localStorage.setItem(APPEARANCE_STORAGE_KEY, `${value}|${account}`);
  } catch {
    // Blocked storage: the choice still holds for this page.
  }
  applyAppearance(value);
}

/** Follows a change made here or in another tab. */
export function subscribeAppearance(onChange: () => void) {
  const onStorage = (event: StorageEvent) => {
    if (event.key !== APPEARANCE_STORAGE_KEY && event.key !== null) return;
    applyAppearance(storedAppearance(event.key === null ? null : event.newValue).value);
  };
  window.addEventListener(CHANGED, onChange);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(CHANGED, onChange);
    window.removeEventListener("storage", onStorage);
  };
}
