import type { AniZipEpisode, TvdbEpisode } from "./client";

const DAY_MS = 86_400_000;
const MIN_SUPPORT = 3;

export interface TvdbLink {
  tvdb: TvdbEpisode;
  /** False when AniZip linked another episode and only the broadcast date found this one. */
  asPublished: boolean;
}

export interface EpisodeSegment {
  seriesId: string;
  season: number;
  providerEpisodeStart: number;
  providerEpisodeEnd: number;
  localEpisodeStart: number;
  localEpisodeEnd: number;
}

type NumberedEpisode = AniZipEpisode & { number: number };
type LinkedEpisode = NumberedEpisode & { tvdb: TvdbEpisode };

function daysBetween(from: string, to: string): number {
  return (Date.parse(to) - Date.parse(from)) / DAY_MS;
}

/** Days the TVDB episode aired after AniDB says this episode did. */
function drift(episode: LinkedEpisode): number | null {
  return episode.airDate && episode.tvdb.airDate
    ? daysBetween(episode.airDate, episode.tvdb.airDate)
    : null;
}

/** Links sharing one offset place a run of episodes in a TVDB season the same way. */
function offsetKey({ number, tvdb }: LinkedEpisode): string {
  return `${tvdb.seriesId}:${tvdb.season}:${tvdb.number - number}`;
}

function smallestGap(dates: string[]): number {
  const sorted = [...new Set(dates)].sort();
  let gap = Infinity;
  for (let index = 1; index < sorted.length; index++)
    gap = Math.min(gap, daysBetween(sorted[index - 1]!, sorted[index]!));
  return gap;
}

/**
 * Decides which TVDB episode each numbered AniDB episode really is.
 *
 * AniZip's links are mostly right, but it pins some movies and OVAs to the
 * parent show's first episodes, and a recap can shift the rest of a season by
 * one. Both catalogues record broadcast dates independently, so a link stands
 * when the dates agree, or when enough of the same run agrees to excuse an odd
 * date. A link that fails is replaced only by the one episode aired that day.
 */
export function resolveTvdbLinks(episodes: AniZipEpisode[]): Map<number, TvdbLink> {
  const pool = new Map<string, TvdbEpisode>();
  const linkCounts = new Map<string, number>();
  for (const { tvdb } of episodes) {
    if (!tvdb) continue;
    pool.set(tvdb.id, tvdb);
    linkCounts.set(tvdb.id, (linkCounts.get(tvdb.id) ?? 0) + 1);
  }
  const poolDates = [...pool.values()].flatMap((tvdb) => tvdb.airDate ?? []);
  const poolGap = smallestGap(poolDates);

  const numbered = episodes.filter(
    (episode): episode is NumberedEpisode => episode.number !== null,
  );
  const linked = numbered.filter((episode): episode is LinkedEpisode => episode.tvdb !== null);

  const datesAgree = (episode: LinkedEpisode): boolean => {
    const days = drift(episode);
    if (days === null || Math.abs(days) > 1) return false;
    return !poolDates.some(
      (date) => Math.abs(daysBetween(episode.airDate!, date)) < Math.abs(days),
    );
  };

  const runs = new Map<string, LinkedEpisode[]>();
  for (const episode of linked) {
    const run = runs.get(offsetKey(episode));
    if (run) run.push(episode);
    else runs.set(offsetKey(episode), [episode]);
  }
  const trustedRuns = new Set<string>();
  for (const [key, run] of runs) {
    const drifts = run.map(drift).filter((days): days is number => days !== null);
    if (drifts.length < MIN_SUPPORT) continue;
    const agreeing = run.filter(datesAgree).length;
    // A constant delay is one broadcaster running behind another, unless it is
    // long enough to be the neighbouring episode's date.
    const steady =
      Math.max(...drifts) - Math.min(...drifts) <= 1 && Math.max(...drifts.map(Math.abs)) < poolGap;
    if ((agreeing >= MIN_SUPPORT && agreeing > drifts.length / 2) || steady) trustedRuns.add(key);
  }

  const links = new Map<number, TvdbLink>();
  const claimed = new Set<string>();
  for (const episode of linked) {
    // One TVDB episode split over several AniDB ones identifies none of them.
    if (linkCounts.get(episode.tvdb.id)! > 1) continue;
    if (!datesAgree(episode) && !trustedRuns.has(offsetKey(episode))) continue;
    links.set(episode.number, { tvdb: episode.tvdb, asPublished: true });
    claimed.add(episode.tvdb.id);
  }

  const remaining = numbered.filter((episode) => !links.has(episode.number) && episode.airDate);
  for (const episode of remaining) {
    if (remaining.filter((other) => other.airDate === episode.airDate).length > 1) continue;
    const sameDay = [...pool.values()].filter((tvdb) => tvdb.airDate === episode.airDate);
    if (sameDay.length !== 1 || claimed.has(sameDay[0]!.id)) continue;
    links.set(episode.number, { tvdb: sameDay[0]!, asPublished: false });
  }
  return links;
}

/** Contiguous runs of linked episodes, in local order. */
export function tvdbSegments(links: Map<number, TvdbLink>): EpisodeSegment[] {
  const segments: EpisodeSegment[] = [];
  for (const [number, { tvdb }] of [...links].sort(([a], [b]) => a - b)) {
    const last = segments.at(-1);
    if (
      last &&
      last.seriesId === tvdb.seriesId &&
      last.season === tvdb.season &&
      last.localEpisodeEnd + 1 === number &&
      last.providerEpisodeEnd + 1 === tvdb.number
    ) {
      last.localEpisodeEnd = number;
      last.providerEpisodeEnd = tvdb.number;
      continue;
    }
    segments.push({
      seriesId: tvdb.seriesId,
      season: tvdb.season,
      providerEpisodeStart: tvdb.number,
      providerEpisodeEnd: tvdb.number,
      localEpisodeStart: number,
      localEpisodeEnd: number,
    });
  }
  return segments;
}
