import { describe, expect, it } from "vitest";
import { chunkPages } from "../services/chunker.js";

describe("document chunker", () => {
  it("repeats Markdown table headers and keeps rows intact across chunks", () => {
    const rows = [
      "| Product | Region | Rate |",
      "| Plan A | North | 12.5% |",
      "| Plan B | South | 18.0% |",
      "| Plan C | West | 21.0% |",
    ];
    const chunks = chunkPages(
      [
        {
          pageNumber: 4,
          sectionTitle: "Rates",
          content: ["# Rates", rows[0], "| --- | --- | --- |", ...rows.slice(1)].join(
            "\n",
          ),
        },
      ],
      { maxChars: 80 },
    );
    const tableChunks = chunks.filter((chunk) =>
      chunk.content.includes("| Product | Region | Rate |"),
    );

    expect(tableChunks.length).toBeGreaterThan(1);
    expect(
      tableChunks.every(
        (chunk) =>
          chunk.content.includes("| Product | Region | Rate |") &&
          chunk.content.includes("| --- | --- | --- |"),
      ),
    ).toBe(true);
    expect(tableChunks.map((chunk) => chunk.pageNumber)).toEqual(
      tableChunks.map(() => 4),
    );
    expect(tableChunks.map((chunk) => chunk.sectionTitle)).toEqual(
      tableChunks.map(() => "Rates"),
    );
    for (const row of rows.slice(1)) {
      expect(tableChunks.some((chunk) => chunk.content.includes(row))).toBe(true);
    }
    expect(chunks.map((chunk) => chunk.chunkIndex)).toEqual(
      chunks.map((_chunk, index) => index),
    );
  });
});
