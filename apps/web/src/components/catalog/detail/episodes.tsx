import { Check } from "lucide-react";
import { useMemo } from "react";

import { Hint, STATUS_TEXT } from "@/components/catalog/detail/parts";
import { Button } from "@/components/ui/button";
import { Select, SelectItem } from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { AnimeEpisode, EpisodeLanguageStatusRow } from "@/lib/anime-api";
import { animeEpisodeTitle } from "@/lib/anime-format";
import {
  buildEpisodeStatusMap,
  episodeCoverage,
  episodeLanguageStatusLabel,
  episodeLanguageStatusTone,
  episodeStatusKey,
  formatLanguageName,
} from "@/lib/language-status";

export function Episodes({
  episodes,
  statuses,
  languages,
  language,
  onLanguageChange,
}: {
  episodes: AnimeEpisode[];
  statuses: EpisodeLanguageStatusRow[];
  languages: string[];
  language: string;
  onLanguageChange: (code: string) => void;
}) {
  const statusMap = useMemo(() => buildEpisodeStatusMap(statuses), [statuses]);
  if (!episodes.length) return <Hint>No seasons or episodes recorded yet.</Hint>;

  const numbers = new Set(episodes.map((episode) => episode.number));
  const coverage = (mediaType: "audio" | "subtitle") => {
    const result = episodeCoverage(statuses, language, mediaType, episodes.length, numbers);
    return `${result.known ? result.available : "?"}/${result.total}`;
  };
  const bySeason = new Map<number | null, AnimeEpisode[]>();
  for (const episode of episodes) {
    const key = episode.seasonNumber ?? null;
    const group = bySeason.get(key) ?? [];
    group.push(episode);
    bySeason.set(key, group);
  }
  const seasons = [...bySeason].sort(([a], [b]) => (a ?? Infinity) - (b ?? Infinity));

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm tabular-nums text-muted-foreground">
          Audio {coverage("audio")} · Subtitles {coverage("subtitle")}
        </p>
        {languages.length > 1 ? (
          <Select
            aria-label="Episode language"
            containerClassName="w-[10.5rem]"
            className="h-8 pl-2.5 text-xs"
            value={language}
            onValueChange={onLanguageChange}
          >
            {languages.map((code) => (
              <SelectItem key={code} value={code}>
                {formatLanguageName(code)}
              </SelectItem>
            ))}
          </Select>
        ) : null}
      </div>
      {!statuses.some((row) => row.languageCode === language) ? (
        <Hint>No episode-level status recorded for {formatLanguageName(language)} yet.</Hint>
      ) : null}
      {seasons.length > 1 ? (
        <nav aria-label="Jump to season" className="flex flex-wrap gap-2">
          {seasons.map(([season, rows]) => (
            <Button
              key={season ?? "unassigned"}
              variant="outline"
              size="sm"
              onClick={() =>
                document.getElementById(seasonId(season))?.scrollIntoView({ block: "start" })
              }
            >
              {seasonName(season)}
              <span className="text-muted-foreground">{rows.length}</span>
            </Button>
          ))}
        </nav>
      ) : null}
      {seasons.map(([season, rows]) => (
        <section key={season ?? "unassigned"} id={seasonId(season)}>
          {seasons.length > 1 ? (
            <h3 className="pb-1 text-sm font-semibold">{seasonName(season)}</h3>
          ) : null}
          <Table className="table-fixed">
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead className="w-12">#</TableHead>
                <TableHead>Title</TableHead>
                <TableHead className="hidden w-28 sm:table-cell">Aired</TableHead>
                <TableHead className="w-14 px-1 text-center sm:w-20">Audio</TableHead>
                <TableHead className="w-14 px-1 text-center sm:w-20">Sub</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {[...rows]
                .sort((a, b) => (a.sortNumber ?? a.number) - (b.sortNumber ?? b.number))
                .map((episode) => (
                  <TableRow key={episode.id}>
                    <TableCell className="py-2 tabular-nums text-muted-foreground">
                      {episode.displayNumber ?? episode.number}
                    </TableCell>
                    <TableCell className="break-words py-2">
                      {animeEpisodeTitle(episode)}
                      {episode.airDate ? (
                        <div className="text-xs text-muted-foreground sm:hidden">
                          {episode.airDate}
                        </div>
                      ) : null}
                    </TableCell>
                    <TableCell className="hidden py-2 tabular-nums text-muted-foreground sm:table-cell">
                      {episode.airDate ?? "—"}
                    </TableCell>
                    {(["audio", "subtitle"] as const).map((mediaType) => (
                      <TableCell key={mediaType} className="px-1 py-2 text-center text-xs">
                        <EpisodeStatus
                          row={statusMap.get(episodeStatusKey(episode.number, language, mediaType))}
                        />
                      </TableCell>
                    ))}
                  </TableRow>
                ))}
            </TableBody>
          </Table>
        </section>
      ))}
    </div>
  );
}

function EpisodeStatus({ row }: { row?: EpisodeLanguageStatusRow }) {
  if (!row || row.status === "unknown") return <span className="text-muted-foreground">—</span>;
  const label = episodeLanguageStatusLabel(row.status);
  return (
    <span
      className={STATUS_TEXT[episodeLanguageStatusTone(row.status)]}
      title={`${label} · ${row.provider} · evidence weight ${row.confidence}/100`}
    >
      {row.status === "available" ? (
        <>
          <Check className="mx-auto size-4" aria-hidden="true" />
          <span className="sr-only">{label}</span>
        </>
      ) : (
        label
      )}
    </span>
  );
}

function seasonId(season: number | null) {
  return `catalog-season-${season ?? "unassigned"}`;
}

function seasonName(season: number | null) {
  if (season === null) return "Season not recorded";
  return season === 0 ? "Specials" : `Season ${season}`;
}
