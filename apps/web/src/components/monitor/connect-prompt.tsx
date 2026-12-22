import { Button } from "@/components/ui/button";
import type { SyncMonitorState } from "@/hooks/use-sync-monitor";

export function ConnectPrompt({
  monitor,
  onConnect,
}: {
  monitor: SyncMonitorState;
  onConnect: () => void;
}) {
  // The saved monitor code loads asynchronously; don't ask for it until we know.
  if (!monitor.codeLoaded) return null;
  return (
    <div className="flex flex-col items-center gap-3 px-5 py-16 text-center">
      <p className="font-medium">Connect to your API</p>
      <p className="text-sm text-muted-foreground">Enter the API URL and monitor code.</p>
      <Button onClick={onConnect}>Connection settings</Button>
    </div>
  );
}
