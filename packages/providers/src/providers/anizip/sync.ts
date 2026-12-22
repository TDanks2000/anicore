import { db } from "@anicore/db";
import {
  animeProviderMappings,
  animeProviderSegments,
  providerEntities,
  seasonMappings,
} from "@anicore/db/provider-mapping-schema";
import { anime, animeMappings, episodeMappings, episodes } from "@anicore/db/schema";
import { and, asc, eq, inArray, like, min, ne } from "drizzle-orm";
import { log } from "../../lib/logger";
import { deleteAutomaticEpisodeMappings } from "../authoritative-cross-mappings";
import {
  isPlaceholderTitle,
  knownEpisodeTitles,
  type TitledPair,
  titleAgreement,
  titlesContradictAlignment,
} from "../crunchyroll/alignment";
import { mergeThumbnail } from "../episode-fields";
import type { ProviderName } from "../types";
import { type AniZipEpisode, type AniZipRecord, fetchAniZip } from "./client";
import { type EpisodeSegment, resolveTvdbLinks, type TvdbLink, tvdbSegments } from "./links";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type EpisodeRow = typeof episodes.$inferSelect;
type NumberedEpisode = AniZipEpisode & { number: number };

/** Below AniList's and Kitsu's own cross-references, above every heuristic match. */
const CONFIDENCE = 95;
const SOURCE = "api" as const;
const CHUNK = 200;
const ASSOCIATION_PROVIDERS = ["thetvdb", "tmdb", "imdb"] as const;

export interface AniZipSyncResult {
  status: "matched" | "unmatched";
  /** Episodes created or completed. */
  episodes?: number;
  tvdbLinks?: number;
  reason?: string;
}

interface Identity {
  provider: ProviderName;
  providerId: string;
  providerUrl: string | null;
  /** Only fills a gap: another provider is the authority on this ID. */
  fallback: boolean;
}

interface Association {
  provider: (typeof ASSOCIATION_PROVIDERS)[number];
  providerId: string;
  providerUrl: string;
  segments: EpisodeSegment[];
}

function identitiesOf({ ids }: AniZipRecord): Identity[] {
  const identity = (
    provider: ProviderName,
    providerId: string | null,
    url: string | null,
    fallback = false,
  ): Identity[] =>
    providerId
      ? [{ provider, providerId, providerUrl: url && `${url}${providerId}`, fallback }]
      : [];
  return [
    ...identity("kitsu", ids.kitsu, null, true),
    ...identity("mal", ids.mal, "https://myanimelist.net/anime/", true),
    ...identity("anidb", ids.anidb, "https://anidb.net/anime/"),
    ...identity("anisearch", ids.anisearch, "https://www.anisearch.com/anime/"),
    ...identity("animeplanet", ids.animeplanet, "https://www.anime-planet.com/anime/"),
    ...identity("livechart", ids.livechart, "https://www.livechart.me/anime/"),
  ];
}

function associationsOf({ ids, type }: AniZipRecord, segments: EpisodeSegment[]): Association[] {
  const seasons = new Map<string, Association>();
  for (const segment of segments) {
    const providerId = `${segment.seriesId}:${segment.season}`;
    const season = seasons.get(providerId) ?? {
      provider: "thetvdb" as const,
      providerId,
      providerUrl: `https://thetvdb.com/dereferrer/series/${segment.seriesId}`,
      segments: [],
    };
    season.segments.push(segment);
    seasons.set(providerId, season);
  }
  const associations = [...seasons.values()];
  if (ids.imdb)
    associations.push({
      provider: "imdb",
      providerId: ids.imdb,
      providerUrl: `https://www.imdb.com/title/${ids.imdb}/`,
      segments: [],
    });
  // The ID does not say whether it names a show or a film. A film tied to a
  // TVDB show usually carries that show's ID, and other formats vary.
  const tmdbKind = type === "TV" ? "tv" : type === "MOVIE" && !ids.thetvdb ? "movie" : null;
  if (ids.tmdb && tmdbKind)
    associations.push({
      provider: "tmdb",
      providerId: `${tmdbKind}:${ids.tmdb}`,
      providerUrl: `https://www.themoviedb.org/${tmdbKind}/${ids.tmdb}`,
      segments: [],
    });
  return associations;
}

