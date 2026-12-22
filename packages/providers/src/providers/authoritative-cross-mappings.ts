import { db } from "@anicore/db";
import { animeMappings, episodeMappings, episodes } from "@anicore/db/schema";
import { and, eq, inArray, lt, ne, sql } from "drizzle-orm";
import { log } from "../lib/logger";
import type { ProviderAuthoritativeMapping } from "./types";

type MappingExecutor = typeof db | Parameters<Parameters<typeof db.transaction>[0]>[0];

/**
 * Marks a provider's only mapping for an anime as primary, the same default
 * manual creation applies. Single-mapping reads otherwise found no primary and
 * fell back to arbitrary ordering. Several mappings are left as they are.
 */
export async function electSolePrimaryMapping(
  executor: MappingExecutor,
  animeId: number,
  provider: ProviderAuthoritativeMapping["provider"],
): Promise<void> {
  const rows = await executor
    .select({ id: animeMappings.id, isPrimary: animeMappings.isPrimary })
    .from(animeMappings)
    .where(and(eq(animeMappings.animeId, animeId), eq(animeMappings.provider, provider)));
  if (rows.length !== 1 || rows[0]!.isPrimary) return;
  await executor
    .update(animeMappings)
    .set({ isPrimary: true, updatedAt: new Date() })
    .where(eq(animeMappings.id, rows[0]!.id));
}

/** Episode links established through an identity do not outlive it; manual ones stay. */
export async function deleteAutomaticEpisodeMappings(
  executor: MappingExecutor,
  animeId: number,
  provider: ProviderAuthoritativeMapping["provider"],
): Promise<void> {
  await executor
    .delete(episodeMappings)
    .where(
      and(
        eq(episodeMappings.provider, provider),
        ne(episodeMappings.source, "manual"),
        inArray(
          episodeMappings.episodeId,
          executor.select({ id: episodes.id }).from(episodes).where(eq(episodes.animeId, animeId)),
        ),
      ),
    );
}

export function normalizeAuthoritativeMappings(
  mappings: ProviderAuthoritativeMapping[],
): ProviderAuthoritativeMapping[] {
  const byIdentity = new Map<string, ProviderAuthoritativeMapping>();
  const providerIds = new Map<string, string>();

  for (const mapping of mappings) {
    const providerId = mapping.providerId.trim();
    if (!providerId) {
      throw new Error(`Authoritative ${mapping.provider} mapping has a blank provider ID`);
    }

    const existingId = providerIds.get(mapping.provider);
    if (existingId && existingId !== providerId) {
      throw new Error(
        `Authoritative payload contains multiple ${mapping.provider} identities (${existingId}, ${providerId})`,
      );
    }
    providerIds.set(mapping.provider, providerId);

    const key = `${mapping.provider}\u0000${providerId}`;
    byIdentity.set(key, {
      ...mapping,
      providerId,
      providerSlug: mapping.providerSlug?.trim() || null,
      providerUrl: mapping.providerUrl?.trim() || null,
    });
  }

  return [...byIdentity.values()];
}

/**
 * Records identities published by an authoritative record.
 *
 * With `ownsIdentities` the caller is the source of truth for these providers
 * (AniList for MyAnimeList), so a changed ID replaces the stored one and a
 * claim held by another anime is reported rather than failing every later sync.
 */
export async function syncAuthoritativeCrossMappings(
  animeId: number,
  mappings: ProviderAuthoritativeMapping[],
  { ownsIdentities = false }: { ownsIdentities?: boolean } = {},
): Promise<void> {
  const normalized = normalizeAuthoritativeMappings(mappings);
  if (!normalized.length) return;

  await db.transaction(async (tx) => {
    for (const mapping of normalized) {
      const existingForAnime = await tx
        .select({
          id: animeMappings.id,
          providerId: animeMappings.providerId,
          source: animeMappings.source,
          confidence: animeMappings.confidence,
        })
        .from(animeMappings)
        .where(
          and(eq(animeMappings.animeId, animeId), eq(animeMappings.provider, mapping.provider)),
        );

      const conflicting = existingForAnime.filter(
        (existing) => existing.providerId !== mapping.providerId,
      );
      if (conflicting.length) {
        const identities = conflicting
          .map((existing) => `${existing.providerId} (${existing.source}/${existing.confidence})`)
          .join(", ");
        const message = `Authoritative ${mapping.provider} identity ${mapping.providerId} conflicts with existing mapping(s) on anime ${animeId}: ${identities}`;
        if (!ownsIdentities) throw new Error(message);
        if (conflicting.some((existing) => existing.source === "manual")) {
          log.warn(`${message}; keeping the manual mapping`);
          continue;
        }
        await tx.delete(animeMappings).where(
          inArray(
            animeMappings.id,
            conflicting.map((existing) => existing.id),
          ),
        );
      }

      // A second-hand claim on this ID yields to the provider that owns it.
      if (ownsIdentities)
        await tx
          .delete(animeMappings)
          .where(
            and(
              eq(animeMappings.provider, mapping.provider),
              eq(animeMappings.providerId, mapping.providerId),
              ne(animeMappings.animeId, animeId),
              ne(animeMappings.source, "manual"),
              lt(animeMappings.confidence, 100),
            ),
          );

      const [stored] = await tx
        .insert(animeMappings)
        .values({
          animeId,
          provider: mapping.provider,
          providerId: mapping.providerId,
          providerSlug: mapping.providerSlug ?? null,
          providerUrl: mapping.providerUrl ?? null,
          confidence: 100,
          source: "api",
          isPrimary: false,
        })
        .onConflictDoUpdate({
          target: [animeMappings.provider, animeMappings.providerId],
          set: {
            providerSlug: sql`coalesce(excluded.provider_slug, ${animeMappings.providerSlug})`,
            providerUrl: sql`coalesce(excluded.provider_url, ${animeMappings.providerUrl})`,
            confidence: sql`max(${animeMappings.confidence}, 100)`,
            source: sql`case
              when ${animeMappings.source} in ('manual', 'import', 'system')
                then ${animeMappings.source}
              else 'api'
            end`,
            isPrimary: animeMappings.isPrimary,
            updatedAt: new Date(),
          },
          setWhere: eq(animeMappings.animeId, animeId),
        })
        .returning({ animeId: animeMappings.animeId });

      if (!stored) {
        const message = `Authoritative ${mapping.provider} mapping ${mapping.providerId} already belongs to another anime`;
        if (!ownsIdentities) throw new Error(message);
        log.warn(`${message}; anime ${animeId} is left without it`);
        continue;
      }
      await electSolePrimaryMapping(tx, animeId, mapping.provider);
    }
  });
}
