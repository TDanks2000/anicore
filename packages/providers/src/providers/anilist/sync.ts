import { upsertAnimeFromProvider } from "../index";
import type { ProviderAnimeData } from "../types";
import { anilistRequest } from "./client";
import { type AnilistCastCharacter, CAST_SELECTION, validateAnilistCast } from "./languages";
import { type AnilistMedia, MEDIA_FIELDS, mapAnilistAnime } from "./mapper";

interface FieldSelection {
  readonly [field: string]: true | FieldSelection;
}

function selectionSet(fields: FieldSelection): string {
  return Object.entries(fields)
    .map(([name, nested]) => (nested === true ? name : `${name}{${selectionSet(nested)}}`))
    .join(" ");
}

const QUERY = `query($id:Int!,$page:Int!){Media(id:$id,type:ANIME){${selectionSet(MEDIA_FIELDS)} ${CAST_SELECTION}}}`;

export interface FetchedAnilistAnime {
  data: ProviderAnimeData;
  /** Main cast, or null when it is malformed or continues on further pages. */
  cast: AnilistCastCharacter[] | null;
}

/** Fetch + map an AniList entry without touching the database. */
export async function fetchAnilistAnime(id: number): Promise<FetchedAnilistAnime> {
  const body = (await anilistRequest(QUERY, { id, page: 1 })) as {
    data?: { Media?: AnilistMedia | null } | null;
    errors?: Array<{ message?: string }>;
  };
  if (body.errors?.length)
    throw new Error(`AniList: ${body.errors.map((error) => error.message).join(", ")}`);
  const media = body.data?.Media;
  if (media?.id !== id) throw new Error(`AniList returned no media for ID ${id}`);
  return { data: mapAnilistAnime(media), cast: completeCast(body, id) };
}

/** A malformed cast must not cost the anime; the language stage refetches and reports it. */
function completeCast(body: unknown, id: number): AnilistCastCharacter[] | null {
  try {
    const { characters, hasNextPage } = validateAnilistCast(body, id);
    return hasNextPage ? null : characters;
  } catch {
    return null;
  }
}

export async function syncAnilistAnime(
  id: number,
): Promise<{ animeId: number; created: boolean } & FetchedAnilistAnime> {
  const fetched = await fetchAnilistAnime(id);
  const { animeId, created } = await upsertAnimeFromProvider(fetched.data);
  return { animeId, created, ...fetched };
}
