import {
  ClipboardCheck,
  Database,
  type LucideIcon,
  Moon,
  RefreshCw,
  Search,
  Sun,
  Table2,
  TerminalSquare,
} from "lucide-react";
import { lazy, type ReactNode, useCallback, useEffect, useState } from "react";

import { AsyncContent } from "@/components/async-content";
import { ConnectionDialog } from "@/components/monitor/connection-dialog";
import { StatusDot, type StatusTone } from "@/components/monitor/status-dot";
import { Button } from "@/components/ui/button";
import { useDashboardView } from "@/hooks/use-dashboard-view";
import { type ConnectionState, useSyncMonitor } from "@/hooks/use-sync-monitor";
import { completionPercent } from "@/lib/format";
import { cn } from "@/lib/utils";
import { type DashboardView, VIEW_HASHES } from "@/lib/views";
import { useTheme } from "./theme-provider";

const loadCatalog = () => import("@/components/catalog/anime-catalog-view");
const loadMonitor = () => import("@/components/monitor/monitor-view");
const loadData = () => import("@/components/monitor/data-view");
const loadLogs = () => import("@/components/monitor/logs-view");
const loadReview = () => import("@/components/review/language-review-view");
const LanguageReviewView = lazy(() =>
  loadReview().then((module) => ({ default: module.LanguageReviewView })),
);
const AnimeCatalogView = lazy(() =>
  loadCatalog().then((module) => ({ default: module.AnimeCatalogView })),
);
const MonitorView = lazy(() => loadMonitor().then((module) => ({ default: module.MonitorView })));
const DataCacheView = lazy(() => loadData().then((module) => ({ default: module.DataCacheView })));
const LogsView = lazy(() => loadLogs().then((module) => ({ default: module.LogsView })));

const VIEWS: Record<
  DashboardView,
  { label: string; icon: LucideIcon; load: () => Promise<unknown> }
> = {
  monitor: { label: "Sync", icon: RefreshCw, load: loadMonitor },
  catalog: { label: "Catalog", icon: Table2, load: loadCatalog },
  review: { label: "Language review", icon: ClipboardCheck, load: loadReview },
  data: { label: "Cache & proxies", icon: Database, load: loadData },
  logs: { label: "Logs", icon: TerminalSquare, load: loadLogs },
};

const CONNECTION: Record<ConnectionState, { label: string; tone: StatusTone }> = {
  idle: { label: "Not connected", tone: "neutral" },
  loading: { label: "Connecting", tone: "warning" },
  ready: { label: "Connected", tone: "success" },
  error: { label: "Connection failed", tone: "destructive" },
};

