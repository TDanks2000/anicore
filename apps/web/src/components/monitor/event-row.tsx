import type { SyncMonitorEvent } from "@anicore/sync-monitor";

import { formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";

const LEVEL = {
  error: {
    label: "Error",
    dot: "bg-destructive",
    text: "text-destructive",
    row: "bg-destructive/8",
  },
  warn: { label: "Warning", dot: "bg-warning", text: "text-warning", row: "" },
  info: { label: "Info", dot: "bg-border", text: "", row: "" },
} as const;

export function EventRow({ event }: { event: SyncMonitorEvent }) {
  const level = LEVEL[event.level ?? "info"];
  return (
    <li
      className={cn(
        "flex flex-wrap items-baseline gap-x-3 border-b border-border px-5 py-2 text-[13px]",
        level.row,
      )}
    >
      <span className={cn("size-1.5 shrink-0 self-center rounded-full", level.dot)}>
        <span className="sr-only">{level.label}</span>
      </span>
      <time dateTime={event.at} className="font-mono text-xs text-muted-foreground">
        {formatDate(event.at)}
      </time>
      <p className={cn("min-w-48 flex-1 whitespace-pre-wrap break-words", level.text)}>
        {event.message}
      </p>
      <span className="flex gap-3 font-mono text-xs text-muted-foreground max-sm:w-full max-sm:pl-[18px]">
        {event.stage ? <span className="break-all">{event.stage}</span> : null}
        {event.pid ? <span>PID {event.pid}</span> : null}
        {event.anilistId ? <span>ID {event.anilistId}</span> : null}
      </span>
    </li>
  );
}

/** Stable keys for a feed whose entries carry no id and can repeat exactly. */
export function keyedEvents(events: SyncMonitorEvent[]) {
  const occurrences = new Map<string, number>();
  return events.map((event) => {
    const base = JSON.stringify(event);
    const seen = occurrences.get(base) ?? 0;
    occurrences.set(base, seen + 1);
    return { event, key: `${base}#${seen}` };
  });
}
