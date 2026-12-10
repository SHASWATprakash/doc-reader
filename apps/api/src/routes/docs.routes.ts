import path from "node:path";
import multer from "multer";
import { Router, type Request, type Response } from "express";
import type { Pool } from "pg";
import { z } from "zod";
import { UploadDocumentRequestSchema } from "@virallens/shared";
import { createAuthMiddleware } from "../middleware/auth.js";
import { HttpError } from "../errors.js";
import type { DocumentIngestionService } from "../services/documentIngestion.js";
import type { SupportedExtension } from "../services/localFileStore.js";
import { PDF_NO_EXTRACTABLE_TEXT_MESSAGE } from "../services/pdfParser.js";

const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;
const MIME_TYPES: Record<SupportedExtension, string[]> = {
  pdf: ["application/pdf"],
  txt: ["text/plain"],
  md: ["text/markdown", "text/x-markdown", "text/plain", "application/octet-stream"],
};

function resolveFileType(
  originalName: string,
  mimeType: string,
): { extension: SupportedExtension; mimeType: string } {
  const extension = path.extname(path.basename(originalName.replace(/\\/g, "/"))).toLowerCase();
  const supportedExtension: SupportedExtension | undefined =
    extension === ".pdf"
      ? "pdf"
      : extension === ".txt"
        ? "txt"
        : extension === ".md" || extension === ".markdown"
          ? "md"
          : undefined;
  if (
    supportedExtension === undefined ||
    !MIME_TYPES[supportedExtension].includes(mimeType.toLowerCase())
  ) {
    throw new HttpError(400, "Only PDF, TXT, and Markdown files are accepted.");
  }
  return { extension: supportedExtension, mimeType: mimeType.toLowerCase() };
}

function safeOriginalFilename(originalName: string): string {
  const filename = path
    .basename(originalName.replace(/\\/g, "/"))
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .trim();
  if (filename.length === 0 || filename.length > 255) {
    throw new HttpError(400, "The uploaded filename is invalid.");
  }
  return filename;
}

function validateFileSignature(
  extension: SupportedExtension,
  data: Buffer,
): void {
  if (extension === "pdf" && data.subarray(0, 1024).indexOf("%PDF-") === -1) {
    throw new HttpError(400, "The uploaded file does not contain a valid PDF signature.");
  }
  if (extension !== "pdf" && data.includes(0)) {
    throw new HttpError(400, "Text uploads cannot contain null bytes.");
  }
}

function createUploadMiddleware() {
  return multer({
    storage: multer.memoryStorage(),
    limits: {
      fileSize: MAX_UPLOAD_BYTES,
      files: 1,
      fields: 2,
      fieldSize: 1_024,
      fieldNameSize: 64,
    },
    fileFilter: (_request, file, callback) => {
      try {
        resolveFileType(file.originalname, file.mimetype);
        callback(null, true);
      } catch (error) {
        callback(error instanceof Error ? error : new Error("Unsupported upload."));
      }
    },
  });
}

interface DocumentRouterOptions {
  pool: Pool;
  jwtSecret: string;
  documentService: DocumentIngestionService;
}

export function createDocumentsRouter(options: DocumentRouterOptions): Router {
  const router = Router();
  const authenticate = createAuthMiddleware(options.pool, options.jwtSecret);
  const upload = createUploadMiddleware();

  router.post(
    "/",
    authenticate,
    upload.single("file"),
    async (request: Request, response: Response) => {
      const userId = request.user?.id;
      if (userId === undefined) {
        return response.status(401).json({ error: "Authentication required." });
      }
      const file = request.file;
      if (file === undefined) {
        return response.status(400).json({ error: "A file field is required." });
      }

      const originalFilename = safeOriginalFilename(file.originalname);
      const { extension, mimeType } = resolveFileType(originalFilename, file.mimetype);
      if (file.buffer.byteLength === 0) {
        throw new HttpError(
          422,
          extension === "pdf"
            ? PDF_NO_EXTRACTABLE_TEXT_MESSAGE
            : "The uploaded file is empty.",
        );
      }

      const parsedRequest = UploadDocumentRequestSchema.safeParse(request.body);
      if (!parsedRequest.success) {
        return response.status(400).json({
          error: "Invalid request.",
          issues: parsedRequest.error.issues.map((issue) => ({
            path: issue.path.map(String),
            message: issue.message,
          })),
        });
      }

      validateFileSignature(extension, file.buffer);
      const document = await options.documentService.upload({
        userId,
        file: {
          data: file.buffer,
          originalFilename,
          extension,
          mimeType,
        },
        request: parsedRequest.data,
      });
      return response.status(201).json(document);
    },
  );

  router.get("/", authenticate, async (request: Request, response: Response) => {
    const userId = request.user?.id;
    if (userId === undefined) {
      return response.status(401).json({ error: "Authentication required." });
    }
    const documents = await options.documentService.list(userId);
    return response.status(200).json(documents);
  });

  router.delete("/:id", authenticate, async (request: Request, response: Response) => {
    const userId = request.user?.id;
    if (userId === undefined) {
      return response.status(401).json({ error: "Authentication required." });
    }
    const parsedId = z.string().uuid().safeParse(request.params.id);
    if (!parsedId.success) {
      return response.status(400).json({ error: "Invalid document ID." });
    }
    await options.documentService.delete(userId, parsedId.data);
    return response.status(204).end();
  });

  return router;
}
