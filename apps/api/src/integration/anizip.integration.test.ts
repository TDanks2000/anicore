import { afterAll, beforeEach, expect, test } from "bun:test";
import { closeDb, db } from "@anicore/db";
import {
  animeProviderSegments,
  providerEntities,
  seasonMappings,
} from "@anicore/db/provider-mapping-schema";
import { anime, animeMappings, episodeMappings, episodes } from "@anicore/db/schema";
import { parseAniZipRecord } from "@anicore/providers/anizip/client";
import { syncAniZip } from "@anicore/providers/anizip/sync";
import { fillEpisodeStills } from "@anicore/providers/episode-stills";
import { and, asc, eq } from "drizzle-orm";
import { auditMappings } from "../scripts/audit-mappings";
import { describeWithDatabase, resetTestDatabase } from "../test/database";

interface Shape {
  anilistId: number;
  length: number;
  tvdbStart: number;
  startDay: number;
  mappings?: Record<string, unknown>;
}

const TITLES = [
  "Dawn",
  "Harbour",
  "Lantern",
  "Quarry",
  "Thicket",
  "Umbrella",
  "Vessel",
  "Windmill",
];

function record({ anilistId, length, tvdbStart, startDay, mappings }: Shape) {
  const keyed = Array.from({ length }, (_, index) => {
    const date = new Date(Date.UTC(2020, 0, 1 + startDay + index * 7)).toISOString().slice(0, 10);
    const number = tvdbStart + index;
    return [
      String(index + 1),
      {
        tvdbShowId: 500,
        tvdbId: 9000 + number,
        seasonNumber: 3,
        episodeNumber: number,
        absoluteEpisodeNumber: 40 + number,
        title: { en: TITLES[(number - 1) % TITLES.length], ja: "夜明け" },
        airDate: date,
        airdate: date,
        runtime: 24,
        overview: `Overview ${number}`,
        image: `https://artworks.thetvdb.com/${number}.jpg`,
        anidbEid: anilistId * 100 + index,
      },
    ];
  });
  return parseAniZipRecord({
    episodeCount: length,
    mappings: {
      anilist_id: anilistId,
      anidb_id: anilistId + 1000,
      thetvdb_id: 500,
      themoviedb_id: "77",
      imdb_id: "tt1234567",
      type: "TV",
      ...mappings,
    },
    episodes: Object.fromEntries(keyed),
  });
}

async function seedAnime(id: number, episodeCount: number) {
  await db
    .insert(anime)
    .values({ id, slug: `show-${id}`, titleRomaji: `Show ${id}`, episodeCount });
  await db.insert(animeMappings).values({
    animeId: id,
    provider: "anilist",
    providerId: String(id),
    source: "api",
    isPrimary: true,
  });
}

const sync = (shape: Shape) =>
  syncAniZip(shape.anilistId, String(shape.anilistId), async () => record(shape));

const first: Shape = { anilistId: 1, length: 4, tvdbStart: 1, startDay: 0 };
const second: Shape = { anilistId: 2, length: 4, tvdbStart: 5, startDay: 100 };

