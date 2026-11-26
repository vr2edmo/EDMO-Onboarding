/**
 * localStorage behind try/catch: a private window or blocked site data reads as empty and
 * ignores writes, so a remembered choice simply lasts for the session there.
 */
export function readStored(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function writeStored(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Storage unavailable: the choice holds until the page is reloaded.
  }
}
