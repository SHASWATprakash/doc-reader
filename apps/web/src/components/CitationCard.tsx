"use client";

import { useState } from "react";
import type { Citation } from "@virallens/shared";

export function CitationCard({ citation }: { citation: Citation }) {
  const [expanded, setExpanded] = useState(false);

  return (
    <article className="overflow-hidden rounded-xl border border-sky-200 bg-white shadow-sm">
      <button
        type="button"
        aria-expanded={expanded}
        onClick={() => setExpanded((value) => !value)}
        className="flex w-full items-center justify-between gap-4 px-4 py-3 text-left transition hover:bg-sky-50 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-sky-600"
      >
        <span className="min-w-0">
          <span className="block truncate text-sm font-semibold text-slate-800">
            {citation.documentTitle}
          </span>
          <span className="mt-1 block text-xs font-medium text-slate-500">
            Version {citation.version}
            {citation.pageNumber === null ? "" : ` · Page ${citation.pageNumber}`}
          </span>
        </span>
        <span
          aria-hidden="true"
          className="shrink-0 text-lg text-sky-700"
        >
          {expanded ? "−" : "+"}
        </span>
      </button>
      {expanded && (
        <blockquote className="border-t border-sky-100 bg-sky-50 px-4 py-3 text-sm leading-6 text-slate-700">
          “{citation.quote}”
        </blockquote>
      )}
    </article>
  );
}
