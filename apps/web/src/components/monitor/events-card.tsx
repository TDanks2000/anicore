import type { SyncMonitorEvent } from "@anicore/sync-monitor";
import { Pause, Play, Search, TerminalSquare, Trash2, X } from "lucide-react";
import { useState } from "react";
import { EventRow, keyedEvents } from "@/components/monitor/event-row";
import { PageHeader } from "@/components/page";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";

export function EventsCard({
  events,
  onClear,
  connected,
  lastRefresh,
}: {
  events: SyncMonitorEvent[];
  onClear: () => Promise<void>;
  connected: boolean;
  lastRefresh: string | null;
}) {
  const [query, setQuery] = useState("");
  const [level, setLevel] = useState("all");
  const [pausedEvents, setPausedEvents] = useState<SyncMonitorEvent[] | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const displayed = pausedEvents ?? events;
  const counts = {
    all: displayed.length,
    error: displayed.filter((event) => event.level === "error").length,
    warn: displayed.filter((event) => event.level === "warn").length,
    info: displayed.filter((event) => event.level === "info").length,
  };
  const newestFirst = keyedEvents(displayed)
    .reverse()
    .filter(
      ({ event }) =>
        (level === "all" || event.level === level) &&
        [event.message, event.anilistId, event.pid, event.stage, event.event]
          .join(" ")
          .toLowerCase()
          .includes(query.trim().toLowerCase()),
    );

  async function clear() {
    setClearing(true);
    setError("");
    try {
      await onClear();
      setPausedEvents(null);
      setQuery("");
      setLevel("all");
      setMessage("Saved logs cleared. New sync events will appear here.");
      setConfirmClear(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setClearing(false);
    }
  }

  return (
    <>
      <PageHeader
        title="Logs"
        detail={
          pausedEvents
            ? "Display paused · sync continues in the background"
            : connected
              ? "Live · newest first"
              : "Waiting for a connection"
        }
      >
        <Button
          size="sm"
          variant="outline"
          disabled={clearing || (!pausedEvents && !displayed.length)}
          onClick={() => setPausedEvents(pausedEvents ? null : [...events])}
        >
          {pausedEvents ? <Play /> : <Pause />}
          {pausedEvents ? "Resume live" : "Pause display"}
        </Button>
        <Button
          size="sm"
          variant="outline"
          className="text-destructive hover:text-destructive"
          disabled={!connected || clearing}
          onClick={() => {
            setError("");
            setConfirmClear(true);
          }}
        >
          <Trash2 />
          Clear logs
        </Button>
      </PageHeader>
      <div className="flex flex-wrap items-center gap-2 border-b border-border px-5 py-2">
        <div className="relative min-w-52 flex-1">
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute top-2.5 left-3 size-4 text-muted-foreground"
          />
          <Input
            aria-label="Search logs"
            className="pr-10 pl-9"
            placeholder="Search messages, IDs, or stages…"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          {query ? (
            <Button
              variant="ghost"
              size="icon"
              className="absolute top-0 right-0"
              aria-label="Clear log search"
              onClick={() => setQuery("")}
            >
              <X />
            </Button>
          ) : null}
        </div>
        <fieldset className="flex flex-wrap gap-1" aria-label="Filter logs by level">
          {(["all", "error", "warn", "info"] as const).map((value) => (
            <Button
              key={value}
              variant={level === value ? "secondary" : "ghost"}
              size="sm"
              aria-pressed={level === value}
              onClick={() => setLevel(value)}
            >
              {value === "all"
                ? "All events"
                : value === "error"
                  ? "Errors"
                  : value === "warn"
                    ? "Warnings"
                    : "Info"}
              <span
                className={cn(
                  "text-[11px] tabular-nums",
                  value === "error" && counts.error
                    ? "text-destructive"
                    : value === "warn" && counts.warn
                      ? "text-warning"
                      : "text-muted-foreground",
                )}
              >
                {counts[value]}
              </span>
            </Button>
          ))}
        </fieldset>
      </div>
      {message ? (
        <p role="status" className="border-b border-border px-5 py-2 text-sm text-success">
          {message}
        </p>
      ) : null}
      {newestFirst.length ? (
        <ul>
          {newestFirst.map(({ event, key }) => (
            <EventRow key={key} event={event} />
          ))}
        </ul>
      ) : (
        <div className="flex flex-col items-center gap-2 px-5 py-16 text-center">
          <TerminalSquare className="mb-1 size-7 text-muted-foreground/50" />
          <p className="text-sm font-medium">
            {displayed.length ? "No matching events" : "No logs yet"}
          </p>
          <p className="max-w-sm text-xs text-muted-foreground">
            {displayed.length
              ? "Try another search or log level."
              : connected
                ? "New sync activity will appear here automatically."
                : "Connect to your API to see sync activity."}
          </p>
          {displayed.length ? (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                setQuery("");
                setLevel("all");
              }}
            >
              Reset filters
            </Button>
          ) : null}
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-3 text-xs text-muted-foreground">
        <span>
          {newestFirst.length.toLocaleString()} of {displayed.length.toLocaleString()} recent events
        </span>
        <span>
          {pausedEvents
            ? "Display paused"
            : lastRefresh
              ? `Updated ${formatDate(lastRefresh)}`
              : "No updates yet"}
        </span>
      </div>
      <Dialog
        open={confirmClear}
        onClose={() => {
          if (!clearing) setConfirmClear(false);
        }}
        labelledBy="clear-logs-title"
        className="max-w-md"
      >
        <div className="flex flex-col gap-4 p-5">
          <h2 id="clear-logs-title" className="text-lg font-semibold">
            Clear all saved logs?
          </h2>
          <p className="text-sm leading-6 text-muted-foreground">
            This removes sync events and archived logs from the API host. Run progress and settings
            stay unchanged. New events will continue to appear.
          </p>
          {error ? (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          ) : null}
          <div className="flex justify-end gap-2">
            <Button variant="outline" disabled={clearing} onClick={() => setConfirmClear(false)}>
              Cancel
            </Button>
            <Button variant="destructive" disabled={clearing} onClick={() => void clear()}>
              {clearing ? "Clearing…" : "Clear all logs"}
            </Button>
          </div>
        </div>
      </Dialog>
    </>
  );
}