/** Whether AniZip's numbering is this anime's numbering, judged by counts and known titles. */
function numberingMatches(
  record: AniZipRecord,
  numbered: NumberedEpisode[],
  anilistCount: number | null,
  rows: EpisodeRow[],
): boolean {
  const titles = knownEpisodeTitles(rows);
  const attempts = (["titleEnglish", "titleRomaji"] as const).map((language): TitledPair[] =>
    numbered.map((episode) => ({
      localNumber: episode.number,
      episode: { title: episode[language] },
    })),
  );
  const agreements = attempts.map((pairs) => titleAgreement(pairs, titles));
  if (agreements.some(({ compared, agreed }) => compared >= 3 && agreed / compared >= 0.6))
    return true;
  if (anilistCount && record.episodeCount && anilistCount !== record.episodeCount) return false;
  return !attempts.some((pairs) => titlesContradictAlignment(pairs, titles));
}

/**
 * TVDB's absolute numbers, where they are usable: some seasons store a
 * production order there, which shows as a wandering offset.
 */
function absoluteNumbers(links: Map<number, TvdbLink>): Map<number, number> {
  const offsets = new Map<number, Set<number>>();
  for (const { tvdb } of links.values())
    if (tvdb.season > 0 && tvdb.absoluteNumber)
      offsets.set(
        tvdb.season,
        (offsets.get(tvdb.season) ?? new Set()).add(tvdb.absoluteNumber - tvdb.number),
      );
  const result = new Map<number, number>();
  for (const [number, { tvdb }] of links) {
    const seasonOffsets = offsets.get(tvdb.season);
    if (!tvdb.absoluteNumber || seasonOffsets?.size !== 1) continue;
    const [offset] = seasonOffsets;
    if (tvdb.season === 1 ? offset === 0 : offset! > 0) result.set(number, tvdb.absoluteNumber);
  }
  return result;
}

function episodeFields(episode: NumberedEpisode, link: TvdbLink | undefined) {
  // Titles of a refused link describe the TVDB episode it wrongly pointed at.
  const titled = episode.tvdb === null || link?.asPublished === true;
  return {
    titleEnglish: titled ? episode.titleEnglish : null,
    titleRomaji: titled ? episode.titleRomaji : null,
    titleNative: titled ? episode.titleNative : null,
    synopsis: link?.tvdb.overview ?? episode.summary,
    airDate: episode.airDate ?? link?.tvdb.airDate ?? null,
    lengthMinutes: link?.tvdb.lengthMinutes ?? episode.lengthMinutes,
    thumbnail: link?.tvdb.image ?? null,
    seasonNumber: link?.tvdb.season ?? null,
  };
}

/** Fills what is missing and refreshes TVDB's own numbering; returns only real changes. */
function episodeChanges(
  row: EpisodeRow | undefined,
  incoming: ReturnType<typeof episodeFields>,
  absoluteNumber: number | null,
): Partial<EpisodeRow> {
  const title = (current: string | null | undefined, next: string | null) =>
    next && isPlaceholderTitle(current) ? next : (current ?? null);
  const merged = {
    title: title(row?.title, incoming.titleEnglish ?? incoming.titleRomaji),
    titleEnglish: title(row?.titleEnglish, incoming.titleEnglish),
    titleRomaji: title(row?.titleRomaji, incoming.titleRomaji),
    titleNative: title(row?.titleNative, incoming.titleNative),
    synopsis: row?.synopsis?.trim() ? row.synopsis : incoming.synopsis,
    airDate: row?.airDate ?? incoming.airDate,
    lengthMinutes: row?.lengthMinutes ?? incoming.lengthMinutes,
    thumbnail: mergeThumbnail(row?.thumbnail ?? null, incoming.thumbnail),
    seasonNumber: incoming.seasonNumber ?? row?.seasonNumber ?? null,
    absoluteNumber: absoluteNumber ?? row?.absoluteNumber ?? null,
  };
  return Object.fromEntries(
    Object.entries(merged).filter(
      ([field, value]) => value !== (row?.[field as keyof typeof merged] ?? null),
    ),
  );
}

