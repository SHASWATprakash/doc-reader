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

const GroundedAnswerShapeSchema = z
  .object({
    answer: z.string().min(1),
    grounded: z.boolean(),
    citations: z.array(CitationSchema),
  })
  .strict();

export const GroundedAnswerJsonSchema = z.toJSONSchema(
  GroundedAnswerShapeSchema,
);

export const GroundedAnswerSchema =
  GroundedAnswerShapeSchema.superRefine(validateGroundedAnswer);

function validateGroundedAnswer(
  value: { answer: string; grounded: boolean; citations: Citation[] },
  context: z.RefinementCtx,
): void {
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
}

const ChatTurnAnswerShape = {
  answer: z.string().min(1),
  grounded: z.boolean(),
  citations: z.array(CitationSchema),
};

export const ChatTurnResponseSchema = z
  .object({
    sessionId: z.string().uuid(),
    ...ChatTurnAnswerShape,
  })
  .strict()
  .superRefine(validateGroundedAnswer);

export const ChatMessageSchema = z
  .object({
    id: z.string().uuid(),
    role: z.enum(["user", "assistant"]),
    content: z.string().min(1),
    grounded: z.boolean().nullable(),
    citations: z.array(CitationSchema),
    createdAt: z.string().datetime(),
  })
  .strict();

export const ChatSessionSummarySchema = z
  .object({
    id: z.string().uuid(),
    title: z.string().min(1).max(120),
    createdAt: z.string().datetime(),
    updatedAt: z.string().datetime(),
    messageCount: z.number().int().nonnegative(),
  })
  .strict();

export const ChatSessionListSchema = z.array(ChatSessionSummarySchema);

export const ChatSessionDetailSchema = z
  .object({
    id: z.string().uuid(),
    title: z.string().min(1).max(120),
    createdAt: z.string().datetime(),
    updatedAt: z.string().datetime(),
    messages: z.array(ChatMessageSchema),
  })
  .strict();

export const ChatRequestSchema = z
  .object({
    sessionId: z.string().uuid().optional(),
    question: z.string().trim().min(1).max(10_000),
  })
  .strict();

export type ChatRequest = z.infer<typeof ChatRequestSchema>;
export type Citation = z.infer<typeof CitationSchema>;
export type GroundedAnswer = z.infer<typeof GroundedAnswerSchema>;
export type ChatTurnResponse = z.infer<typeof ChatTurnResponseSchema>;
export type ChatMessage = z.infer<typeof ChatMessageSchema>;
export type ChatSessionSummary = z.infer<typeof ChatSessionSummarySchema>;
export type ChatSessionDetail = z.infer<typeof ChatSessionDetailSchema>;