export function App() {
  const { resolvedTheme, setTheme } = useTheme();
  const monitor = useSyncMonitor();
  const view = useDashboardView();
  const [connectionOpen, setConnectionOpen] = useState(false);
  const [focusSearch, setFocusSearch] = useState(false);
  const openConnection = () => setConnectionOpen(true);
  const onSearchFocused = useCallback(() => setFocusSearch(false), []);

  const connection = monitor.stale
    ? { label: "Reconnecting", tone: "warning" as const }
    : CONNECTION[monitor.connectionState];
  const percent = monitor.statusPayload?.active
    ? `${completionPercent(monitor.statusPayload.status)}%`
    : null;
  const errorCount = monitor.events.filter((event) => event.level === "error").length;
  const nextTheme = resolvedTheme === "dark" ? "light" : "dark";

  useEffect(() => {
    document.title = `${VIEWS[view].label} · AniCore`;
    // The phone nav scrolls sideways; keep the current tab visible.
    document
      .querySelector('nav [aria-current="page"]')
      ?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [view]);

  const findAnime = useCallback(() => {
    setFocusSearch(true);
    window.location.hash = VIEW_HASHES.catalog;
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== "k") return;
      // An open modal keeps the page behind it inert.
      if (document.querySelector("dialog[open]")) return;
      event.preventDefault();
      findAnime();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [findAnime]);

  return (
    <div className="min-h-screen bg-background text-foreground md:flex">
      <div className="flex min-w-0 flex-col gap-2 p-2 md:sticky md:top-0 md:h-screen md:w-56 md:shrink-0 md:overflow-y-auto md:p-3">
        <div className="flex items-center gap-2 px-2 py-1 font-semibold">
          <svg viewBox="0 0 24 24" className="size-[18px]" aria-hidden="true">
            <path d="M5 19 12 5l7 14" fill="none" stroke="currentColor" strokeWidth="2.4" />
          </svg>
          AniCore
        </div>
        <Button
          variant="outline"
          size="sm"
          className="justify-start text-muted-foreground max-md:hidden"
          onClick={findAnime}
        >
          <Search />
          Find anime
          <kbd className="ml-auto font-mono text-[11px]">Ctrl K</kbd>
        </Button>
        <nav
          aria-label="Dashboard views"
          className="relative flex gap-px overflow-x-auto md:flex-col"
        >
          {(Object.keys(VIEWS) as DashboardView[]).map((key) => (
            <ViewLink key={key} view={key} current={view}>
              {key === "monitor" && percent ? (
                <span className="text-xs text-primary tabular-nums">{percent}</span>
              ) : key === "logs" && errorCount ? (
                <span className="text-xs text-destructive tabular-nums">
                  {errorCount}
                  <span className="sr-only"> recent errors</span>
                </span>
              ) : null}
            </ViewLink>
          ))}
        </nav>
        <div className="flex items-center gap-1 md:mt-auto">
          <Button
            variant="ghost"
            className="h-auto min-w-0 flex-1 flex-col items-start gap-0 px-2 py-1"
            onClick={openConnection}
            title="Connection settings"
          >
            <span className="flex items-center gap-2 text-[13px]">
              <StatusDot tone={connection.tone} />
              {connection.label}
            </span>
            <span className="max-w-full truncate font-mono text-[11px] font-normal text-muted-foreground">
              {monitor.apiUrl || "No API configured"}
            </span>
          </Button>
          <Button
            variant="ghost"
            size="icon"
            aria-label="Refresh sync data"
            disabled={!monitor.client}
            onClick={() => void monitor.refresh(true)}
          >
            <RefreshCw />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            aria-label={`Switch to ${nextTheme} mode`}
            onClick={() => setTheme(nextTheme)}
          >
            {resolvedTheme === "dark" ? <Sun /> : <Moon />}
          </Button>
        </div>
      </div>

      <main className="min-w-0 flex-1 border-border bg-card max-md:border-t md:my-2 md:mr-2 md:rounded-lg md:border">
        <AsyncContent key={view} label={`Loading ${VIEWS[view].label.toLowerCase()}…`}>
          {view === "monitor" ? (
            <MonitorView monitor={monitor} onConnect={openConnection} />
          ) : view === "review" ? (
            <LanguageReviewView key={monitor.apiUrl} apiUrl={monitor.apiUrl} />
          ) : view === "data" ? (
            <DataCacheView monitor={monitor} onConnect={openConnection} />
          ) : view === "logs" ? (
            <LogsView monitor={monitor} onConnect={openConnection} />
          ) : (
            <AnimeCatalogView
              apiUrl={monitor.apiUrl}
              focusSearch={focusSearch}
              onSearchFocused={onSearchFocused}
            />
          )}
        </AsyncContent>
      </main>

      <ConnectionDialog
        open={connectionOpen}
        onClose={() => setConnectionOpen(false)}
        monitor={monitor}
      />
    </div>
  );
}

function ViewLink({
  view,
  current,
  children,
}: {
  view: DashboardView;
  current: DashboardView;
  children: ReactNode;
}) {
  const { label, icon: Icon, load } = VIEWS[view];
  const preload = () => {
    void load().catch(() => {});
  };

  return (
    <a
      href={VIEW_HASHES[view]}
      onPointerEnter={preload}
      onFocus={preload}
      aria-current={view === current ? "page" : undefined}
      className={cn(
        "flex h-8 shrink-0 items-center gap-2.5 rounded-md px-2 text-[13px] whitespace-nowrap focus-visible:ring-2 focus-visible:ring-ring",
        view === current
          ? "bg-secondary font-medium text-foreground"
          : "text-muted-foreground hover:bg-accent hover:text-foreground",
      )}
    >
      <Icon aria-hidden="true" className="size-[15px]" />
      <span className="flex-1">{label}</span>
      {children}
    </a>
  );
}
