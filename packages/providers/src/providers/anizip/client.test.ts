import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import { fetchAniZip, parseAniZipRecord, resetAniZipSession } from "./client";

const originalFetch = globalThis.fetch;

function payload(overrides: Record<string, unknown> = {}) {
  return {
    episodeCount: 1,
    mappings: { anilist_id: 1, kitsu_id: 1, mal_id: null, themoviedb_id: "30991", type: "TV" },
    episodes: {
      "1": {
        tvdbShowId: 76885,
        tvdbId: 219121,
        seasonNumber: 1,
        episodeNumber: 1,
        title: { en: "Jet`s Blues", "x-jat": "Episode 1" },
        airDate: "1998-04-03",
        airdate: "1998-10-24",
        image: "http://insecure.example/1.jpg",
        summary: "Spike eats.\nSource: crunchyroll",
        anidbEid: 881,
      },
      S1: { title: { en: "Special" }, anidbEid: 7274 },
    },
    ...overrides,
  };
}

function respond(...responses: Array<() => Response>) {
  let call = 0;
  const fetchMock = mock(async () => responses[Math.min(call++, responses.length - 1)]!());
  globalThis.fetch = fetchMock as unknown as typeof fetch;
  return fetchMock;
}

describe("AniZip client", () => {
  beforeEach(resetAniZipSession);
  afterEach(() => {
    globalThis.fetch = originalFetch;
    resetAniZipSession();
  });

  test("normalises IDs, titles and text, and drops unusable values", () => {
    const record = parseAniZipRecord(payload());
    expect(record).toMatchObject({
      anilistId: "1",
      ids: { kitsu: "1", mal: null, tmdb: "30991", imdb: null },
    });
    expect(record.episodes).toMatchObject([
      {
        number: 1,
        anidbId: "881",
        titleEnglish: "Jet's Blues",
        titleRomaji: null,
        airDate: "1998-10-24",
        summary: "Spike eats.",
        tvdb: { id: "219121", seriesId: "76885", airDate: "1998-04-03", image: null },
      },
      { number: null, titleEnglish: null, tvdb: null },
    ]);
  });

  test("rejects a payload without an identity", () => {
    expect(() => parseAniZipRecord({ episodes: {} })).toThrow("Invalid AniZip payload");
  });

  test("an unknown anime is null, not a failure", async () => {
    respond(() => new Response('"Not Found"', { status: 404 }));
    expect(await fetchAniZip("9")).toBeNull();
  });

  test("stops calling after repeated failures", async () => {
    const fetchMock = respond(() => new Response("down", { status: 503 }));
    for (let attempt = 0; attempt < 3; attempt++)
      await expect(fetchAniZip("1")).rejects.toThrow("503");
    await expect(fetchAniZip("1")).rejects.toThrow("AniZip unavailable");
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
});
