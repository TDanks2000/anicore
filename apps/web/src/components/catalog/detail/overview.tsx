import type { ReactNode } from "react";

import { Hint, Section, TextLink } from "@/components/catalog/detail/parts";
import type { AnimeFull } from "@/lib/anime-api";
import {
  animeDescriptionText,
  animeFormatLabel,
  animeStatusLabel,
  formatSeasonYear,
} from "@/lib/anime-format";

export function Overview({ anime }: { anime: AnimeFull }) {
  const description = animeDescriptionText(anime.description);
  const facts: Array<[string, ReactNode]> = [
    ["Format", animeFormatLabel(anime.format)],
    ["Status", animeStatusLabel(anime.status)],
    ["Season", formatSeasonYear(anime.season, anime.seasonYear)],
    ["Episodes", anime.episodeCount ?? (anime.episodes.length || "—")],
    ["Duration", anime.durationMinutes === null ? "—" : `${anime.durationMinutes} min`],
    ["Aired", formatAired(anime.startDate, anime.endDate)],
    ["Source", capitalize(anime.source) ?? "—"],
    ["Country", anime.countryOfOrigin ?? "—"],
    ["Popularity", anime.popularity?.toLocaleString() ?? "—"],
  ];
  return (
    <div className="flex flex-col gap-5">
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-sm">
        {facts.map(([label, value]) => (
          <div key={label} className="contents">
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="break-words text-right">{value}</dd>
          </div>
        ))}
      </dl>
      <Section title="Synopsis">
        {description ? (
          <p className="whitespace-pre-line text-sm leading-relaxed text-muted-foreground">
            {description}
          </p>
        ) : (
          <Hint>No synopsis available.</Hint>
        )}
      </Section>
      {anime.genres.length > 0 ? (
        <Section title="Genres">
          <Hint>{anime.genres.join(", ")}</Hint>
        </Section>
      ) : null}
      {anime.studios.length > 0 ? (
        <Section title="Studios">
          <p className="text-sm text-muted-foreground">
            {anime.studios.map((studio, index) => (
              <span key={studio.id}>
                {index > 0 ? ", " : null}
                <span className={studio.isMain ? "text-foreground" : undefined}>{studio.name}</span>
              </span>
            ))}
          </p>
        </Section>
      ) : null}
    </div>
  );
}

export function MoreDetails({ anime }: { anime: AnimeFull }) {
  const tags = [...anime.tags].sort((a, b) => (b.rank ?? 0) - (a.rank ?? 0));
  if (
    !tags.length &&
    !anime.synonyms.length &&
    !anime.relations.length &&
    !anime.externalLinks.length
  ) {
    return <Hint>No tags, alternative titles, related entries or links recorded.</Hint>;
  }
  return (
    <div className="flex flex-col gap-6">
      {tags.length > 0 ? (
        <Section title="Tags">
          <ul className="grid gap-x-8 gap-y-1 text-sm sm:grid-cols-2 xl:grid-cols-3">
            {tags.map((tag) => (
              <li key={tag.id} className="flex justify-between gap-3">
                <span>{tag.name}</span>
                {tag.rank !== null ? (
                  <span className="tabular-nums text-muted-foreground">{tag.rank}%</span>
                ) : null}
              </li>
            ))}
          </ul>
        </Section>
      ) : null}
      {anime.synonyms.length > 0 ? (
        <Section title="Alternative titles">
          <ul className="space-y-1 text-sm">
            {anime.synonyms.map((title) => (
              <li key={title}>{title}</li>
            ))}
          </ul>
        </Section>
      ) : null}
      {anime.relations.length > 0 ? (
        <Section title="Related entries">
          <ul className="space-y-1 text-sm">
            {anime.relations.map((relation) => (
              <li key={relation.id} className="flex gap-3">
                <span className="w-32 text-muted-foreground">
                  {capitalize(relation.relationType.replaceAll("_", " "))}
                </span>
                Catalog ID {relation.relatedAnimeId}
              </li>
            ))}
          </ul>
        </Section>
      ) : null}
      {anime.externalLinks.length > 0 ? (
        <Section title="External links">
          <ul className="flex flex-wrap gap-x-5 gap-y-1.5 text-sm">
            {anime.externalLinks.map((link) => (
              <li key={link.id}>
                <TextLink href={link.url}>{link.site}</TextLink>
                {link.type ? <span className="text-muted-foreground"> · {link.type}</span> : null}
              </li>
            ))}
          </ul>
        </Section>
      ) : null}
    </div>
  );
}

function capitalize(value: string | null): string | null {
  if (!value) return null;
  return value.charAt(0).toUpperCase() + value.slice(1).toLowerCase();
}

function formatAired(start: string | null, end: string | null): string {
  if (start && end) return `${start} → ${end}`;
  return start ?? end ?? "—";
}
