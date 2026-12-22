import { performanceEnabled, recordDuration } from "@anicore/db/performance";
import type { DryPluginResult, ProviderAnimeData, ProviderPlugin } from "../providers/types";
import { ANILIST_RATE_MS, isNotFoundError, isRateLimitError } from "./anilist-rate-limit";
import { appendUnmatched, loadUnmatched } from "./cache";
import { log, type ProgressBar } from "./logger";

/** `skipped` covers fresh database entries and IDs the source no longer has. */
export type SyncOutcome = "created" | "updated" | "failed" | "skipped";

export interface SyncStats {
  created: number;
  updated: number;
  failed: number;
  skipped?: number;
}

export interface PerIdResult {
  outcome: SyncOutcome;
  /** Extra stats merged into the progress bar display. */
  extra?: Record<string, number>;
}

export interface IterateOptions {
  ids: number[];
  startIndex: number;
  endIndex: number;
  label: string;
  rateLimitMs?: number;
  sleep?: (milliseconds: number) => Promise<unknown>;
  getRateLimitMs?: () => number | Promise<number>;
  /** Called after each item — use for progress checkpointing. */
  onAfterEach?: (ctx: { stats: SyncStats; index: number }) => Promise<void>;
  beforeEach?: (ctx: { id: number; index: number }) => Promise<boolean>;
}

export type DryPluginEntry = DryPluginResult | { status: "skipped"; message: string };

// ── Adaptive parallel controller ──────────────────────────────────────────────

class AdaptiveController {
  private _concurrency: number;
  private window: ("ok" | "rate-limit" | "error")[] = [];
  private backoffBatchesLeft = 0;

  constructor(
    private maxConcurrency: number,
    private readonly windowSize = 20,
    private readonly failureThreshold = 0.25,
    private readonly backoffBatches = 10,
  ) {
    if (!Number.isInteger(maxConcurrency) || maxConcurrency < 1 || maxConcurrency > 32)
      throw new RangeError("Sync concurrency must be between 1 and 32");
    this._concurrency = maxConcurrency;
  }

  get currentConcurrency(): number {
    return this._concurrency;
  }

  get statusLabel(): string {
    if (this.backoffBatchesLeft > 0) {
      return `sequential (${this.backoffBatchesLeft} batches left, then ×${this.maxConcurrency})`;
    }
    return `×${this._concurrency} parallel`;
  }

  setMaxConcurrency(nextMax: number): boolean {
    if (!Number.isInteger(nextMax) || nextMax < 1 || nextMax > 32)
      throw new RangeError("Sync concurrency must be between 1 and 32");
    const normalized = Math.max(1, Math.floor(nextMax));
    if (normalized === this.maxConcurrency) return false;

    this.maxConcurrency = normalized;
    if (this.backoffBatchesLeft === 0 || normalized < this._concurrency) {
      this._concurrency = normalized;
    }
    return true;
  }

  /** Record one fetch outcome. Returns true if this triggered a new backoff. */
  record(kind: "ok" | "rate-limit" | "error"): boolean {
    this.window.push(kind);
    if (this.window.length > this.windowSize) this.window.shift();

    if (kind !== "ok" && this._concurrency > 1 && this.backoffBatchesLeft === 0) {
      const failureRate = this.window.filter((r) => r !== "ok").length / this.window.length;
      if (failureRate >= this.failureThreshold) {
        this._concurrency = 1;
        this.backoffBatchesLeft = this.backoffBatches;
        return true;
      }
    }
    return false;
  }

  batchDone(): void {
    if (this.backoffBatchesLeft > 0) {
      this.backoffBatchesLeft--;
      if (this.backoffBatchesLeft === 0) {
        this._concurrency = this.maxConcurrency;
        log.info(`Parallel backoff lifted — restoring ×${this.maxConcurrency}`);
      }
    }
  }
}

// ── SyncEngine ────────────────────────────────────────────────────────────────

export class SyncEngine {
  /** Per-plugin sets of AniList IDs that previously had no match. */
  readonly unmatchedSets: Map<string, Set<number>>;

  constructor(
    readonly plugins: ProviderPlugin[],
    private readonly runStage?: <T>(
      id: number,
      name: string,
      data: ProviderAnimeData,
      operation: () => Promise<T>,
    ) => Promise<T>,
  ) {
    this.unmatchedSets = new Map(plugins.map((p) => [p.name, loadUnmatched(p.name)]));
  }

