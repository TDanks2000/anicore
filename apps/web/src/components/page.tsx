import type { ReactNode } from "react";

export function PageHeader({
  title,
  detail,
  children,
}: {
  title: string;
  detail?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <header className="flex min-h-12 flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-border px-5 py-2">
      <div className="flex min-w-0 flex-wrap items-baseline gap-x-3">
        <h1 className="text-sm font-medium">{title}</h1>
        {detail ? <p className="min-w-0 text-xs text-muted-foreground">{detail}</p> : null}
      </div>
      {children ? <div className="flex flex-wrap items-center gap-2">{children}</div> : null}
    </header>
  );
}

export function KeyValue({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-1 text-[13px]">
      <dt className="shrink-0 text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words text-right">{children}</dd>
    </div>
  );
}

/** A row of related figures separated by hairlines rather than boxed individually. */
export function StatStrip({
  label,
  items,
}: {
  label: string;
  items: { label: string; value: string; hint?: string }[];
}) {
  return (
    <dl
      aria-label={label}
      className="grid grid-cols-2 gap-px border-b border-border bg-border xl:grid-cols-4"
    >
      {items.map((item) => (
        <div key={item.label} className="min-w-0 bg-card px-5 py-3">
          <dt className="text-xs text-muted-foreground">{item.label}</dt>
          <dd
            className="truncate text-xl font-medium tracking-tight tabular-nums"
            title={item.value}
          >
            {item.value}
          </dd>
          {item.hint ? (
            <dd className="truncate text-xs text-muted-foreground" title={item.hint}>
              {item.hint}
            </dd>
          ) : null}
        </div>
      ))}
    </dl>
  );
}
