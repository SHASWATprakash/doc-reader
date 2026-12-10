export const OPENAI_COMPATIBLE_BASE_URL = "https://api.openai.com/v1";
export const AI_GATEWAY_DEFAULT_BASE_URL = "https://ai-gateway.vercel.sh/v1";
export const OLLAMA_DEFAULT_BASE_URL = "http://host.docker.internal:11434/v1";
export const DEFAULT_EMBEDDING_MODEL = "nomic-embed-text";
export const DEFAULT_CHAT_MODEL = "qwen3:1.7b";

export interface AiProviderSettings {
  AI_PROVIDER: "ollama" | "openai-compatible";
  OLLAMA_BASE_URL: string;
  AI_GATEWAY_API_KEY?: string | undefined;
  AI_GATEWAY_BASE_URL: string;
  OPENAI_API_KEY?: string | undefined;
}

export interface AiProviderConfig {
  apiKey: string | undefined;
  baseURL: string;
  authentication: "bearer" | "none";
}

export function resolveAiProviderConfig(
  settings: AiProviderSettings,
): AiProviderConfig {
  if (settings.AI_PROVIDER === "ollama") {
    return {
      apiKey: undefined,
      baseURL: settings.OLLAMA_BASE_URL,
      authentication: "none",
    };
  }

  if (settings.AI_GATEWAY_API_KEY !== undefined) {
    return {
      apiKey: settings.AI_GATEWAY_API_KEY,
      baseURL: settings.AI_GATEWAY_BASE_URL,
      authentication: "bearer",
    };
  }
  return {
    apiKey: settings.OPENAI_API_KEY,
    baseURL: OPENAI_COMPATIBLE_BASE_URL,
    authentication: "bearer",
  };
}
