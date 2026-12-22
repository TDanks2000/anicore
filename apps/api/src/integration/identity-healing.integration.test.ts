import { afterAll, afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import { closeDb, db } from "@anicore/db";
import { anime, animeMappings, episodeMappings, episodes } from "@anicore/db/schema";
import { upsertAnimeFromProvider } from "@anicore/providers";
import { resetKitsuAccess } from "@anicore/providers/kitsu/client";
import { syncKitsuFromAnilist } from "@anicore/providers/kitsu/sync";
import { and, asc, eq } from "drizzle-orm";
import { describeWithDatabase, resetTestDatabase } from "../test/database";

function node(id: string, anilistId: string | null) {
  return {
    id,
    slug: `show-${id}`,
    season: null,
    startDate: null,
    endDate: null,
    subtype: "TV",
    status: null,
    episodeCount: 1,
    episodeLength: null,
    averageRating: null,
    userCount: null,
    userCountRank: null,
    averageRatingRank: null,
    ageRating: null,
    titles: { romanized: "Show" },
    mappings: {
      pageInfo: { hasNextPage: false },
      nodes: anilistId ? [{ externalSite: "ANILIST_ANIME", externalId: anilistId }] : [],
    },
    posterImage: null,
    bannerImage: null,
  };
}

let network: ReturnType<typeof spyOn> | undefined;
const queries: string[] = [];

/** Kitsu as seen through GraphQL: records by ID, plus what a title search returns. */
function fakeKitsu(records: ReturnType<typeof node>[], still = "https://media.kitsu.app/a.jpg") {
  network?.mockRestore();
  queries.length = 0;
  network = spyOn(globalThis, "fetch").mockImplementation((async (
    _input: URL | RequestInfo,
    init?: RequestInit,
  ) => {
    const { query, variables } = JSON.parse(String(init?.body));
    if (query.includes("searchAnimeByTitle")) {
      queries.push("search");
      return Response.json({ data: { searchAnimeByTitle: { nodes: records } } });
    }
    if (query.includes("episodes(")) {
      queries.push("episodes");
      const episode = {
        id: `${variables.id}01`,
        number: 1,
        releasedAt: null,
        length: 1440,
        createdAt: null,
        titles: { canonical: "Pilot" },
        description: { en: "It begins. (Source: Kitsu)" },
        thumbnail: { original: { url: still } },
      };
      return Response.json({ data: { findAnimeById: { episodes: { nodes: [episode] } } } });
    }
    queries.push("by-id");
    return Response.json({
      data: { findAnimeById: records.find((record) => record.id === variables.id) ?? null },
    });
  }) as typeof fetch);
}

async function seedAnime(id: number) {
  await db.insert(anime).values({ id, slug: `show-${id}`, titleRomaji: "Show", episodeCount: 1 });
  await db.insert(animeMappings).values({
    animeId: id,
    provider: "anilist",
    providerId: String(id),
    source: "api",
    isPrimary: true,
  });
}

const kitsuMappings = () =>
  db
    .select()
    .from(animeMappings)
    .where(eq(animeMappings.provider, "kitsu"))
    .orderBy(asc(animeMappings.animeId));

const sync = (id: number) =>
  syncKitsuFromAnilist(String(id), {
    anilistId: String(id),
    titleRomaji: "Show",
    episodeCount: 1,
  });

describeWithDatabase("identities heal without manual repair", () => {
  beforeEach(async () => {
    resetKitsuAccess();
    await resetTestDatabase();
  });
  afterEach(() => {
    network?.mockRestore();
    network = undefined;
  });
  afterAll(closeDb);

  test("a stored Kitsu ID is looked up directly and its own stills refresh", async () => {
    await seedAnime(1);
    await db
      .insert(animeMappings)
      .values({ animeId: 1, provider: "kitsu", providerId: "10", source: "api" });
    fakeKitsu([node("10", null)]);
    expect(await sync(1)).toMatchObject({ matched: true, kitsuId: "10" });
    expect(queries).not.toContain("search");
    expect(await db.select().from(episodes)).toMatchObject([
      { synopsis: "It begins.", thumbnail: "https://media.kitsu.app/a.jpg", lengthMinutes: 24 },
    ]);

    fakeKitsu([node("10", null)], "https://media.kitsu.app/b.jpg");
    await sync(1);
    expect(await db.select().from(episodes)).toMatchObject([
      { thumbnail: "https://media.kitsu.app/b.jpg" },
    ]);
  });

  test("a Kitsu record that now names another anime is replaced with its episode links", async () => {
    await seedAnime(1);
    fakeKitsu([node("10", "1")]);
    await sync(1);
    fakeKitsu([node("10", "99"), node("11", "1")]);
    expect(await sync(1)).toMatchObject({ matched: true, kitsuId: "11" });
    expect(await kitsuMappings()).toMatchObject([{ providerId: "11", isPrimary: true }]);
    expect(await db.select().from(episodeMappings)).toMatchObject([{ providerId: "1101" }]);
  });

  test("a manual Kitsu mapping is never replaced", async () => {
    await seedAnime(1);
    await db
      .insert(animeMappings)
      .values({ animeId: 1, provider: "kitsu", providerId: "10", source: "manual" });
    fakeKitsu([node("10", "99"), node("11", "1")]);
    expect(await sync(1)).toEqual({ matched: false });
    expect(await kitsuMappings()).toMatchObject([{ providerId: "10", source: "manual" }]);
  });

  test("a title guess never replaces a cross-referenced Kitsu ID that stops resolving", async () => {
    await seedAnime(1);
    await db
      .insert(animeMappings)
      .values({ animeId: 1, provider: "kitsu", providerId: "10", source: "api" });
    fakeKitsu([node("11", null)]);
    expect(await sync(1)).toEqual({ matched: false });
    expect(await kitsuMappings()).toMatchObject([{ providerId: "10", source: "api" }]);
  });

  test("a Kitsu ID held by another anime on equal evidence is left there without failing", async () => {
    await seedAnime(1);
    await seedAnime(2);
    await db
      .insert(animeMappings)
      .values({ animeId: 2, provider: "kitsu", providerId: "10", source: "api" });
    fakeKitsu([node("10", "1")]);
    expect(await sync(1)).toEqual({ matched: false });
    expect(await kitsuMappings()).toMatchObject([{ animeId: 2, providerId: "10" }]);
  });

  test("a Cloudflare challenge fails without touching stored data, then pauses requests", async () => {
    await seedAnime(1);
    await db
      .insert(animeMappings)
      .values({ animeId: 1, provider: "kitsu", providerId: "10", source: "api" });
    network = spyOn(globalThis, "fetch").mockImplementation(
      (async () =>
        new Response("", {
          status: 403,
          headers: { "cf-mitigated": "challenge" },
        })) as unknown as typeof fetch,
    );
    await expect(sync(1)).rejects.toThrow("Kitsu access blocked");
    await expect(sync(1)).rejects.toThrow("Kitsu access blocked");
    expect(network).toHaveBeenCalledTimes(1);
    expect(await kitsuMappings()).toHaveLength(1);
  });

  test("a MyAnimeList ID AniList changed or claims back follows AniList", async () => {
    const upsert = (id: number, mal: string) =>
      upsertAnimeFromProvider({
        provider: "anilist",
        providerId: String(id),
        titleRomaji: `Show ${id}`,
        authoritativeMappings: [{ provider: "mal", providerId: mal }],
      });
    const { animeId } = await upsert(1, "5");
    await upsert(1, "6");
    const malOf = (id: number) =>
      db
        .select({ providerId: animeMappings.providerId })
        .from(animeMappings)
        .where(and(eq(animeMappings.animeId, id), eq(animeMappings.provider, "mal")));
    expect(await malOf(animeId)).toEqual([{ providerId: "6" }]);

    // A second-hand claim yields; an equally strong one keeps the ID.
    await db
      .update(animeMappings)
      .set({ confidence: 95 })
      .where(and(eq(animeMappings.animeId, animeId), eq(animeMappings.provider, "mal")));
    const second = await upsert(2, "6");
    expect(await malOf(second.animeId)).toEqual([{ providerId: "6" }]);
    expect(await malOf(animeId)).toEqual([]);
    await upsert(1, "6");
    expect(await malOf(second.animeId)).toEqual([{ providerId: "6" }]);
  });
});
