import { describe, expect, test } from "bun:test";
import type { AniZipEpisode } from "./client";
import { resolveTvdbLinks, tvdbSegments } from "./links";

function day(offset: number): string {
  return new Date(Date.UTC(2013, 6, 6) + offset * 86_400_000).toISOString().slice(0, 10);
}

interface Spec {
  number: number | null;
  aired: number | null;
  tvdb?: { season?: number; number: number; aired: number | null; id?: string };
}

function episode({ number, aired, tvdb }: Spec): AniZipEpisode {
  return {
    number,
    anidbId: null,
    titleEnglish: null,
    titleRomaji: null,
    titleNative: null,
    airDate: aired === null ? null : day(aired),
    lengthMinutes: null,
    summary: null,
    tvdb: tvdb
      ? {
          id: tvdb.id ?? `${tvdb.season ?? 1}${String(tvdb.number).padStart(3, "0")}`,
          seriesId: "100",
          season: tvdb.season ?? 1,
          number: tvdb.number,
          absoluteNumber: null,
          airDate: tvdb.aired === null ? null : day(tvdb.aired),
          lengthMinutes: null,
          overview: null,
          image: null,
        }
      : null,
  };
}

function weekly(length: number, spec: (index: number) => Omit<Spec, "number">): AniZipEpisode[] {
  return Array.from({ length }, (_, index) => episode({ number: index + 1, ...spec(index) }));
}

const resolved = (episodes: AniZipEpisode[]) =>
  [...resolveTvdbLinks(episodes)]
    .sort(([a], [b]) => a - b)
    .map(([number, link]) => [number, link.tvdb.season, link.tvdb.number]);

describe("resolveTvdbLinks", () => {
  test("maps a second cour onto the later half of a TVDB season", () => {
    const links = resolveTvdbLinks(
      weekly(10, (index) => ({
        aired: index * 7,
        tvdb: { season: 3, number: index + 13, aired: index * 7 },
      })),
    );
    expect(tvdbSegments(links)).toEqual([
      {
        seriesId: "100",
        season: 3,
        providerEpisodeStart: 13,
        providerEpisodeEnd: 22,
        localEpisodeStart: 1,
        localEpisodeEnd: 10,
      },
    ]);
  });

  test("refuses a movie pinned to its parent show's first episode", () => {
    expect(resolved([episode({ number: 1, aired: 900, tvdb: { number: 1, aired: 0 } })])).toEqual(
      [],
    );
  });

  test("tolerates one odd date inside a run that otherwise agrees", () => {
    const episodes = weekly(12, (index) => ({
      aired: index * 7,
      tvdb: { number: index + 1, aired: index === 1 ? index * 7 + 9 : index * 7 },
    }));
    expect(resolved(episodes)).toHaveLength(12);
  });

  test("accepts a steady broadcast delay shorter than the gap between episodes", () => {
    const delayed = (days: number) =>
      weekly(12, (index) => ({
        aired: index * 7,
        tvdb: { number: index + 1, aired: index * 7 + days },
      }));
    expect(resolved(delayed(6))).toHaveLength(12);
    // A week late is simply the next episode's date.
    expect(resolved(delayed(7)).every(([number, , tvdb]) => tvdb === number! - 1)).toBe(true);
  });

  test("moves episodes behind an unlisted recap onto the ones aired those days", () => {
    // TVDB has no entry for local episode 4, so every later link is a week off.
    const episodes = weekly(10, (index) => ({
      aired: index * 7,
      tvdb: { number: index + 1, aired: (index < 3 ? index : index + 1) * 7 },
    }));
    expect(resolved(episodes)).toEqual([
      [1, 1, 1],
      [2, 1, 2],
      [3, 1, 3],
      [5, 1, 4],
      [6, 1, 5],
      [7, 1, 6],
      [8, 1, 7],
      [9, 1, 8],
      [10, 1, 9],
    ]);
  });

  test("drops a TVDB episode claimed by several, and links with no evidence", () => {
    expect(
      resolved([
        episode({ number: 1, aired: 0, tvdb: { number: 1, aired: 0, id: "7" } }),
        episode({ number: 2, aired: 0, tvdb: { number: 1, aired: 0, id: "7" } }),
        episode({ number: 3, aired: null, tvdb: { number: 3, aired: null } }),
      ]),
    ).toEqual([]);
  });
});
