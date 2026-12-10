import { OPENAI_COMPATIBLE_BASE_URL } from "../config/aiProvider.js";

export interface OpenAiCompatibleClientOptions {
  apiKey: string | undefined;
  baseURL: string;
  authentication: "bearer" | "none";
  model: string;
  fetcher?: typeof fetch;
}

export function providerRequestHeaders(
  apiKey: string | undefined,
  authentication: "bearer" | "none",
): HeadersInit {
  if (authentication === "bearer" && apiKey === undefined) {
    throw new Error("A provider credential is required for this authentication mode.");
  }

  return {
    ...(authentication === "bearer" ? { authorization: `Bearer ${apiKey}` } : {}),
    "content-type": "application/json",
  };
}

export function openAiCompatibleEndpoint(
  baseURL: string,
  resource: "embeddings" | "chat/completions",
): string {
  return `${baseURL.replace(/\/+$/, "")}/${resource}`;
}

export function resolveClientBaseURL(baseURL: string): string {
  return baseURL || OPENAI_COMPATIBLE_BASE_URL;
}
