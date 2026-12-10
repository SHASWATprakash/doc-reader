import {
  AuthResponseSchema,
  ChatRequestSchema,
  ChatSessionDetailSchema,
  ChatSessionListSchema,
  ChatTurnResponseSchema,
  DocumentListSchema,
  DocumentSchema,
  LoginRequestSchema,
  SignupRequestSchema,
  type ChatRequest,
  type ChatSessionDetail,
  type ChatSessionSummary,
  type ChatTurnResponse,
  type Document,
  type LoginRequest,
  type SignupRequest,
} from "@virallens/shared";

const API_BASE_URL = (
  process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3002"
).replace(/\/+$/, "");

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

async function requestJson<T>(
  path: string,
  init: RequestInit,
  parse: (value: unknown) => T,
): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}${path}`, {
      ...init,
      credentials: "include",
    });
  } catch {
    throw new ApiError("Unable to reach ViralLens. Check your connection and try again.", 0);
  }

  if (!response.ok) {
    const body: unknown = await response.json().catch(() => undefined);
    const message =
      typeof body === "object" &&
      body !== null &&
      "error" in body &&
      typeof body.error === "string"
        ? body.error
        : `Request failed with status ${response.status}.`;
    throw new ApiError(message, response.status);
  }

  if (response.status === 204) {
    return parse(undefined);
  }

  const body: unknown = await response.json();
  return parse(body);
}

function jsonBody(value: unknown): RequestInit {
  return {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(value),
  };
}

export const api = {
  async me(): Promise<ReturnType<typeof AuthResponseSchema.parse>["user"]> {
    return requestJson("/auth/me", { method: "GET" }, (value) =>
      AuthResponseSchema.parse(value).user,
    );
  },

  async login(input: LoginRequest) {
    const valid = LoginRequestSchema.parse(input);
    return requestJson("/auth/login", jsonBody(valid), AuthResponseSchema.parse);
  },

  async signup(input: SignupRequest) {
    const valid = SignupRequestSchema.parse(input);
    return requestJson("/auth/signup", jsonBody(valid), AuthResponseSchema.parse);
  },

  async logout(): Promise<void> {
    await requestJson("/auth/logout", { method: "POST" }, () => undefined);
  },

  async listDocuments(): Promise<Document[]> {
    return requestJson("/documents", { method: "GET" }, DocumentListSchema.parse);
  },

  async uploadDocument(
    file: File,
    onProgress: (progress: number) => void,
  ): Promise<Document> {
    const form = new FormData();
    form.append("file", file);
    return new Promise<Document>((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open("POST", `${API_BASE_URL}/documents`);
      xhr.withCredentials = true;
      xhr.upload.onprogress = (event) => {
        if (event.lengthComputable) {
          onProgress(Math.round((event.loaded / event.total) * 100));
        }
      };
      xhr.onerror = () => {
        reject(
          new ApiError("Unable to reach ViralLens. Check your connection and try again.", 0),
        );
      };
      xhr.onload = () => {
        let body: unknown;
        try {
          body = JSON.parse(xhr.responseText) as unknown;
        } catch {
          body = undefined;
        }
        if (xhr.status < 200 || xhr.status >= 300) {
          const message =
            typeof body === "object" &&
            body !== null &&
            "error" in body &&
            typeof body.error === "string"
              ? body.error
              : `Upload failed with status ${xhr.status}.`;
          reject(new ApiError(message, xhr.status));
          return;
        }
        try {
          resolve(DocumentSchema.parse(body));
        } catch {
          reject(new ApiError("The server returned an invalid document response.", 502));
        }
      };
      xhr.send(form);
    });
  },

  async deleteDocument(documentId: string): Promise<void> {
    await requestJson(
      `/documents/${encodeURIComponent(documentId)}`,
      { method: "DELETE" },
      () => undefined,
    );
  },

  async listChatSessions(): Promise<ChatSessionSummary[]> {
    return requestJson("/chat/sessions", { method: "GET" }, ChatSessionListSchema.parse);
  },

  async getChatSession(sessionId: string): Promise<ChatSessionDetail> {
    return requestJson(
      `/chat/sessions/${encodeURIComponent(sessionId)}`,
      { method: "GET" },
      ChatSessionDetailSchema.parse,
    );
  },

  async ask(request: ChatRequest): Promise<ChatTurnResponse> {
    const validRequest = ChatRequestSchema.parse(request);
    return requestJson("/chat", jsonBody(validRequest), ChatTurnResponseSchema.parse);
  },
};

export type {
  ChatSessionDetail,
  ChatSessionSummary,
  ChatTurnResponse,
  Document,
  LoginRequest,
  SignupRequest,
};
