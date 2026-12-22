import { Anilist } from "@api-wrappers/anilist-wrapper";
import { AnilistRateLimitError } from "../../lib/anilist-rate-limit";
import { formatHttpError } from "../../lib/http";
import { waitForProvider } from "../../lib/provider-wait";

export const anilistClient = new Anilist();

const ENDPOINT = "https://graphql.anilist.co";
const MINUTE_MS = 60_000;
/** AniList documents 90 requests a minute but has served 30 while degraded. */
const DEFAULT_LIMIT_PER_MINUTE = 30;
/** Stay slightly under the limit: AniList counts arrivals, not departures. */
const PACING_MARGIN = 1.05;

let queue: Promise<void> = Promise.resolve();
let limitPerMinute = DEFAULT_LIMIT_PER_MINUTE;
let nextRequestAt = 0;

/** Test seam: forget the pacing learned from earlier responses. */
export function resetAnilistPacing(): void {
  limitPerMinute = DEFAULT_LIMIT_PER_MINUTE;
  nextRequestAt = 0;
}

function positiveHeader(response: Response, name: string): number | null {
  const value = Number(response.headers.get(name));
  return Number.isFinite(value) && value > 0 ? value : null;
}

/** Requests may overlap: only their start times are spaced, so a slow reply delays nobody else. */
function waitForTurn(): Promise<void> {
  const turn = queue.then(async () => {
    // A refusal can arrive during the wait and push the next turn back.
    while (nextRequestAt > Date.now()) await waitForProvider(nextRequestAt - Date.now());
    nextRequestAt = Date.now() + (MINUTE_MS / limitPerMinute) * PACING_MARGIN;
  });
  queue = turn.catch(() => undefined);
  return turn;
}

/** One GraphQL request, paced with every other caller by the limit AniList reports. */
export async function anilistRequest(
  query: string,
  variables: Record<string, unknown>,
): Promise<unknown> {
  await waitForTurn();
  const response = await fetch(ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ query, variables }),
    signal: AbortSignal.timeout(15_000),
  });
  limitPerMinute = positiveHeader(response, "x-ratelimit-limit") ?? limitPerMinute;
  if (response.status === 429) {
    const retryAfterMs = (positiveHeader(response, "retry-after") ?? 60) * 1000;
    nextRequestAt = Math.max(nextRequestAt, Date.now() + retryAfterMs);
    throw new AnilistRateLimitError(await formatHttpError("AniList", response), retryAfterMs);
  }
  if (!response.ok) throw new Error(await formatHttpError("AniList", response));
  return response.json();
}
