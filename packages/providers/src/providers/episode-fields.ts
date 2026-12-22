function hostOf(url: string): string | null {
  return URL.canParse(url) ? new URL(url).host : null;
}

/**
 * Keeps an episode's existing still, except that a provider may replace its own:
 * providers re-upload stills under new URLs, and nobody else would ever correct it.
 */
export function mergeThumbnail(
  current: string | null,
  incoming: string | null | undefined,
): string | null {
  if (!incoming) return current;
  if (!current || hostOf(current) === hostOf(incoming)) return incoming;
  return current;
}

/** Drops the trailing "(Source: Crunchyroll)" credit catalogues append to synopses. */
export function cleanSynopsis(value: string | null | undefined): string | null {
  return value?.replace(/(?:\s*[([]|\n)\s*Source\s*:[^\n]*$/i, "").trim() || null;
}
