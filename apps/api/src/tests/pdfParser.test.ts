import { describe, expect, it } from "vitest";
import { parsePdf } from "../services/pdfParser.js";
import {
  createCrossPageTablePdf,
  createTableHeavyPdf,
  createTextlessPdf,
} from "./fixtures/tablePdf.js";

describe("table-aware PDF parser", () => {
  it("preserves table columns, repeated page headers, page numbers, and headings", async () => {
    const pages = await parsePdf(createTableHeavyPdf());

    expect(pages).toHaveLength(2);
    expect(pages[0]).toMatchObject({
      pageNumber: 1,
      sectionTitle: "Quarterly Revenue",
    });
    expect(pages[1]).toMatchObject({
      pageNumber: 2,
      sectionTitle: "Quarterly Revenue Continued",
    });
    for (const page of pages) {
      expect(page.content).toContain("| Region | Q1 | Q2 |");
      expect(page.content).toContain("| --- | --- | --- |");
    }
    expect(pages[0]?.content).toContain("| North | 10 | 20 |");
    expect(pages[1]?.content).toContain("| East | 30 | 40 |");
  });

  it("carries a table header onto the next page when that page omits it", async () => {
    const pages = await parsePdf(createCrossPageTablePdf());

    expect(pages).toHaveLength(2);
    expect(pages[1]?.content).toContain("| Region | Q1 | Q2 |");
    expect(pages[1]?.content).toContain("| --- | --- | --- |");
    expect(pages[1]?.content).toContain("| East | 30 | 40 |");
  });

  it("returns a clear 422 error for a PDF with no extractable text", async () => {
    await expect(parsePdf(createTextlessPdf())).rejects.toMatchObject({
      statusCode: 422,
      publicMessage:
        "Document contains no extractable text or is password-protected.",
    });
  });

  it("returns 422 for a corrupted PDF instead of leaking parser errors", async () => {
    await expect(parsePdf(Buffer.from("%PDF-1.7\ncorrupted"))).rejects.toMatchObject({
      statusCode: 422,
      publicMessage: "The PDF is corrupted or could not be parsed.",
    });
  });
});
