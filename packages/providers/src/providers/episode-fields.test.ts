import { describe, expect, test } from "bun:test";
import { cleanSynopsis, mergeThumbnail } from "./episode-fields";

describe("mergeThumbnail", () => {
  const kitsu = "https://media.kitsu.app/episodes/1/original.jpg";
  const tvdb = "https://artworks.thetvdb.com/banners/episodes/1.jpg";

  test("fills a gap and never clears a still", () => {
    expect(mergeThumbnail(null, kitsu)).toBe(kitsu);
    expect(mergeThumbnail(kitsu, null)).toBe(kitsu);
  });

  test("only the same host may replace a still", () => {
    expect(mergeThumbnail(kitsu, tvdb)).toBe(kitsu);
    expect(mergeThumbnail(tvdb, `${tvdb}?v=2`)).toBe(`${tvdb}?v=2`);
  });
});

describe("cleanSynopsis", () => {
  test("drops a trailing source credit", () => {
    expect(cleanSynopsis("Jet wants the bounty.\nSource: crunchyroll")).toBe(
      "Jet wants the bounty.",
    );
    expect(cleanSynopsis("A duel. (Source: Funimation)")).toBe("A duel.");
  });

  test("keeps prose that mentions a source, and treats blanks as missing", () => {
    expect(cleanSynopsis("They find the power source: a crystal.")).toBe(
      "They find the power source: a crystal.",
    );
    expect(cleanSynopsis("  ")).toBeNull();
  });
});
