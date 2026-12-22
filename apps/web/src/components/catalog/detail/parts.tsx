import { ExternalLink } from "lucide-react";
import type { ReactNode } from "react";

import type { LanguageStatusTone } from "@/lib/language-status";

export const STATUS_TEXT: Record<LanguageStatusTone, string> = {
  success: "text-success",
  default: "text-primary",
  warning: "text-warning",
  destructive: "text-destructive",
  secondary: "text-muted-foreground",
  outline: "text-muted-foreground",
};

export function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <h3 className="text-sm font-semibold">{title}</h3>
      {children}
    </section>
  );
}

export function Hint({ children }: { children: ReactNode }) {
  return <p className="text-sm text-muted-foreground">{children}</p>;
}

export function TextLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className="inline-flex items-center gap-1 text-primary hover:underline"
    >
      {children}
      <ExternalLink className="size-3 shrink-0" aria-hidden="true" />
    </a>
  );
}
