import { isRateLimitError, isTransientAnilistError } from "../../lib/anilist-rate-limit";
import { log } from "../../lib/logger";
import { waitForProvider } from "../../lib/provider-wait";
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

const MEDIA_SELECTION = `${selectionSet(MEDIA_FIELDS)} ${CAST_SELECTION}`;
const SINGLE_QUERY = `query($id:Int!,$page:Int!){Media(id:$id,type:ANIME){${MEDIA_SELECTION}}}`;
const BATCH_QUERY = `query($ids:[Int],$size:Int!,$page:Int!){Page(perPage:$size){media(id_in:$ids,type:ANIME){${MEDIA_SELECTION}}}}`;
/** AniList returns at most 50 entries per page. */
const MAX_BATCH = 50;
/** How long a request waits for other IDs to share it. */
const COLLECT_MS = 50;

export interface FetchedAnilistAnime {
  data: ProviderAnimeData;
  /** Main cast, or null when it is malformed or continues on further pages. */
  cast: AnilistCastCharacter[] | null;
}

interface AnilistBody<T> {
  data?: T | null;
  errors?: Array<{ message?: string }>;
}

async function requestData<T>(query: string, variables: Record<string, unknown>) {
  const body = (await anilistRequest(query, { ...variables, page: 1 })) as AnilistBody<T>;
  if (body.errors?.length)
    throw new Error(`AniList: ${body.errors.map((error) => error.message).join(", ")}`);
  return body.data;
}

async function requestOne(id: number): Promise<AnilistMedia> {
  const data = await requestData<{ Media?: AnilistMedia | null }>(SINGLE_QUERY, { id });
  if (data?.Media?.id !== id) throw new Error(`AniList returned no media for ID ${id}`);
  return data.Media;
}

/** Entries AniList answers for; an absent ID proves nothing until it is asked for alone. */
async function requestMany(ids: number[]): Promise<Map<number, AnilistMedia>> {
  try {
    const data = await requestData<{ Page?: { media?: Array<AnilistMedia | null> | null } | null }>(
      BATCH_QUERY,
      { ids, size: ids.length },
    );
    return new Map(
      (data?.Page?.media ?? []).flatMap((media) => (media ? [[media.id, media]] : [])),
    );
  } catch (error) {
    if (isRateLimitError(error) || isTransientAnilistError(error)) throw error;
    log.warn(
      `AniList refused a batch of ${ids.length}; fetching them one by one: ${error instanceof Error ? error.message : String(error)}`,
    );
    return new Map();
  }
}

let collecting: { ids: Set<number>; found: Promise<Map<number, AnilistMedia>> } | null = null;

/** Joins the batch being collected, or starts one. */
function joinBatch(id: number): Promise<Map<number, AnilistMedia>> {
  if (!collecting || collecting.ids.size >= MAX_BATCH) {
    const ids = new Set<number>();
    const batch = {
      ids,
      found: waitForProvider(COLLECT_MS).then(() => {
        if (collecting === batch) collecting = null;
        return ids.size > 1 ? requestMany([...ids]) : new Map<number, AnilistMedia>();
      }),
    };
    collecting = batch;
  }
  collecting.ids.add(id);
  return collecting.found;
}

/** Fetch + map an AniList entry without touching the database; concurrent calls share a request. */
export async function fetchAnilistAnime(id: number): Promise<FetchedAnilistAnime> {
  const media = (await joinBatch(id)).get(id) ?? (await requestOne(id));
  return { data: mapAnilistAnime(media), cast: completeCast(media) };
}

/** A malformed cast must not cost the anime; the language stage refetches and reports it. */
function completeCast(media: AnilistMedia): AnilistCastCharacter[] | null {
  try {
    const { characters, hasNextPage } = validateAnilistCast({ data: { Media: media } }, media.id);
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
