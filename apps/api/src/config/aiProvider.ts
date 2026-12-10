export const OPENAI_COMPATIBLE_BASE_URL = "https://api.openai.com/v1";
export const AI_GATEWAY_DEFAULT_BASE_URL = "https://ai-gateway.vercel.sh/v1";

export interface AiProviderSettings {
  AI_GATEWAY_API_KEY?: string | undefined;
  AI_GATEWAY_BASE_URL: string;
  OPENAI_API_KEY?: string | undefined;
}

export interface AiProviderConfig {
  apiKey: string | undefined;
  baseURL: string;
}

export function resolveAiProviderConfig(
  settings: AiProviderSettings,
): AiProviderConfig {
  if (settings.AI_GATEWAY_API_KEY !== undefined) {
    return {
      apiKey: settings.AI_GATEWAY_API_KEY,
      baseURL: settings.AI_GATEWAY_BASE_URL,
    };
  }
  return {
    apiKey: settings.OPENAI_API_KEY,
    baseURL: OPENAI_COMPATIBLE_BASE_URL,
  };
}
