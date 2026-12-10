"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  LoginRequestSchema,
  SignupRequestSchema,
} from "@virallens/shared";
import { api } from "../lib/api";

type AuthMode = "login" | "signup";

export function AuthForm({ mode }: { mode: AuthMode }) {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setError(null);
    const request = { email, password };
    const parsed = isSignup
      ? SignupRequestSchema.safeParse(request)
      : LoginRequestSchema.safeParse(request);
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? "Check your details and try again.");
      return;
    }

    setSubmitting(true);
    try {
      if (isSignup) await api.signup(parsed.data);
      else await api.login(parsed.data);
      router.replace("/");
      router.refresh();
    } catch (authError) {
      setError(
        authError instanceof Error ? authError.message : "Authentication failed.",
      );
    } finally {
      setSubmitting(false);
    }
  }

  const isSignup = mode === "signup";

  return (
    <main className="flex min-h-screen items-center justify-center bg-[#f5f8fc] px-4 py-12">
      <div className="grid w-full max-w-5xl overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-xl shadow-slate-200/60 md:grid-cols-[1fr_0.9fr]">
        <section className="hidden flex-col justify-between bg-slate-950 p-10 text-white md:flex lg:p-14">
          <Link href="/" className="flex items-center gap-3 text-lg font-bold">
            <span className="flex size-10 items-center justify-center rounded-xl bg-sky-400 text-slate-950">
              V
            </span>
            ViralLens
          </Link>
          <div className="max-w-md">
            <p className="text-sm font-bold uppercase tracking-[0.2em] text-sky-300">
              Your documents, understood
            </p>
            <h1 className="mt-5 text-4xl font-semibold leading-tight tracking-tight lg:text-5xl">
              Find the answer. See the source.
            </h1>
            <p className="mt-5 leading-7 text-slate-300">
              Ask questions across your files and trace every supported answer
              back to an exact passage.
            </p>
          </div>
          <p className="text-xs text-slate-400">
            Private by design · Your library is only visible to you
          </p>
        </section>

        <section className="px-6 py-10 sm:px-10 sm:py-12 lg:px-14">
          <Link
            href="/"
            className="flex items-center gap-3 text-lg font-bold text-slate-900 md:hidden"
          >
            <span className="flex size-9 items-center justify-center rounded-xl bg-sky-100 text-sky-900">
              V
            </span>
            ViralLens
          </Link>
          <div className="mt-8 md:mt-4">
            <p className="text-sm font-semibold text-sky-800">
              {isSignup ? "Create your private workspace" : "Welcome back"}
            </p>
            <h2 className="mt-2 text-3xl font-semibold tracking-tight text-slate-950">
              {isSignup ? "Create an account" : "Sign in"}
            </h2>
            <p className="mt-2 text-sm text-slate-600">
              {isSignup
                ? "Your documents stay scoped to your account."
                : "Continue to your document library and conversations."}
            </p>
          </div>

          <form onSubmit={(event) => void submit(event)} className="mt-8 space-y-5">
              <div>
                <label htmlFor="email" className="mb-1.5 block text-sm font-semibold text-slate-700">
                  Email address
                </label>
                <input
                  id="email"
                  name="email"
                  type="email"
                  autoComplete="email"
                  required
                  maxLength={320}
                  value={email}
                  onChange={(event) => setEmail(event.currentTarget.value)}
                  className="w-full rounded-xl border border-slate-300 px-4 py-3 text-sm text-slate-900 outline-none transition placeholder:text-slate-400 focus:border-sky-600 focus:ring-4 focus:ring-sky-100"
                  placeholder="you@example.com"
                />
              </div>
              <div>
                <label htmlFor="password" className="mb-1.5 block text-sm font-semibold text-slate-700">
                  Password
                </label>
                <input
                  id="password"
                  name="password"
                  type="password"
                  autoComplete={isSignup ? "new-password" : "current-password"}
                  required
                  maxLength={128}
                  value={password}
                  onChange={(event) => setPassword(event.currentTarget.value)}
                  className="w-full rounded-xl border border-slate-300 px-4 py-3 text-sm text-slate-900 outline-none transition placeholder:text-slate-400 focus:border-sky-600 focus:ring-4 focus:ring-sky-100"
                  placeholder={isSignup ? "At least 12 characters" : "Your password"}
                />
                {isSignup && (
                  <p className="mt-1.5 text-xs text-slate-500">
                    Use at least 12 characters (maximum 72 UTF-8 bytes).
                  </p>
                )}
              </div>

              {error !== null && (
                <p role="alert" className="rounded-xl bg-rose-50 px-4 py-3 text-sm text-rose-800">
                  {error}
                </p>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="w-full rounded-xl bg-slate-950 px-4 py-3 text-sm font-semibold text-white transition hover:bg-slate-800 disabled:cursor-wait disabled:opacity-60"
              >
                {submitting
                  ? isSignup
                    ? "Creating account…"
                    : "Signing in…"
                  : isSignup
                    ? "Create account"
                    : "Sign in"}
              </button>
              <p className="text-center text-sm text-slate-600">
                {isSignup ? "Already have an account?" : "New to ViralLens?"}{" "}
                <Link
                  href={isSignup ? "/login" : "/signup"}
                  className="font-semibold text-sky-800 underline-offset-4 hover:underline"
                >
                  {isSignup ? "Sign in" : "Create an account"}
                </Link>
              </p>
          </form>
        </section>
      </div>
    </main>
  );
}
