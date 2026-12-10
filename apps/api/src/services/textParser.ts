import { HttpError } from "../errors.js";
import type { ParsedPage } from "./pdfParser.js";

const MARKDOWN_HEADING_PATTERN = /^#{1,6}\s+(.+?)\s*#*\s*$/;

export function parseText(data: Buffer): ParsedPage[] {
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(data);
  } catch {
    throw new HttpError(400, "Text uploads must contain valid UTF-8.");
  }
  if (text.includes("\u0000")) {
    throw new HttpError(400, "Text uploads cannot contain null bytes.");
  }

  const pages: ParsedPage[] = [];
  let sectionTitle: string | null = null;
  let currentLines: string[] = [];
  const flush = () => {
    const content = currentLines.join("\n").trim();
    if (content.length > 0) {
      pages.push({ pageNumber: null, sectionTitle, content });
    }
    currentLines = [];
  };

  for (const line of text.replace(/\r\n?/g, "\n").split("\n")) {
    const heading = line.match(MARKDOWN_HEADING_PATTERN);
    if (heading?.[1] !== undefined && currentLines.length > 0) {
      flush();
    }
    if (heading?.[1] !== undefined) {
      sectionTitle = heading[1].trim();
    }
    currentLines.push(line);
  }
  flush();

  if (pages.length === 0) {
    throw new HttpError(422, "No readable text was found in the upload.");
  }
  return pages;
}