describeWithDatabase("AniZip sync", () => {
  beforeEach(resetTestDatabase);
  afterAll(closeDb);

  test("creates missing episodes and fills gaps without replacing known values", async () => {
    await seedAnime(1, 4);
    await db.insert(episodes).values({
      animeId: 1,
      number: 1,
      sortNumber: 1,
      title: "Episode 1",
      synopsis: "Kept",
      thumbnail: "https://media.kitsu.app/1.jpg",
    });
    expect(await sync(first)).toMatchObject({ status: "matched", episodes: 4, tvdbLinks: 4 });

    const rows = await db.select().from(episodes).orderBy(asc(episodes.number));
    expect(rows).toHaveLength(4);
    expect(rows[0]).toMatchObject({
      title: "Dawn",
      titleNative: "夜明け",
      synopsis: "Kept",
      thumbnail: "https://media.kitsu.app/1.jpg",
      airDate: "2020-01-01",
      seasonNumber: 3,
      absoluteNumber: 41,
    });
    expect(rows[1]).toMatchObject({
      synopsis: "Overview 2",
      thumbnail: "https://artworks.thetvdb.com/2.jpg",
      lengthMinutes: 24,
    });
    expect(await sync(first)).toMatchObject({ episodes: 0 });
    expect((await auditMappings()).findings).toEqual([]);
  });

  test("split cours become ordered parts of one season, whatever order they sync in", async () => {
    await seedAnime(1, 4);
    await seedAnime(2, 4);
    await sync(second);
    await sync(first);

    expect(
      await db.select().from(seasonMappings).orderBy(asc(seasonMappings.partNumber)),
    ).toMatchObject([
      { animeId: 1, provider: "thetvdb", providerSeriesId: "500", seasonNumber: 3, partNumber: 1 },
      { animeId: 2, partNumber: 2, source: "api" },
    ]);
    expect(
      await db
        .select()
        .from(animeProviderSegments)
        .orderBy(asc(animeProviderSegments.providerEpisodeStart)),
    ).toMatchObject([
      { providerEpisodeStart: 1, providerEpisodeEnd: 4, localEpisodeStart: 1 },
      { providerEpisodeStart: 5, providerEpisodeEnd: 8, localEpisodeStart: 1 },
    ]);
    expect((await db.select().from(providerEntities)).map((row) => row.providerId).sort()).toEqual([
      "500:3",
      "tt1234567",
      "tv:77",
    ]);
  });

  test("manual season parts, identities and episode links are left alone", async () => {
    await seedAnime(1, 4);
    await seedAnime(2, 4);
    await db.insert(seasonMappings).values({
      animeId: 2,
      provider: "thetvdb",
      providerSeriesId: "500",
      seasonNumber: 3,
      partNumber: 1,
    });
    await db
      .insert(animeMappings)
      .values({ animeId: 1, provider: "anidb", providerId: "5", source: "manual" });
    const [episode] = await db
      .insert(episodes)
      .values({ animeId: 1, number: 1, sortNumber: 1 })
      .returning();
    await db
      .insert(episodeMappings)
      .values({ episodeId: episode!.id, provider: "thetvdb", providerId: "42", source: "manual" });
    await sync(first);
    await sync(second);

    expect(
      await db.select().from(seasonMappings).orderBy(asc(seasonMappings.partNumber)),
    ).toMatchObject([
      { animeId: 2, partNumber: 1, source: "manual" },
      { animeId: 1, partNumber: 2, source: "api" },
    ]);
    expect(
      await db
        .select()
        .from(animeMappings)
        .where(and(eq(animeMappings.animeId, 1), eq(animeMappings.provider, "anidb"))),
    ).toMatchObject([{ providerId: "5" }]);
    expect(
      await db.select().from(episodeMappings).where(eq(episodeMappings.episodeId, episode!.id)),
    ).toMatchObject([{ providerId: "42" }]);
  });

  test("corrects a fuzzy identity but never a cross-referenced one", async () => {
    await seedAnime(1, 4);
    await seedAnime(2, 4);
    await db.insert(animeMappings).values([
      { animeId: 1, provider: "kitsu", providerId: "10", source: "fuzzy", confidence: 80 },
      { animeId: 2, provider: "kitsu", providerId: "20", source: "api" },
    ]);
    await sync({ ...first, mappings: { kitsu_id: 11 } });
    await sync({ ...second, mappings: { kitsu_id: 21 } });
    expect(
      await db
        .select()
        .from(animeMappings)
        .where(eq(animeMappings.provider, "kitsu"))
        .orderBy(asc(animeMappings.animeId)),
    ).toMatchObject([
      { animeId: 1, providerId: "11", source: "api", confidence: 95, isPrimary: true },
      { animeId: 2, providerId: "20" },
    ]);
  });

  test("a contradicting MyAnimeList ID or a different episode count writes no episodes", async () => {
    await seedAnime(1, 4);
    await db
      .insert(animeMappings)
      .values({ animeId: 1, provider: "mal", providerId: "7", source: "api" });
    expect(await sync({ ...first, mappings: { mal_id: 8 } })).toMatchObject({
      status: "unmatched",
    });
    expect(await sync({ ...first, length: 3 })).toMatchObject({
      status: "matched",
      reason: "episode numbering differs from AniList",
    });
    expect(await db.select().from(episodes)).toEqual([]);
    expect(await db.select().from(seasonMappings)).toEqual([]);
  });
});

describeWithDatabase("AniList episode stills", () => {
  beforeEach(resetTestDatabase);

  const still = (number: number) => ({ number, title: null, thumbnail: `https://img/${number}` });
  const data = (episodeStills: ReturnType<typeof still>[]) => ({
    provider: "anilist" as const,
    providerId: "1",
    titleRomaji: "Show 1",
    episodeCount: 2,
    episodeStills,
  });

  test("only fill gaps, and only when the list fits the anime", async () => {
    await seedAnime(1, 2);
    await db.insert(episodes).values([
      { animeId: 1, number: 1, sortNumber: 1, thumbnail: "https://kept" },
      { animeId: 1, number: 2, sortNumber: 2 },
    ]);
    expect(await fillEpisodeStills(1, data([still(2), still(3)]))).toBe(0);
    expect(await fillEpisodeStills(1, data([still(1), still(2)]))).toBe(1);
    expect(
      (await db.select().from(episodes).orderBy(asc(episodes.number))).map((row) => row.thumbnail),
    ).toEqual(["https://kept", "https://img/2"]);
  });
});
