import { z } from "zod";

export const ABSTENTION_ANSWER =
  "I cannot find this information in your uploaded documents.";

export const CitationSchema = z
  .object({
    documentId: z.string().uuid(),
    documentTitle: z.string().min(1),
    version: z.number().int().positive(),
    pageNumber: z.number().int().positive().nullable(),
    quote: z.string().min(1),
  })
  .strict();

export const GroundedAnswerSchema = z
  .object({
    answer: z.string().min(1),
    grounded: z.boolean(),
    citations: z.array(CitationSchema),
  })
  .strict()
  .superRefine((value, context) => {
    if (!value.grounded && value.answer !== ABSTENTION_ANSWER) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["answer"],
        message: "Ungrounded answers must use the exact abstention response.",
      });
    }

    if (!value.grounded && value.citations.length > 0) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["citations"],
        message: "Ungrounded answers cannot include citations.",
      });
    }

    if (value.grounded && value.citations.length === 0) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["citations"],
        message: "Grounded answers must include at least one citation.",
      });
    }
  });

export const ChatRequestSchema = z
  .object({
    sessionId: z.string().uuid().optional(),
    question: z.string().trim().min(1).max(10_000),
  })
  .strict();

export type ChatRequest = z.infer<typeof ChatRequestSchema>;
export type Citation = z.infer<typeof CitationSchema>;
export type GroundedAnswer = z.infer<typeof GroundedAnswerSchema>;
