import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { withAnilistRetry } from "../../lib/anilist-rate-limit";
import { setProviderWait } from "../../lib/provider-wait";
import { anilistRequest, resetAnilistPacing } from "./client";
import { fetchAnilistAnime } from "./sync";

const originalFetch = globalThis.fetch;
const originalNow = Date.now;
let clock = 0;
let sentAt: number[] = [];

function respondWith(respond: (call: number, body: string) => Response): void {
  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    sentAt.push(clock);
    return respond(sentAt.length, String(init?.body));
  }) as unknown as typeof fetch;
}

beforeEach(() => {
  clock = 1_000_000;
  sentAt = [];
  Date.now = () => clock;
  setProviderWait(async (milliseconds) => {
    clock += milliseconds;
  });
  resetAnilistPacing();
});
afterEach(() => {
  globalThis.fetch = originalFetch;
  Date.now = originalNow;
  setProviderWait((milliseconds) => Bun.sleep(milliseconds));
  resetAnilistPacing();
});

describe("AniList pacing", () => {
  test("spaces concurrent callers by the limit AniList reports", async () => {
    respondWith((call) =>
      Response.json({}, { headers: { "x-ratelimit-limit": call < 3 ? "30" : "90" } }),
    );
    await Promise.all([1, 2, 3, 4, 5].map((id) => anilistRequest("query", { id })));
    expect(sentAt.map((at) => Math.round(at - sentAt[0]!))).toEqual([0, 2100, 4200, 6300, 7000]);
  });

  test("a refused request waits exactly as long as AniList asks, and holds back the others", async () => {
    respondWith((call) =>
      call === 1
        ? Response.json(
            { errors: [{ message: "Too Many Requests." }] },
            { status: 429, headers: { "retry-after": "17" } },
          )
        : Response.json({ ok: call }),
    );
    const waits: number[] = [];
    const refused = withAnilistRetry(
      () => anilistRequest("query", { id: 1 }),
      undefined,
      async (milliseconds) => waits.push(milliseconds),
    );
    await Promise.all([refused, anilistRequest("query", { id: 2 })]);
    expect(waits).toEqual([17_000]);
    expect(sentAt[1]! - sentAt[0]!).toBeGreaterThanOrEqual(17_000);
  });

  test("a slow reply does not delay the next request", async () => {
    let releaseFirst!: () => void;
    const slow = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    let calls = 0;
    globalThis.fetch = (async () => {
      if (++calls === 1) await slow;
      return Response.json({ call: calls });
    }) as unknown as typeof fetch;
    const first = anilistRequest("query", { id: 1 });
    expect(await anilistRequest("query", { id: 2 })).toEqual({ call: 2 });
    releaseFirst();
    await first;
  });
});

describe("AniList anime fetch", () => {
  const media = {
    id: 1,
    title: { romaji: "Cowboy Bebop" },
    relations: {
      edges: [
        { relationType: "SIDE_STORY", node: { id: 5, type: "ANIME" } },
        { relationType: "ADAPTATION", node: { id: 30173, type: "MANGA" } },
      ],
    },
    streamingEpisodes: [
      { title: "Episode 1 - Asteroid Blues", thumbnail: "https://img.example/1.jpg" },
    ],
    characters: {
      pageInfo: { hasNextPage: false },
      edges: [
        {
          role: "MAIN",
          node: { id: 1 },
          voiceActors: [{ id: 95012, name: { full: "Steven Blum" }, languageV2: "English" }],
        },
      ],
    },
  };

  test("reads metadata, relations, stills and cast from a single request", async () => {
    let sent = "";
    respondWith((_call, body) => {
      sent = body;
      return Response.json({ data: { Media: media } });
    });
    const { data, cast } = await fetchAnilistAnime(1);
    expect(sentAt).toHaveLength(1);
    expect(sent).toContain("title{romaji english native userPreferred}");
    expect(data).toMatchObject({
      providerId: "1",
      titleRomaji: "Cowboy Bebop",
      relations: [{ anilistId: 5, relationType: "side_story" }],
      episodeStills: [
        { number: 1, title: "Asteroid Blues", thumbnail: "https://img.example/1.jpg" },
      ],
    });
    expect(cast).toEqual(media.characters.edges);
  });

  test("leaves a cast that is malformed or continues on another page to the language stage", async () => {
    for (const characters of [null, { ...media.characters, pageInfo: { hasNextPage: true } }]) {
      respondWith(() => Response.json({ data: { Media: { ...media, characters } } }));
      const { data, cast } = await fetchAnilistAnime(1);
      expect(data.titleRomaji).toBe("Cowboy Bebop");
      expect(cast).toBeNull();
    }
  });

  test("anime requested together share one request, and an absent one is asked for alone", async () => {
    const bodies: Array<{ ids?: number[]; id?: number }> = [];
    respondWith((_call, body) => {
      const { variables } = JSON.parse(body);
      bodies.push(variables);
      return variables.ids
        ? Response.json({ data: { Page: { media: [{ ...media, id: 3 }, media] } } })
        : Response.json({ errors: [{ message: "Not Found." }] }, { status: 404 });
    });
    const results = await Promise.allSettled([1, 2, 3, 1].map(fetchAnilistAnime));
    expect(bodies).toMatchObject([{ ids: [1, 2, 3], size: 3 }, { id: 2 }]);
    expect(
      results.map((result) =>
        result.status === "fulfilled" ? result.value.data.providerId : null,
      ),
    ).toEqual(["1", null, "3", "1"]);
    expect(String((results[1] as PromiseRejectedResult).reason)).toContain("404");
  });

  test("a batch AniList cannot answer is fetched one by one; a refused one is not", async () => {
    respondWith((_call, body) => {
      const { variables } = JSON.parse(body);
      return variables.ids
        ? Response.json({ data: null, errors: [{ message: "Internal Server Error" }] })
        : Response.json({ data: { Media: { ...media, id: variables.id } } });
    });
    const fetched = await Promise.all([1, 2].map(fetchAnilistAnime));
    expect(fetched.map(({ data }) => data.providerId)).toEqual(["1", "2"]);

    sentAt = [];
    respondWith(() => Response.json({}, { status: 429, headers: { "retry-after": "5" } }));
    const refused = await Promise.allSettled([1, 2].map(fetchAnilistAnime));
    expect(refused.map((result) => result.status)).toEqual(["rejected", "rejected"]);
    expect(sentAt).toHaveLength(1);
  });

  test("rejects a missing or different anime", async () => {
    for (const body of [
      { data: { Media: null } },
      { data: { Media: { ...media, id: 2 } } },
      { data: null, errors: [{ message: "Internal Server Error" }] },
    ]) {
      respondWith(() => Response.json(body));
      await expect(fetchAnilistAnime(1)).rejects.toThrow("AniList");
    }
  });
});
