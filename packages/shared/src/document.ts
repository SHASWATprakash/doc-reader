import { z } from "zod";

export const DocumentVersionSchema = z
  .object({
    id: z.string().uuid(),
    versionNumber: z.number().int().positive(),
    isActive: z.boolean(),
    createdAt: z.string().datetime(),
  })
  .strict();

export const DocumentSchema = z
  .object({
    id: z.string().uuid(),
    title: z.string().min(1),
    filename: z.string().min(1),
    activeVersion: z.number().int().positive(),
    versions: z.array(DocumentVersionSchema),
    createdAt: z.string().datetime(),
  })
  .strict();

export const UploadDocumentRequestSchema = z
  .object({
    title: z.string().trim().min(1).max(255).optional(),
    documentId: z.string().uuid().optional(),
  })
  .strict();

export const DocumentListSchema = z.array(DocumentSchema);

export const ChunkMetadataSchema = z
  .object({
    pageNumber: z.number().int().positive().nullable(),
    sectionTitle: z.string().nullable(),
    chunkIndex: z.number().int().nonnegative(),
  })
  .strict();

export type ChunkMetadata = z.infer<typeof ChunkMetadataSchema>;
export type Document = z.infer<typeof DocumentSchema>;
export type UploadDocumentRequest = z.infer<typeof UploadDocumentRequestSchema>;
export type DocumentVersion = z.infer<typeof DocumentVersionSchema>;
