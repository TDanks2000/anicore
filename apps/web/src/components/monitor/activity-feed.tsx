import type { SyncMonitorEvent } from "@anicore/sync-monitor";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { VIEW_HASHES } from "@/lib/views";
import { EventRow, keyedEvents } from "./event-row";

const FILTERS = [
  ["all", "All"],
  ["warn", "Warnings"],
  ["error", "Errors"],
] as const;

const RECENT_LIMIT = 20;

export function ActivityFeed({ events }: { events: SyncMonitorEvent[] }) {
  const [level, setLevel] = useState<(typeof FILTERS)[number][0]>("all");
  const rows = keyedEvents(events)
    .reverse()
    .filter(({ event }) => level === "all" || event.level === level)
    .slice(0, RECENT_LIMIT);

  return (
    <section aria-label="Activity" className="min-w-0">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-5 py-2">
        <h2 className="text-[13px] font-medium">Activity</h2>
        <div className="flex gap-1">
          {FILTERS.map(([value, label]) => (
            <Button
              key={value}
              size="sm"
              variant={level === value ? "secondary" : "ghost"}
              aria-pressed={level === value}
              onClick={() => setLevel(value)}
            >
              {label}
            </Button>
          ))}
        </div>
      </div>
      {rows.length ? (
        <ul>
          {rows.map(({ event, key }) => (
            <EventRow key={key} event={event} />
          ))}
        </ul>
      ) : (
        <p className="px-5 py-8 text-center text-[13px] text-muted-foreground">
          {events.length ? "No events at this level." : "Sync activity will appear here."}
        </p>
      )}
      <p className="px-5 py-3 text-[13px]">
        <a className="underline underline-offset-4" href={VIEW_HASHES.logs}>
          Open full logs
        </a>
      </p>
    </section>
  );
}
