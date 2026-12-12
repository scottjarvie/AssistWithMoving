export const MOVE_DAY_CACHE_STORAGE_PREFIX = "assistwithmoving:move-day:";
export const SCROLL_RESTORE_STORAGE_PREFIX = "scroll-restore:";

export function clearMovingAccountClientState() {
  if (typeof window === "undefined") return;

  clearStoragePrefix("localStorage", MOVE_DAY_CACHE_STORAGE_PREFIX);
  clearStoragePrefix("sessionStorage", SCROLL_RESTORE_STORAGE_PREFIX);
}

function clearStoragePrefix(storageName: "localStorage" | "sessionStorage", prefix: string) {
  try {
    const storage = window[storageName];
    for (let index = storage.length - 1; index >= 0; index -= 1) {
      const key = storage.key(index);
      if (key?.startsWith(prefix)) storage.removeItem(key);
    }
  } catch {
    // A blocked storage area must not prevent sign-out or cleanup of the other area.
  }
}
