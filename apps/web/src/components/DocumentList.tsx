"use client";

import { useRef, useState } from "react";
import { api, type Document } from "../lib/api";

interface DocumentListProps {
  documents: Document[];
  onChange: (documents: Document[]) => void;
}

const ACCEPTED_FILES = ".pdf,.txt,.md";

function formatDate(value: string): string {
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(new Date(value));
}

export function DocumentList({ documents, onChange }: DocumentListProps) {
  const fileInput = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [busyDocument, setBusyDocument] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function upload(file: File | undefined): Promise<void> {
    if (file === undefined) return;
    setError(null);
    setUploading(true);
    setUploadProgress(0);
    try {
      const saved = await api.uploadDocument(file, setUploadProgress);
      onChange([
        saved,
        ...documents.filter((document) => document.id !== saved.id),
      ]);
    } catch (uploadError) {
      setError(
        uploadError instanceof Error ? uploadError.message : "The upload failed.",
      );
    } finally {
      setUploading(false);
      setUploadProgress(0);
      if (fileInput.current !== null) fileInput.current.value = "";
    }
  }

  async function remove(document: Document): Promise<void> {
    const confirmed = window.confirm(
      `Permanently delete “${document.title}” and all of its versions? This cannot be undone.`,
    );
    if (!confirmed) return;

    const previousDocuments = documents;
    onChange(documents.filter((item) => item.id !== document.id));
    setBusyDocument(document.id);
    setError(null);
    try {
      await api.deleteDocument(document.id);
    } catch (deleteError) {
      onChange(previousDocuments);
      setError(
        deleteError instanceof Error
          ? deleteError.message
          : "The document could not be deleted.",
      );
    } finally {
      setBusyDocument(null);
    }
  }

  function acceptFiles(files: FileList | null): void {
    if (files !== null) void upload(files.item(0) ?? undefined);
  }

  return (
    <section aria-labelledby="documents-heading" className="flex min-h-0 flex-col">
      <div className="flex items-center justify-between">
        <div>
          <h2 id="documents-heading" className="text-sm font-bold text-slate-900">
            Your library
          </h2>
          <p className="mt-1 text-xs text-slate-500">
            {documents.length} {documents.length === 1 ? "document" : "documents"}
          </p>
        </div>
        <button
          type="button"
          onClick={() => fileInput.current?.click()}
          disabled={uploading}
          className="rounded-lg bg-slate-900 px-3 py-2 text-xs font-semibold text-white transition hover:bg-slate-700 disabled:cursor-wait disabled:opacity-60"
        >
          Add file
        </button>
      </div>

      <input
        ref={fileInput}
        type="file"
        accept={ACCEPTED_FILES}
        className="sr-only"
        aria-label="Choose a PDF, TXT, or Markdown file"
        onChange={(event) => acceptFiles(event.currentTarget.files)}
      />

      <div
        onDragEnter={(event) => {
          event.preventDefault();
          setDragging(true);
        }}
        onDragOver={(event) => event.preventDefault()}
        onDragLeave={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
            setDragging(false);
          }
        }}
        onDrop={(event) => {
          event.preventDefault();
          setDragging(false);
          acceptFiles(event.dataTransfer.files);
        }}
        className={`mt-4 rounded-xl border border-dashed px-4 py-4 text-center text-xs transition ${
          dragging
            ? "border-sky-500 bg-sky-50 text-sky-800"
            : "border-slate-300 bg-slate-50 text-slate-500"
        }`}
      >
        <p className="font-medium">Drop a document here</p>
        <p className="mt-1">PDF, TXT, or Markdown · up to 25 MB</p>
      </div>

      {uploading && (
        <div className="mt-3" role="status" aria-live="polite">
          <div className="flex justify-between text-xs text-slate-600">
            <span>Uploading and indexing…</span>
            <span>{uploadProgress}%</span>
          </div>
          <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-slate-200">
            <div
              className="h-full rounded-full bg-sky-600 transition-all"
              style={{ width: `${uploadProgress}%` }}
            />
          </div>
        </div>
      )}

      {error !== null && (
        <p role="alert" className="mt-3 rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-800">
          {error}
        </p>
      )}

      <ul className="mt-4 min-h-0 space-y-2 overflow-y-auto pr-1">
        {documents.length === 0 ? (
          <li className="rounded-xl border border-slate-200 bg-white px-4 py-5 text-center text-sm text-slate-500">
            Your library is empty. Add a document to get started.
          </li>
        ) : (
          documents.map((document) => {
            const isExpanded = expanded === document.id;
            return (
              <li
                key={document.id}
                className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm"
              >
                <div className="flex items-start gap-3">
                  <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-sky-50 text-xs font-bold uppercase text-sky-800">
                    {document.filename.split(".").at(-1)?.slice(0, 3) ?? "DOC"}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold text-slate-800">
                      {document.title}
                    </p>
                    <p className="mt-1 truncate text-xs text-slate-500">
                      {document.filename}
                    </p>
                    <p className="mt-2 text-[11px] text-slate-400">
                      Added {formatDate(document.createdAt)}
                    </p>
                  </div>
                  <span className="shrink-0 rounded-full bg-emerald-50 px-2 py-1 text-[11px] font-bold text-emerald-800">
                    v{document.activeVersion}
                  </span>
                </div>
                <div className="mt-3 flex items-center justify-between border-t border-slate-100 pt-2">
                  <button
                    type="button"
                    aria-expanded={isExpanded}
                    onClick={() =>
                      setExpanded(isExpanded ? null : document.id)
                    }
                    className="text-xs font-semibold text-slate-600 hover:text-sky-800"
                  >
                    {isExpanded ? "Hide history" : "Version history"}
                  </button>
                  <button
                    type="button"
                    onClick={() => void remove(document)}
                    disabled={busyDocument === document.id}
                    className="text-xs font-semibold text-rose-700 hover:text-rose-900 disabled:opacity-50"
                  >
                    {busyDocument === document.id ? "Deleting…" : "Delete"}
                  </button>
                </div>
                {isExpanded && (
                  <ol className="mt-2 space-y-1 rounded-lg bg-slate-50 p-2">
                    {document.versions.map((version) => (
                      <li
                        key={version.id}
                        className="flex items-center justify-between text-xs text-slate-600"
                      >
                        <span>
                          Version {version.versionNumber}
                          {version.isActive ? " · Current" : ""}
                        </span>
                        <time dateTime={version.createdAt}>
                          {formatDate(version.createdAt)}
                        </time>
                      </li>
                    ))}
                  </ol>
                )}
              </li>
            );
          })
        )}
      </ul>
    </section>
  );
}