  activePluginsFor(id: number): ProviderPlugin[] {
    return this.plugins.filter((p) => !this.unmatchedSets.get(p.name)?.has(id));
  }

  markUnmatched(pluginName: string, id: number): void {
    this.unmatchedSets.get(pluginName)?.add(id);
    appendUnmatched(pluginName, id);
  }

  /** Run all active plugins for an ID in real mode (writes to DB). */
  async syncPlugins(id: number, anilistData: ProviderAnimeData, bar: ProgressBar): Promise<void> {
    const active = this.activePluginsFor(id);
    if (!active.length) return;

    bar.setStage(active.map((p) => p.name).join("+"));
    const results = await Promise.allSettled(
      active.map(async (p) => {
        const started = performanceEnabled() ? performance.now() : null;
        try {
          const operation = async () => {
            const result = await p.sync(String(id), anilistData);
            if (result.status === "error")
              throw new Error(result.message ?? "Provider returned an error");
            return result;
          };
          return this.runStage
            ? await this.runStage(id, p.name, anilistData, operation)
            : await p.sync(String(id), anilistData);
        } finally {
          if (started !== null)
            recordDuration(`sync.provider.${p.name}`, performance.now() - started);
        }
      }),
    );
    const failures: string[] = [];

    for (let j = 0; j < active.length; j++) {
      const plugin = active[j]!;
      const settled = results[j]!;

      if (settled.status === "rejected") {
        const message =
          settled.reason instanceof Error ? settled.reason.message : String(settled.reason);
        log.error(`[${plugin.name.toUpperCase()}] ID ${id}: ${message}`);
        failures.push(`${plugin.name}: ${message}`);
        continue;
      }

      const result = settled.value;
      if (result.status === "unmatched") {
        this.markUnmatched(plugin.name, id);
      } else if (result.status === "error") {
        const message = result.message ?? "provider returned an unspecified error";
        log.error(`[${plugin.name.toUpperCase()}] ID ${id}: ${message}`);
        failures.push(`${plugin.name}: ${message}`);
      }
    }

    if (failures.length > 0) {
      throw new Error(`Provider sync failed for AniList ${id}: ${failures.join("; ")}`);
    }
  }

  /** Preview plugin results for an ID without writing to DB. */
  async dryPlugins(
    id: number,
    anilistData: ProviderAnimeData,
    bar: ProgressBar,
  ): Promise<Record<string, DryPluginEntry>> {
    const active = this.activePluginsFor(id);
    const entry: Record<string, DryPluginEntry> = {};

    for (const plugin of this.plugins) {
      if (this.unmatchedSets.get(plugin.name)?.has(id)) {
        entry[plugin.name] = { status: "skipped", message: "cached unmatched" };
      } else if (!plugin.dryMatch) {
        entry[plugin.name] = {
          status: "skipped",
          message: "no dry-match implementation",
        };
      }
    }

    if (!active.length) return entry;

    bar.setStage(`ID ${id} — ${active.map((p) => p.name).join("+")}`);

    const results = await Promise.allSettled(
      active.map(async (plugin) => {
        if (!plugin.dryMatch) {
          return {
            pluginName: plugin.name,
            result: {
              status: "skipped" as const,
              message: "no dry-match implementation",
            },
          };
        }
        return {
          pluginName: plugin.name,
          result: await plugin.dryMatch(anilistData),
        };
      }),
    );

    for (let j = 0; j < active.length; j++) {
      const plugin = active[j]!;
      const settled = results[j]!;

      if (settled.status === "rejected") {
        entry[plugin.name] = {
          status: "error",
          message:
            settled.reason instanceof Error ? settled.reason.message : String(settled.reason),
        };
      } else {
        entry[settled.value.pluginName] = settled.value.result;
      }
    }

    return entry;
  }

