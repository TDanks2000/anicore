import { db } from "@anicore/db";
import {
  animeProviderMappings,
  animeProviderSegments,
  providerEntities,
} from "@anicore/db/provider-mapping-schema";
import type { ProviderEpisodeSegment } from "@anicore/db/provider-segments";
import { animeMappings, episodeMappings, episodes } from "@anicore/db/schema";
import { and, eq, sql } from "drizzle-orm";
import { log } from "../lib/logger";
import { fetchTvdbEpisodeTitles } from "./thetvdb/episodes";
import { fetchTmdbEpisodeTitles } from "./tmdb/episodes";
import type { ProviderAnimeData } from "./types";

type MappingSource = "manual" | "api" | "import" | "fuzzy" | "system";

interface EpisodeRow {
  id: number;
  number: number;
  title: string | null;
  titleEnglish: string | null;
  titleRomaji: string | null;
  synopsis: string | null;
  airDate: string | null;
  seasonNumber: number | null;
  thumbnail: string | null;
}

interface EpisodeTitlePreviewRow {
  number: number;
  title?: string | null;
  titleEnglish?: string | null;
  titleRomaji?: string | null;
  synopsis?: string | null;
  airDate?: string | null;
  seasonNumber?: number | null;
  thumbnail?: string | null;
}

interface EpisodeTitleMatch {
  providerEpisodeId: string;
  providerEpisodeNumber: string;
  localEpisodeNumber?: number;
  title: string;
  description?: string | null;
  airDate?: string | null;
  thumbnail?: string | null;
  providerUrl?: string | null;
}

interface TitleSourceMatch {
  provider: "thetvdb" | "tmdb";
  animeProviderId: string;
  animeProviderSlug?: string | null;
  animeProviderUrl?: string | null;
  seasonNumber: number;
  mappingMode?: "legacy" | "segmented";
  episodes: EpisodeTitleMatch[];
}

interface EnrichmentContext {
  animeId: number;
  anilistData: ProviderAnimeData;
  episodes: EpisodeRow[];
}

export interface EpisodeTitleEnrichmentResult {
  updated: number;
  sourcesUsed: Array<"thetvdb" | "tmdb">;
}

export interface EpisodeTitleEnrichmentPreview {
  possibleUpdates: number;
  sourcesUsed: Array<"thetvdb" | "tmdb">;
  errors: string[];
  episodeRowsSource: "database" | "provided";
  skippedReason?: "no-anime-id" | "no-episode-rows" | "complete";
  matches: Array<{
    provider: "thetvdb" | "tmdb";
    seasonNumber: number;
    episodeCount: number;
    sampleTitles: string[];
  }>;
}

export interface ExistingAnimeSourceMapping {
  id: number;
  providerId: string;
  providerSlug: string | null;
  providerUrl: string | null;
  confidence: number;
  source: MappingSource;
  isPrimary: boolean;
  updatedAt: Date;
}

export interface ExistingSegmentedAnimeSourceMapping {
  id: number;
  providerId: string;
  providerSlug: string | null;
  providerUrl: string | null;
  confidence: number;
  source: MappingSource;
  isPrimary: boolean;
  updatedAt: Date;
  segments: ProviderEpisodeSegment[];
}

const SOURCE_PRIORITY: Record<MappingSource, number> = {
  manual: 5,
  system: 4,
  api: 3,
  import: 3,
  fuzzy: 1,
};

export function selectPreferredAnimeSourceMapping<
  T extends Pick<
    ExistingAnimeSourceMapping,
    "id" | "confidence" | "source" | "isPrimary" | "updatedAt"
  >,
>(rows: T[]): T | null {
  const sorted = [...rows].sort((a, b) => {
    if (a.isPrimary !== b.isPrimary) return a.isPrimary ? -1 : 1;
    const sourceDiff = SOURCE_PRIORITY[b.source] - SOURCE_PRIORITY[a.source];
    if (sourceDiff !== 0) return sourceDiff;
    if (a.confidence !== b.confidence) return b.confidence - a.confidence;
    const updatedDiff = b.updatedAt.getTime() - a.updatedAt.getTime();
    if (updatedDiff !== 0) return updatedDiff;
    return b.id - a.id;
  });
  return sorted[0] ?? null;
}

async function loadEpisodeRows(animeId: number): Promise<EpisodeRow[]> {
  return db
    .select({
      id: episodes.id,
      number: episodes.number,
      title: episodes.title,
      titleEnglish: episodes.titleEnglish,
      titleRomaji: episodes.titleRomaji,
      synopsis: episodes.synopsis,
      airDate: episodes.airDate,
      seasonNumber: episodes.seasonNumber,
      thumbnail: episodes.thumbnail,
    })
    .from(episodes)
    .where(eq(episodes.animeId, animeId));
}

