import { OPENAI_COMPATIBLE_BASE_URL } from "../config/aiProvider.js";

export interface OpenAiCompatibleClientOptions {
  apiKey: string | undefined;
  baseURL: string;
  model: string;
  fetcher?: typeof fetch;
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
