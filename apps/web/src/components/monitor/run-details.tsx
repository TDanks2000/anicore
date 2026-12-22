import type { SyncMonitorAutomationStatus, SyncMonitorStatus } from "@anicore/sync-monitor";

import { KeyValue } from "@/components/page";
import { formatDate, formatDuration } from "@/lib/format";

export function RunDetails({
  status,
  active,
  automation,
}: {
  status: SyncMonitorStatus | null;
  active: boolean;
  automation: SyncMonitorAutomationStatus | null;
}) {
  const batch = active ? status?.activeBatch : undefined;
  return (
    <aside className="flex min-w-0 flex-col gap-6 border-border p-5 max-xl:border-t xl:border-l">
      <section>
        <h2 className="mb-2 text-[13px] font-medium">Now fetching</h2>
        {active ? (
          <>
            <p className="text-[13px]">{status?.currentStage ?? "No active stage"}</p>
            <p className="text-xs text-muted-foreground">
              {batch
                ? `Index ${batch.startIndex}–${batch.endIndex - 1} · ${batch.concurrency} parallel`
                : `Current ID ${status?.currentAnilistId ?? "—"}`}
            </p>
            {batch ? (
              <p className="mt-2 font-mono text-xs leading-6 break-words">
                {batch.ids.join(" · ")}
              </p>
            ) : null}
          </>
        ) : (
          <p className="text-[13px] text-muted-foreground">No active process.</p>
        )}
      </section>

      <section>
        <h2 className="mb-1 text-[13px] font-medium">Run</h2>
        <dl className="tabular-nums">
          <KeyValue label="Mode">{status?.mode ?? "—"}</KeyValue>
          <KeyValue label="Range">
            {status ? `${status.startIndex} → ${status.endIndex}` : "—"}
          </KeyValue>
          <KeyValue label="Started">{formatDate(status?.startedAt)}</KeyValue>
          <KeyValue label="Duration">
            {formatDuration(status?.startedAt, status?.completedAt)}
          </KeyValue>
          <KeyValue label="PID">{status?.pid ?? "None"}</KeyValue>
        </dl>
      </section>

      <section>
        <h2 className="mb-1 text-[13px] font-medium">Automation</h2>
        <dl className="tabular-nums">
          <KeyValue label="Scheduler">{automation?.state ?? "Not started"}</KeyValue>
          <KeyValue label="Next run">{formatDate(automation?.nextRunAt)}</KeyValue>
        </dl>
        {automation?.lastMessage ? (
          <p className="mt-1 text-xs leading-5 text-muted-foreground">{automation.lastMessage}</p>
        ) : null}
      </section>
    </aside>
  );
}