async function writeEpisodes(
  tx: Tx,
  animeId: number,
  rows: EpisodeRow[],
  numbered: NumberedEpisode[],
  links: Map<number, TvdbLink>,
): Promise<{ written: number; idByNumber: Map<number, number> }> {
  const rowByNumber = new Map(rows.map((row) => [row.number, row]));
  const idByNumber = new Map(rows.map((row) => [row.number, row.id]));
  const absolute = absoluteNumbers(links);
  let written = 0;
  for (const episode of numbered) {
    const { number } = episode;
    const row = rowByNumber.get(number);
    const changes = episodeChanges(
      row,
      episodeFields(episode, links.get(number)),
      absolute.get(number) ?? null,
    );
    if (row) {
      if (!Object.keys(changes).length) continue;
      await tx
        .update(episodes)
        .set({ ...changes, updatedAt: new Date() })
        .where(eq(episodes.id, row.id));
    } else {
      const [created] = await tx
        .insert(episodes)
        .values({ ...changes, animeId, number, sortNumber: number, kind: "normal" })
        .returning({ id: episodes.id });
      idByNumber.set(number, created!.id);
    }
    written++;
  }
  return { written, idByNumber };
}

/** Records one-to-one IDs; returns the providers whose ID is now this anime's. */
async function writeIdentities(
  tx: Tx,
  animeId: number,
  identities: Identity[],
): Promise<Set<ProviderName>> {
  const held = new Set<ProviderName>();
  const stored = await tx.select().from(animeMappings).where(eq(animeMappings.animeId, animeId));
  for (const { provider, providerId, providerUrl, fallback } of identities) {
    const existing = stored.filter((row) => row.provider === provider);
    const same = existing.find((row) => row.providerId === providerId);
    if (same) {
      held.add(provider);
      if (same.source === "fuzzy")
        await tx
          .update(animeMappings)
          .set({ source: SOURCE, confidence: CONFIDENCE, updatedAt: new Date() })
          .where(eq(animeMappings.id, same.id));
      continue;
    }
    if (existing.some((row) => row.source === "manual" || (fallback && row.source !== "fuzzy")))
      continue;
    const [owner] = await tx
      .select()
      .from(animeMappings)
      .where(and(eq(animeMappings.provider, provider), eq(animeMappings.providerId, providerId)));
    if (owner && owner.source !== "fuzzy") {
      log.warn(
        `AniZip: ${provider} ${providerId} already belongs to anime ${owner.animeId}; anime ${animeId} is left without it`,
      );
      continue;
    }
    for (const row of owner ? [...existing, owner] : existing) {
      await tx.delete(animeMappings).where(eq(animeMappings.id, row.id));
      await deleteAutomaticEpisodeMappings(tx, row.animeId, provider);
    }
    await tx.insert(animeMappings).values({
      animeId,
      provider,
      providerId,
      providerUrl,
      confidence: CONFIDENCE,
      source: SOURCE,
      isPrimary: true,
    });
    held.add(provider);
  }
  return held;
}

interface EpisodeLink {
  episodeId: number;
  providerId: string;
  providerUrl: string;
  providerEpisodeNumber: string;
}

