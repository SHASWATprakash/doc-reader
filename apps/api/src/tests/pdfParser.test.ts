import { describe, expect, it } from "vitest";
import { parsePdf } from "../services/pdfParser.js";
import { createTableHeavyPdf } from "./fixtures/tablePdf.js";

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
});