function isIncomplete(row: EpisodeRow): boolean {
  return (!row.title && !row.titleEnglish && !row.titleRomaji) || !row.thumbnail;
}

function toPreviewRows(rows: EpisodeTitlePreviewRow[]): EpisodeRow[] {
  return rows.map((row, index) => ({
    id: -(index + 1),
    number: row.number,
    title: row.title ?? null,
    titleEnglish: row.titleEnglish ?? null,
    titleRomaji: row.titleRomaji ?? null,
    synopsis: row.synopsis ?? null,
    airDate: row.airDate ?? null,
    seasonNumber: row.seasonNumber ?? null,
    thumbnail: row.thumbnail ?? null,
  }));
}

/** False when the provider season already belongs to another anime. */
async function upsertAnimeSourceMapping(
  animeId: number,
  match: TitleSourceMatch,
): Promise<boolean> {
  const [mapping] = await db
    .insert(animeMappings)
    .values({
      animeId,
      provider: match.provider,
      providerId: match.animeProviderId,
      providerSlug: match.animeProviderSlug ?? null,
      providerUrl: match.animeProviderUrl ?? null,
      confidence: 85,
      source: "fuzzy",
      isPrimary: false,
    })
    .onConflictDoUpdate({
      target: [animeMappings.provider, animeMappings.providerId],
      set: {
        providerSlug: sql`coalesce(excluded.provider_slug, ${animeMappings.providerSlug})`,
        providerUrl: sql`coalesce(excluded.provider_url, ${animeMappings.providerUrl})`,
        confidence: sql`max(${animeMappings.confidence}, excluded.confidence)`,
        source: sql`case
					when ${animeMappings.source} in ('manual', 'api', 'import', 'system')
						then ${animeMappings.source}
					else excluded.source
				end`,
        isPrimary: sql`${animeMappings.isPrimary}`,
        updatedAt: new Date(),
      },
      setWhere: eq(animeMappings.animeId, animeId),
    })
    .returning({ animeId: animeMappings.animeId });

  return mapping !== undefined;
}

async function applySourceMatch(
  animeId: number,
  rows: EpisodeRow[],
  match: TitleSourceMatch,
): Promise<number> {
  const rowsByNumber = new Map(rows.map((row) => [row.number, row]));
  let updated = 0;

  if (match.mappingMode !== "segmented" && !(await upsertAnimeSourceMapping(animeId, match))) {
    log.warn(
      `${match.provider} ${match.animeProviderId} already belongs to another anime; anime ${animeId} is not enriched from it`,
    );
    return 0;
  }

  for (const episode of match.episodes) {
    const localEpisodeNumber = episode.localEpisodeNumber ?? Number(episode.providerEpisodeNumber);
    const row = rowsByNumber.get(localEpisodeNumber);
    if (!row || !isIncomplete(row)) {
      continue;
    }

    const [mapping] = await db
      .insert(episodeMappings)
      .values({
        episodeId: row.id,
        provider: match.provider,
        providerId: episode.providerEpisodeId,
        providerSlug: null,
        providerUrl: episode.providerUrl ?? null,
        providerEpisodeNumber: episode.providerEpisodeNumber,
        confidence: 85,
        source: "fuzzy",
      })
      .onConflictDoUpdate({
        target: [episodeMappings.provider, episodeMappings.providerId],
        set: {
          providerSlug: sql`coalesce(excluded.provider_slug, ${episodeMappings.providerSlug})`,
          providerUrl: sql`coalesce(excluded.provider_url, ${episodeMappings.providerUrl})`,
          providerEpisodeNumber: episode.providerEpisodeNumber,
          confidence: sql`case
						when ${episodeMappings.source} in ('manual', 'import', 'system')
							or (${episodeMappings.source} = 'api' and ${episodeMappings.confidence} > 85)
							then max(${episodeMappings.confidence}, excluded.confidence)
						else excluded.confidence
					end`,
          source: sql`case
						when ${episodeMappings.source} in ('manual', 'import', 'system')
							or (${episodeMappings.source} = 'api' and ${episodeMappings.confidence} > 85)
							then ${episodeMappings.source}
						else excluded.source
					end`,
          updatedAt: new Date(),
        },
        setWhere: eq(episodeMappings.episodeId, row.id),
      })
      .returning({ episodeId: episodeMappings.episodeId });

    // Linked to another episode already, so its metadata is not this one's.
    if (!mapping) continue;

    await db
      .update(episodes)
      .set({
        title: row.title ?? episode.title,
        titleEnglish: row.titleEnglish ?? episode.title,
        synopsis: row.synopsis ?? episode.description ?? null,
        airDate: row.airDate ?? episode.airDate ?? null,
        thumbnail: row.thumbnail ?? episode.thumbnail ?? null,
        seasonNumber: row.seasonNumber ?? match.seasonNumber,
        updatedAt: new Date(),
      })
      .where(eq(episodes.id, row.id));

    row.title = row.title ?? episode.title;
    row.titleEnglish = row.titleEnglish ?? episode.title;
    row.thumbnail = row.thumbnail ?? episode.thumbnail ?? null;
    row.synopsis = row.synopsis ?? episode.description ?? null;
    row.airDate = row.airDate ?? episode.airDate ?? null;
    row.seasonNumber = row.seasonNumber ?? match.seasonNumber;
    updated++;
  }

  return updated;
}

