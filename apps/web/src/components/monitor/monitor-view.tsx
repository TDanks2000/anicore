import { SlidersHorizontal, X } from "lucide-react";
import { useCallback, useEffect, useState } from "react";

import { ActivityFeed } from "@/components/monitor/activity-feed";
import { ConnectPrompt } from "@/components/monitor/connect-prompt";
import { ControlsSection } from "@/components/monitor/controls-section";
import { RunDetails } from "@/components/monitor/run-details";
import { RunOverview } from "@/components/monitor/run-overview";
import { RuntimeConfigPanel } from "@/components/monitor/runtime-config-panel";
import { PageHeader } from "@/components/page";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/components/ui/toast";
import { useRuntimeConfigForm } from "@/hooks/use-runtime-config-form";
import type { SyncMonitorState } from "@/hooks/use-sync-monitor";
import { startOptionsFromDraft } from "@/lib/runtime-config-draft";

export function MonitorView({
  monitor,
  onConnect,
}: {
  monitor: SyncMonitorState;
  onConnect: () => void;
}) {
  const { client, statusPayload, configPayload, setConfigPayload, refresh } = monitor;
  const [settingsOpen, setSettingsOpen] = useState(false);

  const status = statusPayload?.status ?? null;
  const active = statusPayload?.active ?? false;
  const runtime = configPayload?.runtime ?? status?.runtimeConfig ?? null;

  const form = useRuntimeConfigForm({
    client,
    runtime,
    onSaved: useCallback(
      async (next) => {
        setConfigPayload(next);
        await refresh(true);
      },
      [refresh, setConfigPayload],
    ),
  });

  const { toast } = useToast();
  useEffect(() => {
    if (monitor.error && !monitor.stale) {
      toast({
        id: "monitor-load",
        variant: "error",
        title: "Unable to load monitor",
        description: monitor.error,
      });
    }
  }, [monitor.error, monitor.stale, toast]);

  return (
    <>
      <PageHeader title="Sync">
        <Button size="sm" variant="outline" onClick={() => setSettingsOpen(true)}>
          <SlidersHorizontal />
          Run settings{form.dirty ? " · unsaved" : ""}
        </Button>
        <ControlsSection
          client={client}
          status={status}
          control={statusPayload?.control ?? null}
          active={active}
          startOptions={runtime ? startOptionsFromDraft(form.draft) : {}}
          onChanged={() => refresh(true)}
          onControlled={monitor.applyControl}
        />
      </PageHeader>

      {!client ? (
        <ConnectPrompt monitor={monitor} onConnect={onConnect} />
      ) : monitor.connectionState === "loading" && !status ? (
        <Skeleton className="m-5 h-40" />
      ) : (
        <>
          <RunOverview status={status} active={active} rateHistory={monitor.rateHistory} />
          <div className="grid xl:grid-cols-[minmax(0,1fr)_300px]">
            <ActivityFeed events={monitor.events} />
            <RunDetails
              status={status}
              active={active}
              automation={configPayload?.automation ?? null}
            />
          </div>
        </>
      )}

      <Dialog
        sheet
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        labelledBy="run-settings-title"
      >
        <div className="flex items-center justify-between border-b border-border px-5 py-2">
          <h2 id="run-settings-title" className="text-sm font-medium">
            Run settings
          </h2>
          <Button
            variant="ghost"
            size="icon"
            aria-label="Close run settings"
            onClick={() => setSettingsOpen(false)}
          >
            <X />
          </Button>
        </div>
        <div className="p-5">
          <RuntimeConfigPanel form={form} runtime={runtime} />
        </div>
      </Dialog>
    </>
  );
}
