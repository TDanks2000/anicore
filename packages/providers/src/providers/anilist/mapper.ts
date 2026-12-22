import type { MediaSelect, SelectedMedia } from "@api-wrappers/anilist-wrapper";
import type { ProviderAnimeData, ProviderEpisodeStill } from "../types";

/** Every AniList field the sync reads, so one request covers an anime. */
export const MEDIA_FIELDS = {
  id: true,
  idMal: true,
  siteUrl: true,
  title: { romaji: true, english: true, native: true, userPreferred: true },
  description: true,
  format: true,
  status: true,
  source: true,
  season: true,
  seasonYear: true,
  startDate: { year: true, month: true, day: true },
  endDate: { year: true, month: true, day: true },
  episodes: true,
  duration: true,
  countryOfOrigin: true,
  isAdult: true,
  genres: true,
  synonyms: true,
  averageScore: true,
  meanScore: true,
  popularity: true,
  favourites: true,
  trending: true,
  coverImage: { extraLarge: true, large: true, medium: true, color: true },
  bannerImage: true,
  trailer: { id: true, site: true, thumbnail: true },
  nextAiringEpisode: { episode: true, airingAt: true },
  hashtag: true,
  studios: { edges: { node: { id: true, name: true, isAnimationStudio: true } } },
  tags: { name: true, category: true, rank: true },
  externalLinks: { url: true, site: true, type: true },
  relations: { edges: { relationType: true, node: { id: true, type: true } } },
  streamingEpisodes: { title: true, thumbnail: true },
} as const satisfies MediaSelect;

export type AnilistMedia = SelectedMedia<typeof MEDIA_FIELDS>;

function resolveTitle(media: AnilistMedia): string {
  return media.title?.romaji ?? media.title?.english ?? media.title?.native ?? String(media.id);
}

function fuzzyDateToIso(
  date: { year: number | null; month: number | null; day: number | null } | null | undefined,
): string | null {
  if (!date?.year) return null;
  const m = date.month ? String(date.month).padStart(2, "0") : "01";
  const d = date.day ? String(date.day).padStart(2, "0") : "01";
  return `${date.year}-${m}-${d}`;
}

function dedupeStudios(
  studios: NonNullable<ProviderAnimeData["studios"]>,
): NonNullable<ProviderAnimeData["studios"]> {
  const byName = new Map<string, NonNullable<ProviderAnimeData["studios"]>[number]>();

  for (const studio of studios) {
    const name = studio.name.trim();
    if (!name) continue;

    const existing = byName.get(name);
    if (!existing) {
      byName.set(name, { ...studio, name });
      continue;
    }

    existing.isMain = existing.isMain || studio.isMain;
    existing.isAnimationStudio = existing.isAnimationStudio || studio.isAnimationStudio;
    existing.anilistStudioId ??= studio.anilistStudioId ?? null;
  }

  return [...byName.values()];
}

interface AnilistStreamingEpisode {
  title: string | null;
  thumbnail: string | null;
}

/** AniList numbers streaming episodes only inside their title: "Episode 2 - Stray Dog Strut". */
export function mapEpisodeStills(
  streamingEpisodes: Array<AnilistStreamingEpisode | null> | null | undefined,
): ProviderEpisodeStill[] {
  const stills: ProviderEpisodeStill[] = [];
  for (const entry of streamingEpisodes ?? []) {
    const match = /^Episode (\d+)(?:\s*[-:]\s*(.+))?$/.exec(entry?.title?.trim() ?? "");
    if (!match || !entry?.thumbnail?.startsWith("https://")) continue;
    stills.push({
      number: Number(match[1]),
      title: match[2]?.trim() || null,
      thumbnail: entry.thumbnail,
    });
  }
  return stills;
}

export function mapAnilistAnime(media: AnilistMedia): ProviderAnimeData {
  const studios = (media.studios?.edges ?? [])
    .filter((e): e is NonNullable<typeof e> => e !== null && e.node !== null)
    .map((e) => ({
      name: e.node!.name,
      isMain: false,
      isAnimationStudio: e.node!.isAnimationStudio,
      anilistStudioId: e.node!.id,
    }));

  const tags = (media.tags ?? [])
    .filter((t): t is NonNullable<typeof t> => t !== null)
    .map((t) => ({
      name: t.name,
      category: t.category ?? null,
      rank: t.rank ?? null,
      isGeneralSpoiler: false,
      isMediaSpoiler: false,
      isAdult: false,
    }));

  const externalLinks = (media.externalLinks ?? [])
    .filter((l): l is NonNullable<typeof l> => l !== null && !!l.url)
    .map((l) => ({
      site: l.site,
      url: l.url!,
      type: (l.type as string) ?? null,
      language: null,
      color: null,
      icon: null,
    }));

  const authoritativeMappings = media.idMal
    ? [
        {
          provider: "mal" as const,
          providerId: String(media.idMal),
          providerUrl: `https://myanimelist.net/anime/${media.idMal}`,
        },
      ]
    : [];

  const relations = (media.relations?.edges ?? [])
    .filter(
      (e): e is NonNullable<typeof e> =>
        e !== null &&
        e.node !== null &&
        (e.node.type as string) === "ANIME" &&
        e.relationType !== null,
    )
    .map((e) => ({
      anilistId: e.node!.id,
      relationType: String(e.relationType!).toLowerCase(),
    }));

  return {
    provider: "anilist",
    providerId: String(media.id),
    providerUrl: media.siteUrl ?? null,

    titleRomaji: resolveTitle(media),
    titleEnglish: media.title?.english ?? null,
    titleNative: media.title?.native ?? null,
    titleUserPreferred: media.title?.userPreferred ?? null,

    description: media.description ?? null,
    format: media.format ?? null,
    status: media.status ?? null,
    source: (media.source as string) ?? null,
    season: media.season ?? null,
    seasonYear: media.seasonYear ?? null,
    startDate: fuzzyDateToIso(media.startDate),
    endDate: fuzzyDateToIso(media.endDate),
    episodeCount: media.episodes ?? null,
    durationMinutes: media.duration ?? null,
    countryOfOrigin: (media.countryOfOrigin as string) ?? null,
    isAdult: media.isAdult ?? false,

    genres: media.genres?.filter((g: string | null): g is string => g !== null) ?? [],
    synonyms: media.synonyms?.filter((s: string | null): s is string => s !== null) ?? [],

    averageScore: media.averageScore ?? null,
    meanScore: media.meanScore ?? null,
    popularity: media.popularity ?? null,
    favourites: media.favourites ?? null,
    trending: media.trending ?? null,

    coverImage:
      media.coverImage?.extraLarge ?? media.coverImage?.large ?? media.coverImage?.medium ?? null,
    coverImageColor: media.coverImage?.color ?? null,
    bannerImage: media.bannerImage ?? null,

    trailerVideoId: media.trailer?.id ?? null,
    trailerSite: media.trailer?.site ?? null,
    trailerThumbnail: media.trailer?.thumbnail ?? null,

    nextEpisodeNumber: media.nextAiringEpisode?.episode ?? null,
    nextEpisodeAirsAt: media.nextAiringEpisode?.airingAt ?? null,

    hashtag: media.hashtag ?? null,

    studios: dedupeStudios(studios),
    tags,
    externalLinks,
    authoritativeMappings,
    ...(relations.length ? { relations } : {}),
    episodeStills: mapEpisodeStills(media.streamingEpisodes),
  };
}