export async function enrichEpisodeTitlesForAnime(
  animeId: number,
  anilistData: ProviderAnimeData,
): Promise<EpisodeTitleEnrichmentResult> {
  const rows = await loadEpisodeRows(animeId);
  if (!rows.length || rows.every((row) => !isIncomplete(row))) {
    return { updated: 0, sourcesUsed: [] };
  }

  const context: EnrichmentContext = { animeId, anilistData, episodes: rows };
  const sourcesUsed: Array<"thetvdb" | "tmdb"> = [];
  let updated = 0;

  let tvdbMatch: TitleSourceMatch | null = null;
  try {
    tvdbMatch = await fetchTvdbEpisodeTitles(context);
  } catch {
    tvdbMatch = null;
  }
  if (tvdbMatch) {
    const count = await applySourceMatch(animeId, rows, tvdbMatch);
    if (count > 0) {
      updated += count;
      sourcesUsed.push("thetvdb");
    }
  }

  if (rows.some((row) => isIncomplete(row))) {
    let tmdbMatch: TitleSourceMatch | null = null;
    try {
      tmdbMatch = await fetchTmdbEpisodeTitles(context);
    } catch {
      tmdbMatch = null;
    }
    if (tmdbMatch) {
      const count = await applySourceMatch(animeId, rows, tmdbMatch);
      if (count > 0) {
        updated += count;
        sourcesUsed.push("tmdb");
      }
    }
  }

  return { updated, sourcesUsed };
}

