import { ConnectPrompt } from "@/components/monitor/connect-prompt";
import { EventsCard } from "@/components/monitor/events-card";
import { PageHeader } from "@/components/page";
import type { SyncMonitorState } from "@/hooks/use-sync-monitor";

export function LogsView({
  monitor,
  onConnect,
}: {
  monitor: SyncMonitorState;
  onConnect: () => void;
}) {
  if (!monitor.client) {
    return (
      <>
        <PageHeader title="Logs" />
        <ConnectPrompt monitor={monitor} onConnect={onConnect} />
      </>
    );
  }
  return (
    <EventsCard
      key={`${monitor.apiUrl}:${monitor.accessCode}`}
      events={monitor.events}
      onClear={monitor.clearLogs}
      connected={monitor.connectionState === "ready" && !monitor.stale}
      lastRefresh={monitor.lastRefresh}
    />
  );
}
