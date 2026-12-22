import { Hint, STATUS_TEXT, TextLink } from "@/components/catalog/detail/parts";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { AnimeLanguageStatusResponse, AnimeLanguageStatusRow } from "@/lib/anime-api";
import {
  animeLanguageStatusLabel,
  animeLanguageStatusTone,
  evidenceLink,
  formatLanguageName,
  groupAnimeLanguageStatuses,
  languageEvidenceSource,
} from "@/lib/language-status";

export function Languages({ language }: { language: AnimeLanguageStatusResponse }) {
  const coverage = groupAnimeLanguageStatuses(language.statuses);
  return (
    <div className="flex flex-col gap-3">
      {coverage.length === 0 ? (
        <Hint>No language status recorded yet.</Hint>
      ) : (
        <Table className="table-fixed">
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead>Language</TableHead>
              <TableHead>Audio</TableHead>
              <TableHead>Subtitles</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {coverage.map((entry) => (
              <TableRow key={entry.languageCode}>
                <TableCell className="py-2 font-medium">
                  {formatLanguageName(entry.languageCode)}
                </TableCell>
                <TableCell className="py-2">
                  <TrackStatus row={entry.audio} />
                </TableCell>
                <TableCell className="py-2">
                  <TrackStatus row={entry.subtitle} />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      <p className="text-xs text-muted-foreground">
        Confirmed status establishes that a language track exists. Episode coverage is verified
        separately; unknown coverage does not mean unavailable.
      </p>
      {language.evidence.length > 0 ? (
        <details>
          <summary className="cursor-pointer text-sm font-semibold">
            Availability evidence ({language.evidence.length})
          </summary>
          <ul className="mt-2 divide-y divide-border text-xs">
            {language.evidence.map((item) => {
              const url = evidenceLink(item.sourceUrl);
              const source = languageEvidenceSource(item.sourceUrl, item.source);
              return (
                <li key={item.id} className="flex flex-wrap justify-between gap-2 py-1.5">
                  <span>
                    {formatLanguageName(item.languageCode)} ·{" "}
                    {item.mediaType === "audio" ? "Audio" : "Subtitles"} ·{" "}
                    {item.value.replaceAll("_", " ")}
                  </span>
                  <span className="flex gap-3 text-muted-foreground">
                    {url ? <TextLink href={url}>{source}</TextLink> : source}
                    <span className="tabular-nums">Weight {item.confidence}/100</span>
                  </span>
                </li>
              );
            })}
          </ul>
        </details>
      ) : null}
    </div>
  );
}

function TrackStatus({ row }: { row: AnimeLanguageStatusRow | null }) {
  if (!row) return <span className="text-muted-foreground">—</span>;
  return (
    <>
      <span className={STATUS_TEXT[animeLanguageStatusTone(row.status)]}>
        {animeLanguageStatusLabel(row.status)}
      </span>
      <div className="text-xs tabular-nums text-muted-foreground">
        {row.confidence > 0 ? `Weight ${row.confidence}/100` : null}
        {row.isManualOverride ? " · manual" : null}
      </div>
    </>
  );
}
