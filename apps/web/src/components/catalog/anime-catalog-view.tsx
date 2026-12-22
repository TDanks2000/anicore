import { RefreshCw } from "lucide-react";
import { lazy, useEffect, useRef, useState } from "react";

import { AsyncContent } from "@/components/async-content";
import { AnimePagination } from "@/components/catalog/anime-pagination";
import { AnimeTable } from "@/components/catalog/anime-table";
import { AnimeToolbar } from "@/components/catalog/anime-toolbar";
import { PageHeader } from "@/components/page";
import { Button } from "@/components/ui/button";
import { useToast } from "@/components/ui/toast";
import { useAnimeCatalog } from "@/hooks/use-anime-catalog";
import { useCatalogueRevision } from "@/hooks/use-catalogue-revision";
import type { AnimeListItem } from "@/lib/anime-api";
import { hasActiveAnimeFilters } from "@/lib/anime-query";

const AnimeDetailDialog = lazy(() =>
  import("@/components/catalog/anime-detail-dialog").then((module) => ({
    default: module.AnimeDetailDialog,
  })),
);

export function AnimeCatalogView({
  apiUrl,
  focusSearch,
  onSearchFocused,
}: {
  apiUrl: string;
  focusSearch: boolean;
  onSearchFocused: () => void;
}) {
  const catalog = useAnimeCatalog(apiUrl);
  const revision = useCatalogueRevision(apiUrl);
  const previousRevision = useRef<string | null>(null);
  useEffect(() => {
    if (
      revision !== null &&
      previousRevision.current !== null &&
      previousRevision.current !== revision
    )
      catalog.refresh();
    previousRevision.current = revision;
  }, [revision, catalog.refresh]);
  const searchRef = useRef<HTMLInputElement>(null);
  const [selected, setSelected] = useState<AnimeListItem | null>(null);
  const [detailsRequested, setDetailsRequested] = useState(false);

  useEffect(() => {
    if (!focusSearch) return;
    searchRef.current?.focus();
    onSearchFocused();
  }, [focusSearch, onSearchFocused]);

  // "/" jumps to search, like most data tools.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "/" || event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }
      event.preventDefault();
      searchRef.current?.focus();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const { toast } = useToast();
  useEffect(() => {
    if (catalog.error) {
      toast({
        id: "catalog-load",
        variant: "error",
        title: "Unable to load the catalog",
        description: catalog.error,
      });
    }
  }, [catalog.error, toast]);

  const hasFilters = hasActiveAnimeFilters(catalog.query);

  const countLabel = catalog.loading
    ? "Loading…"
    : catalog.total === null
      ? "Anime catalog"
      : `${catalog.total.toLocaleString()} anime`;

  return (
    <>
      <PageHeader title="Catalog" detail={countLabel}>
        <Button
          variant="outline"
          size="sm"
          onClick={catalog.refresh}
          disabled={catalog.refreshing || catalog.loading}
        >
          <RefreshCw className={catalog.refreshing ? "animate-spin" : undefined} />
          Refresh
        </Button>
      </PageHeader>

      <div className="border-b border-border px-5 py-3">
        <AnimeToolbar
          query={catalog.query}
          searchRef={searchRef}
          onSearch={catalog.setSearch}
          onFilter={catalog.setFilters}
          onClear={catalog.clearFilters}
        />
      </div>

      {catalog.ready && catalog.error ? (
        <p role="status" className="px-5 py-2 text-sm text-destructive">
          Couldn't refresh the catalog. Showing the last loaded page. Use Refresh to try again.
        </p>
      ) : null}

      <div className="relative">
        {catalog.refreshing ? (
          <div
            aria-hidden="true"
            className="absolute inset-x-0 top-0 z-20 h-0.5 overflow-hidden bg-primary/15"
          >
            <div className="indeterminate-bar h-full w-1/3 bg-primary" />
          </div>
        ) : null}
        <AnimeTable
          query={catalog.query}
          rows={catalog.rows}
          loading={catalog.loading}
          hasFilters={hasFilters}
          error={catalog.error}
          onSort={catalog.sortBy}
          onClearFilters={catalog.clearFilters}
          onRetry={catalog.refresh}
          onSelect={(item) => {
            setDetailsRequested(true);
            setSelected(item);
          }}
        />
      </div>

      <div className="border-t border-border px-5 py-3">
        <AnimePagination
          query={catalog.query}
          total={catalog.total}
          itemCount={catalog.rows.length}
          loading={catalog.loading}
          onPage={catalog.setPage}
          onPageSize={catalog.setPageSize}
        />
      </div>

      {detailsRequested ? (
        <AsyncContent key={apiUrl} label={selected ? "Loading anime details…" : ""}>
          <AnimeDetailDialog
            anime={selected}
            apiUrl={apiUrl}
            revision={revision}
            onClose={() => setSelected(null)}
          />
        </AsyncContent>
      ) : null}
    </>
  );
}