async function writeEpisodeMappings(
  tx: Tx,
  animeId: number,
  provider: "thetvdb" | "anidb",
  links: EpisodeLink[],
): Promise<void> {
  const stored = await tx
    .select({
      id: episodeMappings.id,
      episodeId: episodeMappings.episodeId,
      providerId: episodeMappings.providerId,
      providerEpisodeNumber: episodeMappings.providerEpisodeNumber,
      source: episodeMappings.source,
    })
    .from(episodeMappings)
    .innerJoin(episodes, eq(episodeMappings.episodeId, episodes.id))
    .where(and(eq(episodes.animeId, animeId), eq(episodeMappings.provider, provider)));

  const byEpisode = new Map(links.map((link) => [link.episodeId, link]));
  const settled = new Set<number>();
  const stale: number[] = [];
  for (const row of stored) {
    const link = byEpisode.get(row.episodeId);
    const current =
      link?.providerId === row.providerId &&
      link.providerEpisodeNumber === row.providerEpisodeNumber;
    if (row.source === "manual" || (current && row.source !== "fuzzy")) settled.add(row.episodeId);
    else if (link || row.source !== "fuzzy") stale.push(row.id);
  }
  for (let index = 0; index < stale.length; index += CHUNK)
    await tx
      .delete(episodeMappings)
      .where(inArray(episodeMappings.id, stale.slice(index, index + CHUNK)));

  const missing = links.filter((link) => !settled.has(link.episodeId));
  for (let index = 0; index < missing.length; index += CHUNK)
    await tx
      .insert(episodeMappings)
      .values(
        missing
          .slice(index, index + CHUNK)
          .map((link) => ({ ...link, provider, confidence: CONFIDENCE, source: SOURCE })),
      )
      // Held by another anime until that one is synced and lets go of it.
      .onConflictDoNothing();
}

const segmentKey = (segment: Omit<EpisodeSegment, "seriesId" | "season">) =>
  [
    segment.providerEpisodeStart,
    segment.providerEpisodeEnd,
    segment.localEpisodeStart,
    segment.localEpisodeEnd,
  ].join(":");

async function writeAssociations(
  tx: Tx,
  animeId: number,
  associations: Association[],
): Promise<void> {
  const stored = await tx
    .select({
      id: animeProviderMappings.id,
      source: animeProviderMappings.source,
      isPrimary: animeProviderMappings.isPrimary,
      provider: providerEntities.provider,
      providerId: providerEntities.providerId,
    })
    .from(animeProviderMappings)
    .innerJoin(providerEntities, eq(animeProviderMappings.providerEntityId, providerEntities.id))
    .where(
      and(
        eq(animeProviderMappings.animeId, animeId),
        inArray(providerEntities.provider, [...ASSOCIATION_PROVIDERS]),
      ),
    );
  const curated = new Set(stored.filter((row) => row.source !== SOURCE).map((row) => row.provider));
  const wanted = associations.filter((association) => !curated.has(association.provider));
  const wantedKeys = new Set(wanted.map((item) => `${item.provider}:${item.providerId}`));
  const storedByKey = new Map(stored.map((row) => [`${row.provider}:${row.providerId}`, row]));
  for (const [key, row] of storedByKey)
    if (!curated.has(row.provider) && !wantedKeys.has(key))
      await tx.delete(animeProviderMappings).where(eq(animeProviderMappings.id, row.id));

  const seen = new Set<string>();
  for (const { provider, providerId, providerUrl, segments } of wanted) {
    const isPrimary = !seen.has(provider);
    seen.add(provider);
    const existing = storedByKey.get(`${provider}:${providerId}`);
    let mappingId = existing?.id;
    if (!existing) {
      await tx
        .insert(providerEntities)
        .values({ provider, providerId, providerUrl })
        .onConflictDoNothing();
      const [entity] = await tx
        .select({ id: providerEntities.id })
        .from(providerEntities)
        .where(
          and(eq(providerEntities.provider, provider), eq(providerEntities.providerId, providerId)),
        );
      const [created] = await tx
        .insert(animeProviderMappings)
        .values({
          animeId,
          providerEntityId: entity!.id,
          confidence: CONFIDENCE,
          source: SOURCE,
          isPrimary,
        })
        .returning({ id: animeProviderMappings.id });
      mappingId = created!.id;
    } else if (existing.isPrimary !== isPrimary) {
      await tx
        .update(animeProviderMappings)
        .set({ isPrimary, updatedAt: new Date() })
        .where(eq(animeProviderMappings.id, existing.id));
    }

    const current = await tx
      .select()
      .from(animeProviderSegments)
      .where(eq(animeProviderSegments.animeProviderMappingId, mappingId!));
    if (current.map(segmentKey).sort().join() === segments.map(segmentKey).sort().join()) continue;
    await tx
      .delete(animeProviderSegments)
      .where(eq(animeProviderSegments.animeProviderMappingId, mappingId!));
    await tx.insert(animeProviderSegments).values(
      segments.map(
        ({ providerEpisodeStart, providerEpisodeEnd, localEpisodeStart, localEpisodeEnd }) => ({
          animeProviderMappingId: mappingId!,
          providerEpisodeStart,
          providerEpisodeEnd,
          localEpisodeStart,
          localEpisodeEnd,
        }),
      ),
    );
  }
}

