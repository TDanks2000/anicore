import { ConnectPrompt } from "@/components/monitor/connect-prompt";
import { ResourcesCard } from "@/components/monitor/resources-card";
import { PageHeader } from "@/components/page";
import type { SyncMonitorState } from "@/hooks/use-sync-monitor";

export function DataCacheView({
  monitor,
  onConnect,
}: {
  monitor: SyncMonitorState;
  onConnect: () => void;
}) {
  return (
    <>
      <PageHeader title="Cache & proxies" detail="Cached data, AniList IDs and request routing" />
      {monitor.client ? (
        <ResourcesCard
          key={`${monitor.apiUrl}:${monitor.accessCode}`}
          client={monitor.client}
          active={monitor.statusPayload?.active ?? false}
        />
      ) : (
        <ConnectPrompt monitor={monitor} onConnect={onConnect} />
      )}
    </>
  );
}
