import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  ABSTENTION_ANSWER,
  GroundedAnswerSchema,
} from "@virallens/shared";

describe("grounded answer contract", () => {
  it("accepts a grounded answer with a source citation", () => {
    expect(
      GroundedAnswerSchema.parse({
        answer: "The service starts at 9 AM.",
        grounded: true,
        citations: [
          {
            documentId: randomUUID(),
            documentTitle: "Operating hours",
            version: 2,
            pageNumber: 3,
            quote: "The service starts at 9 AM.",
          },
        ],
      }).grounded,
    ).toBe(true);
  });

  it("requires the exact abstention and an empty citation list when ungrounded", () => {
    expect(
      GroundedAnswerSchema.safeParse({
        answer: ABSTENTION_ANSWER,
        grounded: false,
        citations: [],
      }).success,
    ).toBe(true);
    expect(
      GroundedAnswerSchema.safeParse({
        answer: "I do not know.",
        grounded: false,
        citations: [],
      }).success,
    ).toBe(false);
    expect(
      GroundedAnswerSchema.safeParse({
        answer: ABSTENTION_ANSWER,
        grounded: false,
        citations: [
          {
            documentId: randomUUID(),
            documentTitle: "Operating hours",
            version: 1,
            pageNumber: null,
            quote: "The service starts at 9 AM.",
          },
        ],
      }).success,
    ).toBe(false);
  });

  it("requires at least one citation for grounded answers", () => {
    expect(
      GroundedAnswerSchema.safeParse({
        answer: "The service starts at 9 AM.",
        grounded: true,
        citations: [],
      }).success,
    ).toBe(false);
  });
});