/**
 * Rebuilds the parts of one TVDB season from every anime linked into it, in
 * broadcast order. Parts depend on each other, so a newly synced cour can
 * renumber the ones after it. Rows from any other source are left in place.
 */
async function rebuildSeasonParts(tx: Tx, seriesId: string, season: number): Promise<void> {
  const members = await tx
    .select({
      animeId: animeProviderMappings.animeId,
      first: min(animeProviderSegments.providerEpisodeStart),
    })
    .from(animeProviderMappings)
    .innerJoin(providerEntities, eq(animeProviderMappings.providerEntityId, providerEntities.id))
    .innerJoin(
      animeProviderSegments,
      eq(animeProviderSegments.animeProviderMappingId, animeProviderMappings.id),
    )
    .where(
      and(
        eq(providerEntities.provider, "thetvdb"),
        eq(providerEntities.providerId, `${seriesId}:${season}`),
      ),
    )
    .groupBy(animeProviderMappings.animeId)
    .orderBy(
      asc(min(animeProviderSegments.providerEpisodeStart)),
      asc(animeProviderMappings.animeId),
    );

  const inSeason = and(
    eq(seasonMappings.provider, "thetvdb"),
    eq(seasonMappings.providerSeriesId, seriesId),
    eq(seasonMappings.seasonNumber, season),
  );
  const stored = await tx.select().from(seasonMappings).where(inSeason);
  const curated = stored.filter((row) => row.source !== SOURCE);
  const curatedAnime = new Set(curated.map((row) => row.animeId));
  const takenParts = new Set(curated.map((row) => row.partNumber));

  const wanted: Array<{ animeId: number; partNumber: number }> = [];
  let partNumber = 1;
  for (const { animeId } of members) {
    if (curatedAnime.has(animeId)) continue;
    while (takenParts.has(partNumber)) partNumber++;
    wanted.push({ animeId, partNumber: partNumber++ });
  }

  const describe = (rows: Array<{ animeId: number; partNumber: number }>) =>
    rows
      .map((row) => `${row.partNumber}:${row.animeId}`)
      .sort()
      .join();
  if (describe(wanted) === describe(stored.filter((row) => row.source === SOURCE))) return;
  await tx.delete(seasonMappings).where(and(inSeason, eq(seasonMappings.source, SOURCE)));
  if (wanted.length)
    await tx.insert(seasonMappings).values(
      wanted.map((part) => ({
        ...part,
        provider: "thetvdb" as const,
        providerSeriesId: seriesId,
        seasonNumber: season,
        confidence: CONFIDENCE,
        source: SOURCE,
      })),
    );
}

/** `series:season` keys of the TVDB seasons this anime is currently linked into. */
async function linkedSeasons(tx: Tx, animeId: number): Promise<string[]> {
  const rows = await tx
    .select({ providerId: providerEntities.providerId })
    .from(animeProviderMappings)
    .innerJoin(providerEntities, eq(animeProviderMappings.providerEntityId, providerEntities.id))
    .where(
      and(
        eq(animeProviderMappings.animeId, animeId),
        eq(providerEntities.provider, "thetvdb"),
        like(providerEntities.providerId, "%:%"),
      ),
    );
  return rows.map((row) => row.providerId);
}

