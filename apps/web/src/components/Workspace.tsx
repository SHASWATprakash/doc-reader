"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { AuthUser } from "@virallens/shared";
import { ChatWindow } from "./ChatWindow";
import { DocumentList } from "./DocumentList";
import { ApiError, api, type Document } from "../lib/api";

export function Workspace({ user }: { user: AuthUser }) {
  const router = useRouter();
  const [documents, setDocuments] = useState<Document[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [refreshToken, setRefreshToken] = useState(0);

  useEffect(() => {
    let active = true;
    api
      .listDocuments()
      .then((result) => {
        if (active) setDocuments(result);
      })
      .catch((loadError: unknown) => {
        if (!active) return;
        if (loadError instanceof ApiError && loadError.status === 401) {
          router.replace("/login");
          return;
        }
        setError(
          loadError instanceof Error
            ? loadError.message
            : "Your documents could not be loaded.",
        );
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [router]);

  async function logout(): Promise<void> {
    setError(null);
    try {
      await api.logout();
      router.replace("/login");
      router.refresh();
    } catch (logoutError) {
      setError(
        logoutError instanceof Error
          ? logoutError.message
          : "You could not be signed out.",
      );
    }
  }

  return (
    <main className="min-h-screen bg-[#f5f8fc] text-slate-900">
      <header className="sticky top-0 z-10 border-b border-slate-200 bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-[1600px] items-center justify-between gap-4 px-4 py-3 sm:px-6 lg:px-8">
          <Link href="/" className="flex shrink-0 items-center gap-3">
            <span className="flex size-10 items-center justify-center rounded-xl bg-slate-950 text-sm font-black text-sky-300">
              V
            </span>
            <span>
              <span className="block text-base font-bold tracking-tight">
                ViralLens
              </span>
              <span className="hidden text-[11px] text-slate-500 sm:block">
                Evidence-grounded document chat
              </span>
            </span>
          </Link>
          <div className="flex min-w-0 items-center gap-3">
            <div className="hidden min-w-0 text-right sm:block">
              <p className="truncate text-sm font-semibold text-slate-800">
                {user.email}
              </p>
              <p className="text-[11px] text-slate-500">Private workspace</p>
            </div>
            <button
              type="button"
              onClick={() => void logout()}
              className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold text-slate-700 transition hover:bg-slate-50"
            >
              Log out
            </button>
          </div>
        </div>
      </header>

      <div className="mx-auto max-w-[1600px] px-4 py-5 sm:px-6 lg:px-8 lg:py-7">
        {error !== null && (
          <p role="alert" className="mb-4 rounded-xl bg-rose-50 px-4 py-3 text-sm text-rose-800">
            {error}
          </p>
        )}
        {loading && (
          <p role="status" className="mb-4 text-sm text-slate-500">
            Loading your documents…
          </p>
        )}
        <div className="grid gap-5 lg:grid-cols-[320px_minmax(0,1fr)] xl:grid-cols-[350px_minmax(0,1fr)]">
          <aside className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm lg:sticky lg:top-24 lg:flex lg:max-h-[calc(100vh-7rem)] lg:flex-col lg:p-5">
            <div className="mb-5">
              <p className="text-xs font-bold uppercase tracking-[0.16em] text-sky-800">
                Workspace
              </p>
              <h1 className="mt-2 text-xl font-semibold tracking-tight">
                Your documents
              </h1>
              <p className="mt-1 text-sm leading-5 text-slate-500">
                Upload files, review versions, and ask questions with sources.
              </p>
            </div>
            <DocumentList
              documents={documents}
              onChange={(nextDocuments) => {
                setDocuments(nextDocuments);
                setRefreshToken((value) => value + 1);
              }}
            />
          </aside>

          <ChatWindow refreshToken={refreshToken} />
        </div>
        <footer className="py-5 text-center text-xs text-slate-400">
          Your documents are private and searchable only within your account.
        </footer>
      </div>
    </main>
  );
}
