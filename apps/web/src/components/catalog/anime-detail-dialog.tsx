import { CircleAlert, X } from "lucide-react";
import { Fragment, type ReactNode, useEffect, useMemo, useState } from "react";

import { AnimeCover } from "@/components/catalog/anime-cover";
import { CoverageInspector } from "@/components/catalog/coverage-inspector";
import { Episodes } from "@/components/catalog/detail/episodes";
import { Languages } from "@/components/catalog/detail/languages";
import { MoreDetails, Overview } from "@/components/catalog/detail/overview";
import { Sources } from "@/components/catalog/detail/sources";
import { ProviderFreshnessPanel } from "@/components/catalog/provider-freshness";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/components/ui/toast";
import { useAnimeDetail } from "@/hooks/use-anime-detail";
import type { AnimeListItem } from "@/lib/anime-api";
import { type AnimeScoreTone, animeScoreTone, animeSecondaryTitle } from "@/lib/anime-format";
import { episodeLanguages, groupAnimeLanguageStatuses } from "@/lib/language-status";
import { cn } from "@/lib/utils";

const SCORE_TEXT: Record<AnimeScoreTone, string> = {
  success: "text-success",
  primary: "text-primary",
  warning: "text-warning",
  muted: "text-foreground",
};

const TABS = [
  { id: "episodes", label: "Episodes", className: "" },
  { id: "sources", label: "Sources", className: "" },
  { id: "languages", label: "Languages", className: "" },
  // The info rail holds this on wide screens.
  { id: "overview", label: "Overview", className: "lg:hidden" },
  { id: "more", label: "More", className: "" },
] as const;

type TabId = (typeof TABS)[number]["id"];

export function AnimeDetailDialog({
  anime,
  apiUrl,
  onClose,
  revision,
  initialLanguage,
}: {
  anime: AnimeListItem | null;
  apiUrl: string;
  onClose: () => void;
  revision?: string | null;
  initialLanguage?: string;
}) {
  const animeId = anime?.id ?? null;
  const { data, loading, error, retry } = useAnimeDetail(apiUrl, animeId, revision);
  const [language, setLanguage] = useState(initialLanguage ?? "en");
  const [tab, setTab] = useState<TabId>("episodes");
  const { toast } = useToast();
  useEffect(() => {
    setLanguage(initialLanguage ?? "en");
    setTab("episodes");
  }, [animeId, initialLanguage]);
  useEffect(() => {
    if (error && animeId !== null) {
      toast({
        id: `anime-detail-${animeId}`,
        variant: "error",
        title: "Unable to load details",
        description: error,
      });
    }
  }, [animeId, error, toast]);
  const full = data?.full.id === animeId ? data.full : null;
  const shownAnime = full ?? anime;
  const languages = useMemo(
    () => (data ? episodeLanguages(data.language.episodes, data.language.statuses) : []),
    [data],
  );
  // Prefer English when available; otherwise show whatever has data.
  useEffect(() => {
    if (languages.length === 0) return;
    setLanguage((current) =>
      languages.includes(current) ? current : languages.includes("en") ? "en" : languages[0]!,
    );
  }, [languages]);
  const counts: Partial<Record<TabId, number>> =
    full && data
      ? {
          episodes: full.episodes.length,
          sources: full.mappings.length + (full.segmentMappings?.length ?? 0),
          languages: groupAnimeLanguageStatuses(data.language.statuses).length,
        }
      : {};
  return (
    <Dialog
      open={anime !== null}
      onClose={onClose}
      labelledBy="anime-detail-title"
      className="h-[min(860px,calc(100dvh-2rem))] max-h-[calc(100dvh-2rem)] max-w-6xl"
    >
      {anime && shownAnime ? (
        <div className="relative flex h-full min-h-0 flex-col lg:flex-row">
          <Button
            variant="ghost"
            size="icon"
            onClick={onClose}
            aria-label="Close details"
            className="absolute right-3 top-3 z-20"
          >
            <X />
          </Button>
          <aside className="shrink-0 border-b border-border lg:w-80 lg:overflow-y-auto lg:border-r lg:border-b-0">
            <header className="flex gap-4 p-5 pr-14 lg:pr-5">
              <AnimeCover
                item={shownAnime}
                className="h-28 w-20 rounded-md"
                iconClassName="size-5"
              />
              <div className="min-w-0">
                <h2 id="anime-detail-title" className="text-lg font-semibold leading-tight">
                  {shownAnime.titleRomaji}
                </h2>
                <TitleAlternates anime={shownAnime} />
                {shownAnime.averageScore !== null ? (
                  <p className="mt-2 text-sm text-muted-foreground">
                    Score{" "}
                    <span
                      className={cn(
                        "text-base font-semibold tabular-nums",
                        SCORE_TEXT[animeScoreTone(shownAnime.averageScore)],
                      )}
                    >
                      {shownAnime.averageScore}
                    </span>
                    {full && full.meanScore !== null && full.meanScore !== full.averageScore
                      ? ` · mean ${full.meanScore}`
                      : null}
                  </p>
                ) : null}
              </div>
            </header>
            {full ? (
              <div className="hidden px-5 pb-5 lg:block">
                <Overview anime={full} />
              </div>
            ) : null}
          </aside>
          <div className="flex min-h-0 min-w-0 flex-1 flex-col">
            {loading ? (
              <DetailSkeleton />
            ) : error && !full ? (
              <DetailError message={error} onRetry={retry} />
            ) : full && data ? (
              <Fragment key={full.id}>
                <Tabs active={tab} onChange={setTab} counts={counts} />
                {error ? (
                  <div
                    role="status"
                    className="flex items-center justify-between gap-3 border-b border-border px-5 py-2 text-sm"
                  >
                    <span>Refresh failed. Showing the last loaded details.</span>
                    <Button variant="outline" size="sm" onClick={retry}>
                      Retry
                    </Button>
                  </div>
                ) : null}
                <TabPanel id="episodes" active={tab}>
                  <Episodes
                    episodes={full.episodes}
                    statuses={data.language.episodes}
                    languages={languages}
                    language={language}
                    onLanguageChange={setLanguage}
                  />
                </TabPanel>
                <TabPanel id="sources" active={tab}>
                  <Sources anime={full} />
                  <ProviderFreshnessPanel apiUrl={apiUrl} animeId={full.id} revision={revision} />
                </TabPanel>
                <TabPanel id="languages" active={tab}>
                  <Languages language={data.language} />
                  <CoverageInspector
                    anime={full}
                    language={data.language}
                    languageCode={language}
                  />
                </TabPanel>
                <TabPanel id="overview" active={tab}>
                  <Overview anime={full} />
                </TabPanel>
                <TabPanel id="more" active={tab}>
                  <MoreDetails anime={full} />
                </TabPanel>
              </Fragment>
            ) : null}
          </div>
        </div>
      ) : null}
    </Dialog>
  );
}

