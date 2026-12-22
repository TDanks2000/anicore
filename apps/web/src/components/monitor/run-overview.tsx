import type { SyncMonitorStatus } from "@anicore/sync-monitor";
import { useEffect } from "react";

import { useToast } from "@/components/ui/toast";
import { completionPercent, formatEta, formatRate } from "@/lib/format";
import { displayRunState } from "@/lib/monitor-state";
import { type RateSample, ratePoints } from "@/lib/rate-history";
import { cn } from "@/lib/utils";
import { VIEW_HASHES } from "@/lib/views";

const TICKS = 100;
const CHART = { width: 260, height: 44 };

const STATE_TEXT: Partial<Record<SyncMonitorStatus["state"], string>> = {
  running: "text-primary",
  completed: "text-success",
  failed: "text-destructive",
  paused: "text-warning",
};

export function RunOverview({
  status,
  active,
  rateHistory,
}: {
  status: SyncMonitorStatus | null;
  active: boolean;
  rateHistory: RateSample[];
}) {
  const completion = completionPercent(status);
  const runState = displayRunState(status, active);
  const progress = status?.progress;
  const failed = status?.stats.failed ?? 0;
  const lastError = status?.lastError ?? null;
  const { toast } = useToast();

  useEffect(() => {
    if (lastError) {
      toast({
        id: "sync-run-error",
        variant: "error",
        title: "Latest sync error",
        description: lastError,
        durationMs: 10_000,
      });
    }
  }, [lastError, toast]);

  return (
    <section aria-label="Run progress" className="border-b border-border px-5 pt-5 pb-4">
      <div className="flex flex-wrap items-end gap-x-10 gap-y-3">
        <div>
          <p
            className={cn(
              "text-[13px] font-medium capitalize",
              (runState && STATE_TEXT[runState]) ?? "text-muted-foreground",
            )}
          >
            {runState ?? "No run yet"}
          </p>
          <p className="text-5xl font-medium tracking-tighter tabular-nums">
            {completion}
            <span className="text-2xl text-muted-foreground">%</span>
          </p>
        </div>
        <div className="pb-2 tabular-nums">
          {runState === "running" ? (
            <p className="text-[15px] font-medium">{formatEta(progress?.etaSeconds)} left</p>
          ) : null}
          <p className="text-[13px] text-muted-foreground">
            {status
              ? `${(progress?.processed ?? 0).toLocaleString()} of ${status.total.toLocaleString()} IDs`
              : "Waiting for a monitor status file"}
          </p>
        </div>
        {active && progress ? (
          <div className="ml-auto w-[260px] max-w-full pb-1 text-xs">
            <p className="mb-1 flex justify-between text-muted-foreground">
              <span>Speed while open</span>
              <span className="text-foreground tabular-nums">
                {formatRate(progress.ratePerMinute)}
              </span>
            </p>
            <svg
              viewBox={`0 0 ${CHART.width} ${CHART.height}`}
              className="h-11 w-full text-primary"
              aria-hidden="true"
            >
              <polyline
                points={ratePoints(rateHistory, CHART.width, CHART.height)}
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
              />
            </svg>
          </div>
        ) : null}
      </div>

      <div
        role="progressbar"
        aria-label="Sync progress"
        aria-valuenow={completion}
        aria-valuemin={0}
        aria-valuemax={100}
        className="mt-4 mb-3 flex h-7 gap-px sm:gap-0.5"
      >
        {Array.from({ length: TICKS }, (_, index) => (
          <span
            key={index}
            className={cn(
              "flex-1 rounded-[1px]",
              index < completion ? "bg-primary" : "bg-secondary",
            )}
          />
        ))}
      </div>

      <dl className="flex flex-wrap gap-x-7 gap-y-1 text-[13px] tabular-nums">
        {(["updated", "created", "skipped", "failed"] as const).map((key) => {
          const alert = key === "failed" && failed > 0;
          return (
            <div key={key} className={cn("flex gap-1.5", alert && "text-destructive")}>
              <dt className={cn("capitalize", !alert && "text-muted-foreground")}>{key}</dt>
              <dd>{(status?.stats[key] ?? 0).toLocaleString()}</dd>
            </div>
          );
        })}
      </dl>

      {failed > 0 ? (
        <p className="mt-3 text-[13px] break-words">
          <span className="text-muted-foreground">{lastError ?? "Some IDs failed to sync."}</span>{" "}
          <a className="font-medium underline underline-offset-4" href={VIEW_HASHES.logs}>
            View errors in Logs
          </a>
        </p>
      ) : null}
    </section>
  );
}