  /**
   * Core iteration loop — handles the progress bar, rate-limiting between IDs,
   * and stat accumulation. The per-ID work is provided by the caller.
   */
  async iterate(
    options: IterateOptions,
    perIdFn: (id: number, index: number, bar: ProgressBar) => Promise<PerIdResult>,
  ): Promise<SyncStats> {
    const {
      ids,
      startIndex,
      endIndex,
      label,
      onAfterEach,
      beforeEach,
      sleep = Bun.sleep,
      rateLimitMs = ANILIST_RATE_MS,
      getRateLimitMs,
    } = options;
    const bar = log.progress(endIndex - startIndex, label);
    const stats: SyncStats = { created: 0, updated: 0, failed: 0, skipped: 0 };
    let activeRateLimitMs = rateLimitMs;

    for (let i = startIndex; i < endIndex; i++) {
      const id = ids[i]!;
      if (beforeEach && !(await beforeEach({ id, index: i }))) {
        break;
      }
      const { outcome, extra } = await perIdFn(id, i, bar);

      if (outcome === "created") stats.created++;
      else if (outcome === "updated") stats.updated++;
      else if (outcome === "skipped") stats.skipped = (stats.skipped ?? 0) + 1;
      else stats.failed++;

      bar.tick().setStats({ ...stats, ...extra });

      await onAfterEach?.({ stats: { ...stats }, index: i });

      if (i < endIndex - 1) {
        if (getRateLimitMs) {
          activeRateLimitMs = Math.max(0, Math.floor(await getRateLimitMs()));
        }
        bar.setStage("waiting…");
        await sleep(activeRateLimitMs);
      }
    }

    bar.finish();
    return stats;
  }

