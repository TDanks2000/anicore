import { formatHttpError } from "../../lib/http";
import { waitForProvider } from "../../lib/provider-wait";
import { cleanSynopsis } from "../episode-fields";

const BASE = "https://api.ani.zip/mappings";
const RATE_MS = 250;
const TIMEOUT_MS = 15_000;
const FAILURE_LIMIT = 3;
const OUTAGE_COOLDOWN_MS = 5 * 60_000;
const MAX_RETRY_AFTER_MS = 60_000;

export interface TvdbEpisode {
  id: string;
  seriesId: string;
  season: number;
  number: number;
  absoluteNumber: number | null;
  airDate: string | null;
  lengthMinutes: number | null;
  overview: string | null;
  image: string | null;
}

export interface AniZipEpisode {
  /** AniDB's episode number, or null for a special ("S1", "C2"). */
  number: number | null;
  anidbId: string | null;
  titleEnglish: string | null;
  titleRomaji: string | null;
  titleNative: string | null;
  /** AniDB's own broadcast date, independent of the linked TVDB episode's. */
  airDate: string | null;
  lengthMinutes: number | null;
  summary: string | null;
  /** The TVDB episode AniZip links; see `resolveTvdbLinks` before trusting it. */
  tvdb: TvdbEpisode | null;
}

export interface AniZipRecord {
  anilistId: string;
  type: string | null;
  ids: {
    kitsu: string | null;
    mal: string | null;
    anidb: string | null;
    anisearch: string | null;
    animeplanet: string | null;
    livechart: string | null;
    thetvdb: string | null;
    tmdb: string | null;
    imdb: string | null;
  };
  episodeCount: number | null;
  episodes: AniZipEpisode[];
}

let queue: Promise<void> = Promise.resolve();
let nextRequestAt = 0;
let consecutiveFailures = 0;
let unavailableUntil = 0;

/** Test seam: forget pacing and outage state. */
export function resetAniZipSession(): void {
  nextRequestAt = 0;
  consecutiveFailures = 0;
  unavailableUntil = 0;
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function positiveInteger(value: unknown): number | null {
  return Number.isSafeInteger(value) && (value as number) > 0 ? (value as number) : null;
}

/** Provider IDs arrive as numbers or numeric strings depending on the provider. */
function numericId(value: unknown): string | null {
  const text = typeof value === "number" ? String(value) : value;
  return typeof text === "string" && /^[1-9]\d*$/.test(text) ? text : null;
}

function patternId(value: unknown, pattern: RegExp): string | null {
  return typeof value === "string" && pattern.test(value) ? value : null;
}

function isoDate(value: unknown): string | null {
  return typeof value === "string" &&
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(value))
    ? value
    : null;
}