/**
 * Cross-provider IDs, TVDB episode links and episode metadata from AniZip,
 * which needs no API key. Metadata only fills gaps, so the providers that own
 * a field keep it; identities never displace a stronger or manual claim.
 */
export async function syncAniZip(
  animeId: number,
  anilistId: string,
  fetchRecord: typeof fetchAniZip = fetchAniZip,
): Promise<AniZipSyncResult> {
  const record = await fetchRecord(anilistId);
  if (!record) return { status: "unmatched", reason: "not listed" };
  if (record.anilistId !== anilistId)
    return { status: "unmatched", reason: `answered for AniList ${record.anilistId}` };

  return db.transaction(async (tx): Promise<AniZipSyncResult> => {
    const [entry] = await tx
      .select({ episodeCount: anime.episodeCount })
      .from(anime)
      .where(eq(anime.id, animeId));
    if (!entry) throw new Error(`Anime ${animeId} not found`);
    const malIds = await tx
      .select({ providerId: animeMappings.providerId })
      .from(animeMappings)
      .where(
        and(
          eq(animeMappings.animeId, animeId),
          eq(animeMappings.provider, "mal"),
          ne(animeMappings.source, "fuzzy"),
        ),
      );
    if (
      record.ids.mal &&
      malIds.length &&
      !malIds.some(({ providerId }) => providerId === record.ids.mal)
    )
      return { status: "unmatched", reason: "MyAnimeList ID contradicts the stored one" };

    const rows = await tx
      .select()
      .from(episodes)
      .where(and(eq(episodes.animeId, animeId), eq(episodes.kind, "normal")));
    const count = entry.episodeCount ?? record.episodeCount ?? 0;
    const numbered = record.episodes.filter(
      (episode): episode is NumberedEpisode => episode.number !== null && episode.number <= count,
    );
    const usable = numberingMatches(record, numbered, entry.episodeCount, rows) ? numbered : [];
    const published = resolveTvdbLinks(record.episodes);
    const links = new Map(
      usable.flatMap(({ number }) => {
        const link = published.get(number);
        return link ? [[number, link] as const] : [];
      }),
    );

    const held = await writeIdentities(tx, animeId, identitiesOf(record));
    const { written, idByNumber } = await writeEpisodes(tx, animeId, rows, usable, links);
    await writeEpisodeMappings(
      tx,
      animeId,
      "thetvdb",
      [...links].map(([number, { tvdb }]) => ({
        episodeId: idByNumber.get(number)!,
        providerId: tvdb.id,
        providerUrl: `https://thetvdb.com/dereferrer/episode/${tvdb.id}`,
        providerEpisodeNumber: String(tvdb.number),
      })),
    );
    await writeEpisodeMappings(
      tx,
      animeId,
      "anidb",
      held.has("anidb")
        ? usable.flatMap(({ number, anidbId }) =>
            anidbId
              ? [
                  {
                    episodeId: idByNumber.get(number)!,
                    providerId: anidbId,
                    providerUrl: `https://anidb.net/episode/${anidbId}`,
                    providerEpisodeNumber: String(number),
                  },
                ]
              : [],
          )
        : [],
    );

    const before = await linkedSeasons(tx, animeId);
    await writeAssociations(tx, animeId, associationsOf(record, tvdbSegments(links)));
    for (const key of new Set([...before, ...(await linkedSeasons(tx, animeId))])) {
      const [seriesId, season] = key.split(":");
      await rebuildSeasonParts(tx, seriesId!, Number(season));
    }

    return {
      status: "matched",
      episodes: written,
      tvdbLinks: links.size,
      ...(numbered.length && !usable.length
        ? { reason: "episode numbering differs from AniList" }
        : {}),
    };
  });
}