export async function previewEpisodeTitleEnrichment(
  animeId: number | null,
  anilistData: ProviderAnimeData,
  options: {
    episodeRows?: EpisodeTitlePreviewRow[];
  } = {},
): Promise<EpisodeTitleEnrichmentPreview | null> {
  if (animeId === null && !options.episodeRows?.length) {
    return {
      possibleUpdates: 0,
      sourcesUsed: [],
      errors: [],
      episodeRowsSource: "database",
      skippedReason: "no-anime-id",
      matches: [],
    };
  }

  const rows =
    options.episodeRows && options.episodeRows.length > 0
      ? toPreviewRows(options.episodeRows)
      : animeId === null
        ? []
        : await loadEpisodeRows(animeId);
  const episodeRowsSource = options.episodeRows?.length ? "provided" : "database";
  if (!rows.length) {
    return {
      possibleUpdates: 0,
      sourcesUsed: [],
      errors: [],
      episodeRowsSource,
      skippedReason: "no-episode-rows",
      matches: [],
    };
  }

  if (rows.every((row) => !isIncomplete(row))) {
    return {
      possibleUpdates: 0,
      sourcesUsed: [],
      errors: [],
      episodeRowsSource,
      skippedReason: "complete",
      matches: [],
    };
  }

  const context: EnrichmentContext = {
    animeId: animeId ?? 0,
    anilistData,
    episodes: rows,
  };
  const matches: EpisodeTitleEnrichmentPreview["matches"] = [];
  let possibleUpdates = 0;
  const sourcesUsed: Array<"thetvdb" | "tmdb"> = [];
  const errors: string[] = [];

  // Track which episode numbers TVDB would fill so TMDB doesn't double-count them.
  // Mirrors the sequential TVDB-first, TMDB-for-gaps logic in enrichEpisodeTitlesForAnime.
  const coveredByTvdb = new Set<number>();

  let tvdbMatch: TitleSourceMatch | null = null;
  try {
    tvdbMatch = await fetchTvdbEpisodeTitles(context);
  } catch (error) {
    errors.push(`thetvdb: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (tvdbMatch) {
    const matchedRows = tvdbMatch.episodes
      .map((ep) =>
        rows.find((r) => r.number === (ep.localEpisodeNumber ?? Number(ep.providerEpisodeNumber))),
      )
      .filter((r): r is EpisodeRow => r !== undefined && isIncomplete(r));

    for (const row of matchedRows) coveredByTvdb.add(row.number);

    if (matchedRows.length > 0) {
      possibleUpdates += matchedRows.length;
      sourcesUsed.push("thetvdb");
      matches.push({
        provider: "thetvdb",
        seasonNumber: tvdbMatch.seasonNumber,
        episodeCount: tvdbMatch.episodes.length,
        sampleTitles: tvdbMatch.episodes.slice(0, 3).map((episode) => episode.title),
      });
    }
  }

  // Only try TMDB if gaps remain after TVDB (same condition as real sync).
  const hasRemainingGaps = rows.some((row) => isIncomplete(row) && !coveredByTvdb.has(row.number));
  if (hasRemainingGaps) {
    let tmdbMatch: TitleSourceMatch | null = null;
    try {
      tmdbMatch = await fetchTmdbEpisodeTitles(context);
    } catch (error) {
      errors.push(`tmdb: ${error instanceof Error ? error.message : String(error)}`);
    }
    if (tmdbMatch) {
      const matchedRows = tmdbMatch.episodes
        .map((ep) =>
          rows.find(
            (r) => r.number === (ep.localEpisodeNumber ?? Number(ep.providerEpisodeNumber)),
          ),
        )
        .filter(
          (r): r is EpisodeRow =>
            r !== undefined && isIncomplete(r) && !coveredByTvdb.has(r.number),
        );

      if (matchedRows.length > 0) {
        possibleUpdates += matchedRows.length;
        sourcesUsed.push("tmdb");
        matches.push({
          provider: "tmdb",
          seasonNumber: tmdbMatch.seasonNumber,
          episodeCount: tmdbMatch.episodes.length,
          sampleTitles: tmdbMatch.episodes.slice(0, 3).map((episode) => episode.title),
        });
      }
    }
  }

  return { possibleUpdates, sourcesUsed, errors, episodeRowsSource, matches };
}

export async function loadExistingAnimeSourceMapping(
  animeId: number,
  provider: "thetvdb" | "tmdb",
): Promise<ExistingAnimeSourceMapping | null> {
  const rows = await db
    .select({
      id: animeMappings.id,
      providerId: animeMappings.providerId,
      providerSlug: animeMappings.providerSlug,
      providerUrl: animeMappings.providerUrl,
      confidence: animeMappings.confidence,
      source: animeMappings.source,
      isPrimary: animeMappings.isPrimary,
      updatedAt: animeMappings.updatedAt,
    })
    .from(animeMappings)
    .where(and(eq(animeMappings.animeId, animeId), eq(animeMappings.provider, provider)));

  return selectPreferredAnimeSourceMapping(rows as ExistingAnimeSourceMapping[]);
}

export async function loadExistingSegmentedAnimeSourceMapping(
  animeId: number,
  provider: "thetvdb" | "tmdb",
): Promise<ExistingSegmentedAnimeSourceMapping | null> {
  const rows = await db
    .select({
      mappingId: animeProviderMappings.id,
      providerId: providerEntities.providerId,
      providerSlug: providerEntities.providerSlug,
      providerUrl: providerEntities.providerUrl,
      confidence: animeProviderMappings.confidence,
      source: animeProviderMappings.source,
      isPrimary: animeProviderMappings.isPrimary,
      updatedAt: animeProviderMappings.updatedAt,
      providerEpisodeStart: animeProviderSegments.providerEpisodeStart,
      providerEpisodeEnd: animeProviderSegments.providerEpisodeEnd,
      localEpisodeStart: animeProviderSegments.localEpisodeStart,
      localEpisodeEnd: animeProviderSegments.localEpisodeEnd,
    })
    .from(animeProviderMappings)
    .innerJoin(providerEntities, eq(animeProviderMappings.providerEntityId, providerEntities.id))
    .innerJoin(
      animeProviderSegments,
      eq(animeProviderSegments.animeProviderMappingId, animeProviderMappings.id),
    )
    .where(
      and(eq(animeProviderMappings.animeId, animeId), eq(providerEntities.provider, provider)),
    );

  if (rows.length === 0) return null;
  const mappingIds = new Set(rows.map((row) => row.mappingId));
  if (mappingIds.size !== 1) {
    throw new Error(
      `Anime ${animeId} has multiple explicit segmented ${provider} mappings; refusing nondeterministic enrichment`,
    );
  }

  const first = rows[0]!;
  return {
    id: first.mappingId,
    providerId: first.providerId,
    providerSlug: first.providerSlug,
    providerUrl: first.providerUrl,
    confidence: first.confidence,
    source: first.source,
    isPrimary: first.isPrimary,
    updatedAt: first.updatedAt,
    segments: rows
      .map((row) => ({
        providerEpisodeStart: row.providerEpisodeStart,
        providerEpisodeEnd: row.providerEpisodeEnd,
        localEpisodeStart: row.localEpisodeStart,
        localEpisodeEnd: row.localEpisodeEnd,
      }))
      .sort(
        (a, b) =>
          a.providerEpisodeStart - b.providerEpisodeStart ||
          a.localEpisodeStart - b.localEpisodeStart,
      ),
  };
}

export type { EnrichmentContext, EpisodeTitleMatch, TitleSourceMatch };
