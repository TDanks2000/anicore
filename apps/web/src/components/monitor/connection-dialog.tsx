import { X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import type { SyncMonitorState } from "@/hooks/use-sync-monitor";
import { formatDate } from "@/lib/format";

export function ConnectionDialog({
  open,
  onClose,
  monitor,
}: {
  open: boolean;
  onClose: () => void;
  monitor: SyncMonitorState;
}) {
  return (
    <Dialog open={open} onClose={onClose} labelledBy="connection-title" className="max-w-md">
      <form
        className="flex flex-col gap-4 p-5"
        onSubmit={(event) => {
          event.preventDefault();
          void monitor.refresh(true);
          onClose();
        }}
      >
        <div className="flex items-center justify-between">
          <h2 id="connection-title" className="text-sm font-medium">
            Connection
          </h2>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label="Close connection settings"
            onClick={onClose}
          >
            <X />
          </Button>
        </div>
        <label className="flex flex-col gap-1.5 text-sm font-medium">
          API URL
          <Input
            value={monitor.apiUrl}
            onChange={(event) => monitor.setApiUrl(event.target.value)}
            placeholder="http://192.168.1.45:3000"
            autoComplete="url"
            spellCheck={false}
          />
        </label>
        <label className="flex flex-col gap-1.5 text-sm font-medium">
          Monitor code
          <Input
            value={monitor.accessCode}
            onChange={(event) => monitor.setAccessCode(event.target.value)}
            placeholder="Paste access code"
            type="password"
            autoComplete="current-password"
          />
        </label>
        <p className="text-xs text-muted-foreground">
          {monitor.lastRefresh
            ? `Last refresh ${formatDate(monitor.lastRefresh)}`
            : "Not refreshed yet"}
        </p>
        {monitor.error ? (
          <p role="alert" className="text-sm text-destructive">
            {monitor.error}
          </p>
        ) : null}
        <Button type="submit">Done</Button>
      </form>
    </Dialog>
  );
}