  /**
   * Parallel iteration — fetches up to `concurrency` IDs simultaneously, then
   * processes (upserts + plugins) each sequentially as its fetch becomes ready.
   * The remaining fetches form a bounded queue. Sleeps for the counted fetch
   * budget from the batch start so the
   * total request budget stays within the AniList rate limit regardless of how
   * fast the fetches resolve.
   *
   * If the failure share in a sliding window of recent fetches exceeds 25%,
   * concurrency drops to 1 for
   * `backoffBatches` (default 10) batches, then restores automatically.
   */
  async iterateParallel<TFetched>(
    options: IterateOptions & {
      concurrency: number;
      getFetchBudgetCost?: (id: number) => number;
      rateLimitMs?: number;
      getRateLimitMs?: () => number | Promise<number>;
      getConcurrency?: () => number | Promise<number>;
      onBatchStart?: (ctx: {
        startIndex: number;
        endIndex: number;
        concurrency: number;
        ids: number[];
      }) => void | Promise<void>;
      onBatchEnd?: () => void | Promise<void>;
      onConcurrencyChange?: (ctx: { previous: number; next: number }) => void | Promise<void>;
      beforeBatch?: (ctx: {
        startIndex: number;
        endIndex: number;
        concurrency: number;
        ids: number[];
      }) => Promise<boolean>;
    },
    fetchFn: (
      id: number,
      index: number,
      reportIssue: (kind: "rate-limit" | "error") => void,
      bar: ProgressBar,
    ) => Promise<TFetched>,
    processFn: (
      id: number,
      index: number,
      bar: ProgressBar,
      fetched: TFetched,
    ) => Promise<PerIdResult>,
  ): Promise<SyncStats> {
    const {
      ids,
      startIndex,
      endIndex,
      label,
      onAfterEach,
      concurrency,
      rateLimitMs = ANILIST_RATE_MS,
      getRateLimitMs,
      getConcurrency,
      onBatchStart,
      onBatchEnd,
      onConcurrencyChange,
      beforeBatch,
      beforeEach,
      sleep = Bun.sleep,
      getFetchBudgetCost,
    } = options;

    const bar = log.progress(endIndex - startIndex, label);
    const stats: SyncStats = { created: 0, updated: 0, failed: 0, skipped: 0 };
    const ctrl = new AdaptiveController(concurrency);
    let activeRateLimitMs = rateLimitMs;
    let i = startIndex;

    while (i < endIndex) {
      if (getConcurrency) {
        const previous = ctrl.currentConcurrency;
        const changed = ctrl.setMaxConcurrency(await getConcurrency());
        if (changed) {
          await onConcurrencyChange?.({
            previous,
            next: ctrl.currentConcurrency,
          });
        }
      }
      if (getRateLimitMs) {
        activeRateLimitMs = Math.max(0, Math.floor(await getRateLimitMs()));
      }

      const batchSize = ctrl.currentConcurrency;
      const batchEnd = Math.min(i + batchSize, endIndex);
      const batchIds = ids.slice(i, batchEnd);
      const batchIndices = batchIds.map((_, j) => i + j);
      const batchStart = Date.now();
      if (
        beforeBatch &&
        !(await beforeBatch({
          startIndex: i,
          endIndex: batchEnd,
          concurrency: batchSize,
          ids: batchIds,
        }))
      ) {
        break;
      }
      await onBatchStart?.({
        startIndex: i,
        endIndex: batchEnd,
        concurrency: batchSize,
        ids: batchIds,
      });

      // Phase 1: parallel fetch from external API
      bar.setStage(`fetching ×${batchIds.length}…`);
      const issueReported = new Set<number>();
      const recordFetchIssue = (batchOffset: number, kind: "rate-limit" | "error") => {
        issueReported.add(batchOffset);
        const enteredBackoff = ctrl.record(kind);
        if (enteredBackoff) {
          log.warn(
            `External request failures hit threshold — parallel backoff: ${ctrl.statusLabel}`,
          );
        }
      };
      // Bounded prefetch window: consume in checkpoint order as soon as each
      // item is ready, while the remaining network requests continue.
      const fetchResults = batchIds.map(async (id, j): Promise<PromiseSettledResult<TFetched>> => {
        let result: PromiseSettledResult<TFetched>;
        try {
          result = {
            status: "fulfilled",
            value: await fetchFn(id, batchIndices[j]!, (kind) => recordFetchIssue(j, kind), bar),
          };
        } catch (reason) {
          result = { status: "rejected", reason };
        }
        if (result.status === "rejected") {
          if (!issueReported.has(j)) {
            const enteredBackoff = ctrl.record(
              isRateLimitError(result.reason)
                ? "rate-limit"
                : isNotFoundError(result.reason)
                  ? "ok"
                  : "error",
            );
            if (enteredBackoff) {
              log.warn(
                `External request failures hit threshold — parallel backoff: ${ctrl.statusLabel}`,
              );
            }
          }
        } else if (!issueReported.has(j)) {
          ctrl.record("ok");
        }
        return result;
      });

      // Phase 2: sequential DB upsert + downstream sync
      let fetchBudgetCost = 0;
      for (let j = 0; j < batchIds.length; j++) {
        const id = batchIds[j]!;
        const idx = batchIndices[j]!;
        const fetched = await fetchResults[j]!;
        if (beforeEach && !(await beforeEach({ id, index: idx }))) {
          // Settle aborted prefetches before returning and closing the database.
          await Promise.all(fetchResults);
          bar.finish();
          return stats;
        }
        fetchBudgetCost = Math.max(fetchBudgetCost, getFetchBudgetCost?.(id) ?? 1);
        let outcome: SyncOutcome;
        let extra: Record<string, number> | undefined;

        if (fetched.status === "rejected") {
          log.error(
            `ID ${id}: ${fetched.reason instanceof Error ? fetched.reason.message : String(fetched.reason)}`,
          );
          outcome = "failed";
        } else {
          try {
            const result = await processFn(id, idx, bar, fetched.value);
            outcome = result.outcome;
            extra = result.extra;
          } catch (err) {
            log.error(`ID ${id}: ${err instanceof Error ? err.message : String(err)}`);
            outcome = "failed";
          }
        }

        if (outcome === "created") stats.created++;
        else if (outcome === "updated") stats.updated++;
        else if (outcome === "skipped") stats.skipped = (stats.skipped ?? 0) + 1;
        else stats.failed++;

        bar.tick().setStats({ ...stats, ...extra });
        await onAfterEach?.({ stats: { ...stats }, index: idx });
      }

      ctrl.batchDone();
      await onBatchEnd?.();
      i = batchEnd;

      if (i < endIndex) {
        // Fetches of a batch share requests, so its budget is that of its costliest ID.
        const elapsed = Date.now() - batchStart;
        const sleepMs = Math.max(0, fetchBudgetCost * activeRateLimitMs - elapsed);
        if (sleepMs > 0) {
          bar.setStage(`waiting ${(sleepMs / 1000).toFixed(1)}s… (${ctrl.statusLabel})`);
          await sleep(sleepMs);
        }
      }
    }

    bar.finish();
    return stats;
  }
}
