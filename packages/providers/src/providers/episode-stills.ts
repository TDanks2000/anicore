import { db } from "@anicore/db";
import { episodes } from "@anicore/db/schema";
import { and, eq } from "drizzle-orm";
import { knownEpisodeTitles, titlesContradictAlignment } from "./crunchyroll/alignment";
import type { ProviderAnimeData } from "./types";

/**
 * Gives episodes no provider has pictured the still AniList lists for them.
 *
 * AniList copies these from a streaming catalogue without saying which episode
 * numbering it follows, so the whole list is ignored unless it fits this anime.
 */
export async function fillEpisodeStills(
  animeId: number,
  { episodeStills = [], episodeCount }: ProviderAnimeData,
): Promise<number> {
  const numbers = new Set(episodeStills.map((still) => still.number));
  if (!numbers.size || numbers.size !== episodeStills.length) return 0;
  if (episodeCount && Math.max(...numbers) > episodeCount) return 0;

  const rows = await db
    .select()
    .from(episodes)
    .where(and(eq(episodes.animeId, animeId), eq(episodes.kind, "normal")));
  if (rows.every((row) => row.thumbnail)) return 0;
  const titles = knownEpisodeTitles(rows);
  const pairs = episodeStills.map((still) => ({ localNumber: still.number, episode: still }));
  if (titlesContradictAlignment(pairs, titles)) return 0;

  const stillByNumber = new Map(episodeStills.map((still) => [still.number, still]));
  let filled = 0;
  for (const row of rows) {
    const still = stillByNumber.get(row.number);
    if (row.thumbnail || !still) continue;
    await db
      .update(episodes)
      .set({ thumbnail: still.thumbnail, updatedAt: new Date() })
      .where(eq(episodes.id, row.id));
    filled++;
  }
  return filled;
}
