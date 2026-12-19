/**
 * Writes `text` to the clipboard through `navigator.clipboard.writeText`.
 * Resolves true on success and false when the API is unavailable or refuses.
 */
export async function copyText(text: string): Promise<boolean> {
  try {
    const clipboard = typeof navigator === 'undefined' ? undefined : navigator.clipboard;
    if (!clipboard || typeof clipboard.writeText !== 'function') return false;
    await clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}
