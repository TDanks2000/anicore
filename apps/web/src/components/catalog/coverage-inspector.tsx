import type { AnimeFull, AnimeLanguageStatusResponse } from "@/lib/anime-api";
import { inspectCoverage } from "@/lib/coverage-inspector";
import { formatLanguageName } from "@/lib/language-status";

export function CoverageInspector({
  anime,
  language,
  languageCode,
}: {
  anime: AnimeFull;
  language: AnimeLanguageStatusResponse;
  languageCode: string;
}) {
  return (
    <details>
      <summary className="cursor-pointer text-sm font-semibold">Why this result? Coverage</summary>
      <div className="mt-4 flex flex-col gap-4">
        <p className="text-xs text-muted-foreground">
          Evidence weights describe source strength, not measured probabilities. Language-track
          existence, episode coverage and current regional licensing are separate questions.
        </p>
        <div className="grid gap-3 sm:grid-cols-2">
          {(["audio", "subtitle"] as const).map((mediaType) => {
            const coverage = inspectCoverage(
              anime.episodes,
              language.episodes,
              languageCode,
              mediaType,
              anime.episodeCount,
            );
            const status = language.statuses.find(
              (row) => row.languageCode === languageCode && row.mediaType === mediaType,
            );
            return (
              <div key={mediaType} className="text-xs">
                <h3 className="mb-2 text-sm font-medium">
                  {formatLanguageName(languageCode)} ·{" "}
                  {mediaType === "audio" ? "Audio" : "Subtitles"}
                </h3>
                <p>
                  Track status: {status?.status.replaceAll("_", " ") ?? "unknown"}
                  {status?.isManualOverride ? " · manual override" : ""}
                </p>
                {status ? (
                  <p className="mt-1 text-muted-foreground">
                    Evidence weight {status.confidence}/100
                    {status.notes ? ` · ${status.notes}` : ""}
                  </p>
                ) : null}
                <p className="mt-2">
                  {coverage.available} available · {coverage.missing} missing · {coverage.unknown}{" "}
                  unknown
                </p>
                {coverage.partial > 0 ? (
                  <p className="mt-1 text-muted-foreground">
                    Available includes {coverage.partial} partial result(s); these do not establish
                    complete coverage.
                  </p>
                ) : null}
                <p className="mt-1 text-muted-foreground">
                  {coverage.recorded} recorded normal episodes · {coverage.expected ?? "unknown"}{" "}
                  expected
                </p>
                {coverage.unrecorded ? (
                  <p className="mt-1 text-warning">
                    {coverage.unrecorded} expected episodes have no local episode record.
                  </p>
                ) : null}
                <p className="mt-2 font-medium">
                  {coverage.complete
                    ? "Complete known coverage"
                    : "Complete coverage has not been established."}
                </p>
                <p className="mt-1 text-muted-foreground">
                  Specials are excluded. Unrecorded expected episodes are shown separately from
                  unknown recorded episodes.
                </p>
              </div>
            );
          })}
        </div>
      </div>
    </details>
  );
}
