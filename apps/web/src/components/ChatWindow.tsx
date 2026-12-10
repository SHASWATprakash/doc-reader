"use client";

import { FormEvent, useEffect, useRef, useState } from "react";
import {
  ABSTENTION_ANSWER,
  ChatMessageSchema,
  type ChatMessage,
} from "@virallens/shared";
import { api, type ChatSessionSummary } from "../lib/api";
import { CitationCard } from "./CitationCard";

interface ChatWindowProps {
  refreshToken: number;
}

function formatTime(value: string): string {
  return new Intl.DateTimeFormat(undefined, {
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(value));
}

export function ChatWindow({ refreshToken }: ChatWindowProps) {
  const [sessions, setSessions] = useState<ChatSessionSummary[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [question, setQuestion] = useState("");
  const [pendingQuestion, setPendingQuestion] = useState<string | null>(null);
  const [loadingSession, setLoadingSession] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let active = true;
    api
      .listChatSessions()
      .then((result) => {
        if (active) setSessions(result);
      })
      .catch((loadError: unknown) => {
        if (active) {
          setError(
            loadError instanceof Error
              ? loadError.message
              : "Chat sessions could not be loaded.",
          );
        }
      });
    return () => {
      active = false;
    };
  }, [refreshToken]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages, pendingQuestion]);

  async function selectSession(sessionId: string): Promise<void> {
    setActiveSessionId(sessionId);
    setLoadingSession(true);
    setError(null);
    try {
      const session = await api.getChatSession(sessionId);
      setMessages(session.messages);
    } catch (loadError) {
      setError(
        loadError instanceof Error
          ? loadError.message
          : "This conversation could not be loaded.",
      );
    } finally {
      setLoadingSession(false);
    }
  }

  function startNewChat(): void {
    setActiveSessionId(null);
    setMessages([]);
    setPendingQuestion(null);
    setQuestion("");
    setError(null);
  }

  async function sendQuestion(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const text = question.trim();
    if (text.length === 0 || sending) return;

    setSending(true);
    setPendingQuestion(text);
    setQuestion("");
    setError(null);
    try {
      const turn = await api.ask({
        question: text,
        ...(activeSessionId === null ? {} : { sessionId: activeSessionId }),
      });
      setActiveSessionId(turn.sessionId);
      const session = await api.getChatSession(turn.sessionId);
      setMessages(session.messages);
      setPendingQuestion(null);
      setSessions(await api.listChatSessions());
    } catch (sendError) {
      setQuestion(text);
      setPendingQuestion(null);
      setError(
        sendError instanceof Error ? sendError.message : "Your message could not be sent.",
      );
    } finally {
      setSending(false);
    }
  }

  return (
    <section className="flex min-h-[70vh] flex-1 flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm lg:min-h-0">
      <header className="flex flex-col gap-3 border-b border-slate-200 px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6">
        <div>
          <p className="text-xs font-bold uppercase tracking-[0.16em] text-sky-700">
            Document chat
          </p>
          <h2 className="mt-1 text-lg font-semibold text-slate-900">
            Ask your library
          </h2>
        </div>
        <div className="flex gap-2">
          <label className="sr-only" htmlFor="chat-session-select">
            Conversation history
          </label>
          <select
            id="chat-session-select"
            value={activeSessionId ?? ""}
            onChange={(event) => {
              const value = event.currentTarget.value;
              if (value) void selectSession(value);
              else startNewChat();
            }}
            className="min-w-0 flex-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-700 sm:max-w-56"
          >
            <option value="">New conversation</option>
            {sessions.map((session) => (
              <option key={session.id} value={session.id}>
                {session.title}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={startNewChat}
            className="shrink-0 rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold text-slate-700 transition hover:border-slate-500 hover:bg-slate-50"
          >
            New chat
          </button>
        </div>
      </header>

      <div
        className="flex-1 space-y-5 overflow-y-auto bg-slate-50/60 px-4 py-5 sm:px-6"
        aria-live="polite"
      >
        {loadingSession ? (
          <p className="py-12 text-center text-sm text-slate-500" role="status">
            Loading conversation…
          </p>
        ) : messages.length === 0 && pendingQuestion === null ? (
          <div className="mx-auto flex max-w-lg flex-col items-center py-16 text-center">
            <span className="flex size-12 items-center justify-center rounded-2xl bg-sky-100 text-xl text-sky-800">
              ✦
            </span>
            <h3 className="mt-5 text-lg font-semibold text-slate-900">
              Answers grounded in your files
            </h3>
            <p className="mt-2 text-sm leading-6 text-slate-600">
              Ask a question about your uploaded documents. Every supported
              answer includes a source you can open and verify.
            </p>
          </div>
        ) : (
          messages.map((message) => (
            <ChatMessageView key={message.id} message={message} />
          ))
        )}

        {pendingQuestion !== null && (
          <div className="ml-auto max-w-[88%] rounded-2xl rounded-br-md bg-slate-900 px-4 py-3 text-sm leading-6 text-white sm:max-w-[75%]">
            {pendingQuestion}
          </div>
        )}
        {sending && (
          <p className="text-xs text-slate-500" role="status">
            Searching active document versions…
          </p>
        )}
        {error !== null && (
          <p role="alert" className="rounded-xl bg-rose-50 px-4 py-3 text-sm text-rose-800">
            {error}
          </p>
        )}
        <div ref={bottomRef} />
      </div>

      <form onSubmit={(event) => void sendQuestion(event)} className="border-t border-slate-200 bg-white p-3 sm:p-4">
        <label className="sr-only" htmlFor="chat-question">
          Ask a question about your documents
        </label>
        <div className="flex items-end gap-2 rounded-xl border border-slate-300 bg-white p-2 shadow-sm focus-within:border-sky-500 focus-within:ring-2 focus-within:ring-sky-100">
          <textarea
            id="chat-question"
            rows={1}
            maxLength={10_000}
            value={question}
            onChange={(event) => setQuestion(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                event.currentTarget.form?.requestSubmit();
              }
            }}
            placeholder="Ask a question about your documents…"
            className="max-h-36 min-h-10 flex-1 resize-y bg-transparent px-2 py-2 text-sm text-slate-800 outline-none placeholder:text-slate-400"
          />
          <button
            type="submit"
            disabled={sending || question.trim().length === 0}
            className="rounded-lg bg-sky-700 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-sky-800 disabled:cursor-not-allowed disabled:opacity-45"
          >
            {sending ? "Asking…" : "Ask"}
          </button>
        </div>
        <p className="mt-2 px-1 text-[11px] text-slate-400">
          Answers are based only on your active uploaded documents.
        </p>
      </form>
    </section>
  );
}

function ChatMessageView({ message }: { message: ChatMessage }) {
  if (message.role === "user") {
    return (
      <div className="ml-auto max-w-[88%] rounded-2xl rounded-br-md bg-slate-900 px-4 py-3 text-sm leading-6 text-white sm:max-w-[75%]">
        <p className="whitespace-pre-wrap">{message.content}</p>
        <time dateTime={message.createdAt} className="mt-2 block text-right text-[10px] text-slate-300">
          {formatTime(message.createdAt)}
        </time>
      </div>
    );
  }

  const abstained = !message.grounded || message.content === ABSTENTION_ANSWER;
  const validated = ChatMessageSchema.parse(message);
  return (
    <article
      className={`max-w-[94%] rounded-2xl rounded-bl-md border px-4 py-4 shadow-sm sm:max-w-[85%] ${
        abstained
          ? "border-amber-200 bg-amber-50"
          : "border-slate-200 bg-white"
      }`}
    >
      <div className="flex items-center gap-2">
        <span
          className={`size-2 rounded-full ${
            abstained ? "bg-amber-500" : "bg-emerald-500"
          }`}
        />
        <span
          className={`text-[11px] font-bold uppercase tracking-wide ${
            abstained ? "text-amber-800" : "text-emerald-800"
          }`}
        >
          {abstained ? "Not found in your documents" : "Grounded answer"}
        </span>
      </div>
      <p className="mt-2 whitespace-pre-wrap text-sm leading-6 text-slate-800">
        {validated.content}
      </p>
      {validated.citations.length > 0 && (
        <div className="mt-4 space-y-2">
          <p className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
            Sources
          </p>
          {validated.citations.map((citation, index) => (
            <CitationCard
              key={`${citation.documentId}-${citation.version}-${citation.pageNumber}-${index}`}
              citation={citation}
            />
          ))}
        </div>
      )}
      <time dateTime={validated.createdAt} className="mt-3 block text-[10px] text-slate-400">
        {formatTime(validated.createdAt)}
      </time>
    </article>
  );
}
