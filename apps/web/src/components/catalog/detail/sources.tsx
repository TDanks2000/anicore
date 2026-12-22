import { ChevronRight } from "lucide-react";
import { Fragment, useState } from "react";

import { Hint, TextLink } from "@/components/catalog/detail/parts";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { AnimeFull, AnimeMapping, AnimeSegmentMapping } from "@/lib/anime-api";
import { animeProviderLabel, segmentRangeLabel } from "@/lib/anime-format";
import { evidenceLink } from "@/lib/language-status";
import { cn } from "@/lib/utils";

export function Sources({ anime }: { anime: AnimeFull }) {
  const rows = [
    ...anime.mappings.map((mapping) => ({ key: `title-${mapping.id}`, mapping })),
    ...(anime.segmentMappings ?? []).map((mapping) => ({ key: `segment-${mapping.id}`, mapping })),
  ];
  if (!rows.length) return <Hint>No provider mappings recorded.</Hint>;
  return (
    <div className="flex flex-col gap-3">
      <Table>
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead>Provider</TableHead>
            <TableHead>ID</TableHead>
            <TableHead className="hidden w-36 md:table-cell">Match</TableHead>
            <TableHead className="hidden w-20 text-right sm:table-cell">Weight</TableHead>
            <TableHead className="hidden w-28 md:table-cell">Updated</TableHead>
            <TableHead className="w-20">
              <span className="sr-only">Provider record</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map(({ key, mapping }) => (
            <SourceRow key={key} mapping={mapping} />
          ))}
        </TableBody>
      </Table>
      <p className="text-xs text-muted-foreground">
        These are stored mappings, not a new matching decision. A title mapping alone does not
        establish episode alignment. Evidence weights describe source strength, not measured
        probabilities.
      </p>
    </div>
  );
}

function SourceRow({ mapping }: { mapping: AnimeMapping | AnimeSegmentMapping }) {
  const [open, setOpen] = useState(false);
  const segments = "segments" in mapping ? mapping.segments : null;
  const url = evidenceLink(mapping.providerUrl);
  return (
    <Fragment>
      <TableRow>
        <TableCell className="py-2">
          <button
            type="button"
            aria-expanded={open}
            onClick={() => setOpen(!open)}
            className="flex items-center gap-1.5 text-left font-medium"
          >
            <ChevronRight
              className={cn("size-3.5 shrink-0 text-muted-foreground", open && "rotate-90")}
              aria-hidden="true"
            />
            {animeProviderLabel(mapping.provider)}
          </button>
          {segments?.length ? (
            <div className="pl-5 text-xs text-muted-foreground">
              {segments.map(segmentRangeLabel).join(", ")}
            </div>
          ) : null}
        </TableCell>
        <TableCell className="min-w-24 break-all py-2 font-mono text-xs">
          {mapping.providerId}
        </TableCell>
        <TableCell className="hidden py-2 text-muted-foreground md:table-cell">
          {mapping.source.replaceAll("_", " ")}
          {segments ? " · shared season" : null}
          {mapping.isPrimary ? null : " · secondary"}
        </TableCell>
        <TableCell className="hidden py-2 text-right tabular-nums sm:table-cell">
          {mapping.confidence}
        </TableCell>
        <TableCell className="hidden py-2 tabular-nums text-muted-foreground md:table-cell">
          {new Date(mapping.updatedAt).toLocaleDateString()}
        </TableCell>
        <TableCell className="py-2 text-right">
          {url ? <TextLink href={url}>Open</TextLink> : null}
        </TableCell>
      </TableRow>
      {open ? (
        <TableRow className="hover:bg-transparent">
          <TableCell colSpan={6} className="bg-muted/40 py-3 pl-8 text-xs">
            <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 break-words">
              <Detail label="Mapping record" value={mapping.id} />
              <Detail label="Match source" value={mapping.source.replaceAll("_", " ")} />
              <Detail label="Priority" value={mapping.isPrimary ? "Primary" : "Secondary"} />
              <Detail label="Evidence weight" value={`${mapping.confidence}/100`} />
              {mapping.providerSlug ? <Detail label="Slug" value={mapping.providerSlug} /> : null}
              {mapping.providerUrl ? <Detail label="URL" value={mapping.providerUrl} /> : null}
              <Detail label="Updated" value={new Date(mapping.updatedAt).toLocaleString()} />
              {"createdAt" in mapping ? (
                <Detail label="Created" value={new Date(mapping.createdAt).toLocaleString()} />
              ) : null}
              {segments?.map((segment) => (
                <Detail
                  key={`${segment.providerEpisodeStart}-${segment.localEpisodeStart}`}
                  label="Alignment"
                  value={`Provider ${segment.providerEpisodeStart}–${segment.providerEpisodeEnd} → catalog ${segment.localEpisodeStart}–${segment.localEpisodeEnd}`}
                />
              ))}
              {segments && !segments.length ? (
                <Detail label="Alignment" value="No episode alignment recorded." />
              ) : null}
            </dl>
          </TableCell>
        </TableRow>
      ) : null}
    </Fragment>
  );
}

function Detail({ label, value }: { label: string; value: string | number }) {
  return (
    <>
      <dt className="text-muted-foreground">{label}</dt>
      <dd>{value}</dd>
    </>
  );
}