// AniDB files untitled releases under their format: "Complete Movie", "OVA 2", "Part 1 of 2".
const GENERIC_TITLE =
  /^(?:(?:complete |short )?movie|music video|(?:tv )?special|web|(?:episode|ep\.?|ova|oad|ona|#)(?:\s*#?\d+)?|part \d+ of \d+|第?\s*\d+\s*話?|tb[ad]|untitled)$/i;

/** AniDB writes apostrophes as backticks. */
function text(value: unknown): string | null {
  return typeof value === "string" ? value.replaceAll("`", "'").trim() || null : null;
}

function episodeTitle(value: unknown): string | null {
  const title = text(value);
  return title && !GENERIC_TITLE.test(title) ? title : null;
}

function parseTvdb(item: Record<string, unknown>): TvdbEpisode | null {
  const id = numericId(item.tvdbId);
  const seriesId = numericId(item.tvdbShowId);
  const number = positiveInteger(item.episodeNumber);
  const season = item.seasonNumber;
  if (!id || !seriesId || !number || !Number.isSafeInteger(season) || (season as number) < 0)
    return null;
  return {
    id,
    seriesId,
    season: season as number,
    number,
    absoluteNumber: positiveInteger(item.absoluteEpisodeNumber),
    airDate: isoDate(item.airDate),
    lengthMinutes: positiveInteger(item.runtime),
    overview: cleanSynopsis(text(item.overview)),
    image: typeof item.image === "string" && item.image.startsWith("https://") ? item.image : null,
  };
}

function parseEpisode(key: string, value: unknown): AniZipEpisode | null {
  const item = record(value);
  if (!item) return null;
  const titles = record(item.title) ?? {};
  return {
    number: /^[1-9]\d*$/.test(key) ? Number(key) : null,
    anidbId: numericId(item.anidbEid),
    titleEnglish: episodeTitle(titles.en),
    titleRomaji: episodeTitle(titles["x-jat"]),
    titleNative: episodeTitle(titles.ja),
    airDate: isoDate(item.airdate),
    lengthMinutes: positiveInteger(item.length),
    summary: cleanSynopsis(text(item.summary)),
    tvdb: parseTvdb(item),
  };
}

export function parseAniZipRecord(value: unknown): AniZipRecord {
  const body = record(value);
  const mappings = record(body?.mappings);
  const anilistId = numericId(mappings?.anilist_id);
  if (!body || !mappings || !anilistId) throw new Error("Invalid AniZip payload");
  return {
    anilistId,
    type: text(mappings.type),
    ids: {
      kitsu: numericId(mappings.kitsu_id),
      mal: numericId(mappings.mal_id),
      anidb: numericId(mappings.anidb_id),
      anisearch: numericId(mappings.anisearch_id),
      animeplanet: patternId(mappings.animeplanet_id, /^[a-z0-9][a-z0-9-]*$/),
      livechart: numericId(mappings.livechart_id),
      thetvdb: numericId(mappings.thetvdb_id),
      tmdb: numericId(mappings.themoviedb_id),
      imdb: patternId(mappings.imdb_id, /^tt\d{5,}$/),
    },
    episodeCount: positiveInteger(body.episodeCount),
    episodes: Object.entries(record(body.episodes) ?? {})
      .map(([key, episode]) => parseEpisode(key, episode))
      .filter((episode): episode is AniZipEpisode => episode !== null),
  };
}

function retryAfterMs(response: Response): number {
  const seconds = Number(response.headers.get("retry-after"));
  return Math.min(MAX_RETRY_AFTER_MS, seconds > 0 ? seconds * 1000 : 10_000);
}

async function request(anilistId: string): Promise<AniZipRecord | null> {
  for (let attempt = 0; ; attempt++) {
    await waitForProvider(Math.max(0, nextRequestAt - Date.now()));
    nextRequestAt = Date.now() + RATE_MS;
    const response = await fetch(`${BASE}?anilist_id=${anilistId}`, {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (response.status === 404) {
      await response.body?.cancel();
      return null;
    }
    if (response.status === 429 && attempt < 2) {
      nextRequestAt = Date.now() + retryAfterMs(response);
      await response.body?.cancel();
      continue;
    }
    if (!response.ok) throw new Error(await formatHttpError("AniZip", response));
    return parseAniZipRecord(await response.json());
  }
}

/** Serialised, rate-limited lookup; `null` means AniZip does not know the anime. */
export function fetchAniZip(anilistId: string): Promise<AniZipRecord | null> {
  if (!/^[1-9]\d*$/.test(anilistId)) throw new Error(`Invalid AniList ID: ${anilistId}`);
  const operation = queue.then(async () => {
    // During an outage every anime would otherwise wait out its own timeout.
    if (unavailableUntil > Date.now())
      throw new Error(
        `AniZip unavailable; retry after ${new Date(unavailableUntil).toISOString()}`,
      );
    try {
      const result = await request(anilistId);
      consecutiveFailures = 0;
      return result;
    } catch (error) {
      if (++consecutiveFailures >= FAILURE_LIMIT) {
        consecutiveFailures = 0;
        unavailableUntil = Date.now() + OUTAGE_COOLDOWN_MS;
      }
      throw error;
    }
  });
  queue = operation.then(
    () => undefined,
    () => undefined,
  );
  return operation;
}
