import type { ChunkMetadata } from "@virallens/shared";
import type { ParsedPage } from "./pdfParser.js";

export interface DocumentChunk extends ChunkMetadata {
  content: string;
}

export interface ChunkingOptions {
  maxChars?: number;
}

const DEFAULT_MAX_CHARS = 2_800;
const TABLE_ROW_PATTERN = /^\s*\|.*\|\s*$/;
const TABLE_SEPARATOR_PATTERN = /^\s*\|(?:\s*:?-{3,}:?\s*\|)+\s*$/;
const MARKDOWN_HEADING_PATTERN = /^#{1,6}\s+(.+?)\s*#*\s*$/;

function isTableRow(line: string): boolean {
  return TABLE_ROW_PATTERN.test(line);
}

function splitLongText(text: string, maxChars: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const pieces: string[] = [];
  let current = "";
  for (const word of words) {
    const candidate = current.length === 0 ? word : `${current} ${word}`;
    if (candidate.length > maxChars && current.length > 0) {
      pieces.push(current);
      current = word;
    } else {
      current = candidate;
    }
  }
  if (current.length > 0) pieces.push(current);
  return pieces;
}

export function chunkPages(
  pages: ParsedPage[],
  options: ChunkingOptions = {},
): DocumentChunk[] {
  const maxChars = options.maxChars ?? DEFAULT_MAX_CHARS;
  if (!Number.isInteger(maxChars) || maxChars < 1) {
    throw new RangeError("maxChars must be a positive integer.");
  }

  const chunks: DocumentChunk[] = [];
  const emit = (
    content: string[],
    pageNumber: number | null,
    sectionTitle: string | null,
  ) => {
    const text = content.join("\n").trim();
    if (text.length === 0) return;
    chunks.push({
      content: text,
      pageNumber,
      sectionTitle,
      chunkIndex: chunks.length,
    });
  };

  for (const page of pages) {
    const lines = page.content.split(/\r?\n/);
    let sectionTitle = page.sectionTitle;
    let textBuffer: string[] = [];
    let textLength = 0;
    const flushText = () => {
      emit(textBuffer, page.pageNumber, sectionTitle);
      textBuffer = [];
      textLength = 0;
    };

    for (let index = 0; index < lines.length; ) {
      const line = lines[index]!.trimEnd();
      const isTable =
        isTableRow(line) &&
        index + 1 < lines.length &&
        TABLE_SEPARATOR_PATTERN.test(lines[index + 1]!);

      if (isTable) {
        flushText();
        const header = line;
        const separator = lines[index + 1]!.trimEnd();
        const rows: string[] = [];
        index += 2;
        while (index < lines.length && isTableRow(lines[index]!)) {
          rows.push(lines[index]!.trimEnd());
          index += 1;
        }

        let tableChunk = [header, separator];
        let tableLength = header.length + separator.length + 1;
        for (const row of rows) {
          const nextLength = tableLength + row.length + 1;
          if (tableChunk.length > 2 && nextLength > maxChars) {
            emit(tableChunk, page.pageNumber, sectionTitle);
            tableChunk = [header, separator];
            tableLength = header.length + separator.length + 1;
          }
          tableChunk.push(row);
          tableLength += row.length + 1;
        }
        emit(tableChunk, page.pageNumber, sectionTitle);
        continue;
      }

      const heading = line.match(MARKDOWN_HEADING_PATTERN);
      if (heading?.[1] !== undefined) {
        sectionTitle = heading[1].trim();
      }
      if (line.length === 0) {
        if (textBuffer.length > 0 && textBuffer.at(-1) !== "") {
          textBuffer.push("");
          textLength += 1;
        }
        index += 1;
        continue;
      }

      for (const piece of splitLongText(line, maxChars)) {
        const nextLength = textLength + piece.length + (textBuffer.length > 0 ? 1 : 0);
        if (nextLength > maxChars && textBuffer.length > 0) {
          flushText();
        }
        textBuffer.push(piece);
        textLength += piece.length + (textBuffer.length > 1 ? 1 : 0);
      }
      index += 1;
    }
    flushText();
  }

  return chunks;
}