function Tabs({
  active,
  onChange,
  counts,
}: {
  active: TabId;
  onChange: (tab: TabId) => void;
  counts: Partial<Record<TabId, number>>;
}) {
  return (
    <div
      role="tablist"
      aria-label="Detail sections"
      className="relative flex shrink-0 gap-3 overflow-x-auto border-b border-border px-3 sm:gap-5 sm:px-5 lg:pr-14"
      onKeyDown={(event) => {
        const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
        if (!step) return;
        const buttons = [...event.currentTarget.querySelectorAll("button")].filter(
          (button) => button.offsetParent !== null,
        );
        const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
        const next = buttons[(index + step + buttons.length) % buttons.length]!;
        next.focus();
        next.click();
      }}
    >
      {TABS.map((item) => (
        <button
          key={item.id}
          type="button"
          role="tab"
          id={`anime-tab-${item.id}`}
          aria-controls={`anime-panel-${item.id}`}
          aria-selected={active === item.id}
          tabIndex={active === item.id ? 0 : -1}
          onClick={() => onChange(item.id)}
          className={cn(
            "shrink-0 border-b-2 py-4 text-sm font-medium focus-visible:-outline-offset-2!",
            active === item.id
              ? "border-primary text-foreground"
              : "border-transparent text-muted-foreground hover:text-foreground",
            item.className,
          )}
        >
          {item.label}
          {counts[item.id] !== undefined ? (
            <span className="ml-1.5 hidden tabular-nums text-muted-foreground sm:inline">
              {counts[item.id]}
            </span>
          ) : null}
        </button>
      ))}
    </div>
  );
}

function TabPanel({ id, active, children }: { id: TabId; active: TabId; children: ReactNode }) {
  return (
    <div
      role="tabpanel"
      id={`anime-panel-${id}`}
      aria-labelledby={`anime-tab-${id}`}
      hidden={active !== id}
      className="min-h-0 flex-1 space-y-6 overflow-y-auto p-5"
    >
      {children}
    </div>
  );
}

function TitleAlternates({ anime }: { anime: AnimeListItem }) {
  const secondary = animeSecondaryTitle(anime);
  const native =
    anime.titleNative && anime.titleNative !== anime.titleRomaji && anime.titleNative !== secondary
      ? anime.titleNative
      : null;
  if (!secondary && !native) return null;
  return (
    <div className="mt-1 flex flex-col gap-0.5">
      {secondary ? <p className="text-sm text-muted-foreground">{secondary}</p> : null}
      {native ? <p className="text-sm text-muted-foreground/80">{native}</p> : null}
    </div>
  );
}

function DetailError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="flex flex-col items-center gap-3 p-12 text-center">
      <div className="flex size-12 items-center justify-center rounded-full bg-destructive/10 text-destructive">
        <CircleAlert className="size-5" aria-hidden="true" />
      </div>
      <div className="space-y-1">
        <p className="font-medium">Couldn't load details</p>
        <p className="max-w-md break-words text-sm text-muted-foreground">{message}</p>
      </div>
      <Button variant="outline" size="sm" onClick={onRetry}>
        Try again
      </Button>
    </div>
  );
}

function DetailSkeleton() {
  return (
    <div className="flex flex-col gap-6 p-5">
      <div className="flex flex-col gap-2">
        <Skeleton className="h-4 w-3/4" />
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-4 w-5/6" />
      </div>
      <Skeleton className="h-24 w-full rounded-lg" />
      <Skeleton className="h-44 w-full rounded-lg" />
    </div>
  );
}
