import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { HttpError } from "../errors.js";

export interface ParsedPage {
  pageNumber: number | null;
  sectionTitle: string | null;
  content: string;
}

interface PdfTextItem {
  str: string;
  transform: number[];
  width: number;
  height: number;
}

interface PositionedItem extends PdfTextItem {
  x: number;
  y: number;
}

interface Cell {
  text: string;
  x: number;
  right: number;
  height: number;
}

interface LayoutRow {
  cells: Cell[];
  y: number;
}

interface ActiveTable {
  headerCells: Cell[];
  headerMarkdown: string;
  columnCount: number;
}

export const PDF_NO_EXTRACTABLE_TEXT_MESSAGE =
  "Document contains no extractable text or is password-protected.";

const ROW_Y_TOLERANCE = 3;
const COLUMN_ALIGNMENT_TOLERANCE = 24;
const CELL_GAP_MINIMUM = 18;

function isPdfTextItem(value: unknown): value is PdfTextItem {
  if (
    typeof value !== "object" ||
    value === null ||
    !("str" in value) ||
    !("width" in value) ||
    !("height" in value) ||
    !("transform" in value)
  ) {
    return false;
  }
  if (
    typeof value.str !== "string" ||
    typeof value.width !== "number" ||
    typeof value.height !== "number" ||
    !Array.isArray(value.transform) ||
    value.transform.length < 6
  ) {
    return false;
  }
  return typeof value.transform[4] === "number" && typeof value.transform[5] === "number";
}

function positionItems(items: unknown[]): PositionedItem[] {
  const positioned: PositionedItem[] = [];
  for (const candidate of items) {
    if (!isPdfTextItem(candidate)) continue;
    const text = candidate.str.replace(/\s+/g, " ").trim();
    if (text.length === 0) continue;
    positioned.push({
      str: text,
      transform: candidate.transform,
      width: candidate.width,
      height: candidate.height,
      x: candidate.transform[4]!,
      y: candidate.transform[5]!,
    });
  }
  return positioned.sort((left, right) => right.y - left.y || left.x - right.x);
}

function groupItemsIntoRows(items: PositionedItem[]): LayoutRow[] {
  const rows: LayoutRow[] = [];
  for (const item of items) {
    const currentRow = rows.at(-1);
    if (currentRow !== undefined && Math.abs(currentRow.y - item.y) <= ROW_Y_TOLERANCE) {
      currentRow.cells.push({
        text: item.str,
        x: item.x,
        right: item.x + item.width,
        height: item.height,
      });
      continue;
    }
    rows.push({
      y: item.y,
      cells: [
        {
          text: item.str,
          x: item.x,
          right: item.x + item.width,
          height: item.height,
        },
      ],
    });
  }

  for (const row of rows) {
    row.cells.sort((left, right) => left.x - right.x);
    const mergedCells: Cell[] = [];
    for (const cell of row.cells) {
      const previous = mergedCells.at(-1);
      const gap = previous === undefined ? Number.POSITIVE_INFINITY : cell.x - previous.right;
      const splitThreshold =
        previous === undefined
          ? CELL_GAP_MINIMUM
          : Math.max(CELL_GAP_MINIMUM, Math.max(previous.height, cell.height) * 1.5);
      if (previous !== undefined && gap <= splitThreshold) {
        previous.text = `${previous.text} ${cell.text}`.trim();
        previous.right = Math.max(previous.right, cell.right);
        previous.height = Math.max(previous.height, cell.height);
      } else {
        mergedCells.push({ ...cell });
      }
    }
    row.cells = mergedCells;
  }
  return rows;
}

function rowText(row: LayoutRow): string {
  return row.cells.map((cell) => cell.text).join(" ").trim();
}

function isAlignedTable(rows: LayoutRow[]): boolean {
  const headers = rows[0]?.cells;
  if (headers === undefined || headers.length < 2) return false;
  return rows.every(
    (row) =>
      row.cells.length === headers.length &&
      row.cells.every(
        (cell, columnIndex) =>
          Math.abs(cell.x - headers[columnIndex]!.x) <= COLUMN_ALIGNMENT_TOLERANCE,
      ),
  );
}

function markdownCell(value: string): string {
  return value.replace(/\|/g, "\\|").replace(/\s+/g, " ").trim();
}

function renderTableRows(headerCells: Cell[], dataRows: LayoutRow[]): string[] {
  const columnCount = headerCells.length;
  const renderCells = (cells: Cell[]) =>
    `| ${Array.from({ length: columnCount }, (_unused, index) =>
      markdownCell(cells[index]?.text ?? ""),
    ).join(" | ")} |`;
  const header = renderCells(headerCells);
  const separator = `| ${Array.from({ length: columnCount }, () => "---").join(" | ")} |`;
  return [header, separator, ...dataRows.map((row) => renderCells(row.cells))];
}

function isRepeatedHeader(row: LayoutRow, table: ActiveTable): boolean {
  return (
    row.cells.length === table.headerCells.length &&
    row.cells.every(
      (cell, index) =>
        markdownCell(cell.text) === markdownCell(table.headerCells[index]!.text),
    )
  );
}

function isContinuationRow(row: LayoutRow, table: ActiveTable): boolean {
  return (
    row.cells.length === table.columnCount &&
    row.cells.every(
      (cell, index) =>
        Math.abs(cell.x - table.headerCells[index]!.x) <= COLUMN_ALIGNMENT_TOLERANCE,
    )
  );
}

function activeTableFromRows(rows: LayoutRow[]): ActiveTable {
  const headerCells = rows[0]!.cells.map((cell) => ({ ...cell }));
  return {
    headerCells,
    headerMarkdown: renderTableRows(headerCells, [])[0]!,
    columnCount: headerCells.length,
  };
}

function renderPageRows(
  rows: LayoutRow[],
  previousPageTable: ActiveTable | null,
): {
  content: string;
  sectionTitle: string | null;
  activeTable: ActiveTable | null;
} {
  const output: string[] = [];
  let sectionTitle: string | null = null;
  let activeTable: ActiveTable | null = null;
  let index = 0;
  while (index < rows.length) {
    const row = rows[index]!;
    if (row.cells.length >= 2) {
      let end = index + 1;
      while (end < rows.length && rows[end]!.cells.length >= 2) end += 1;
      const run = rows.slice(index, end);

      const beginsPageContent =
        index === 0 ||
        (index === 1 &&
          rows[0]!.cells.length === 1 &&
          Math.max(...rows[0]!.cells.map((cell) => cell.height)) >= 14);
      if (
        beginsPageContent &&
        previousPageTable !== null &&
        run.every((candidate) => isContinuationRow(candidate, previousPageTable))
      ) {
        if (isRepeatedHeader(run[0]!, previousPageTable)) {
          output.push(...renderTableRows(run[0]!.cells, run.slice(1)));
          activeTable = end === rows.length ? activeTableFromRows(run) : null;
        } else {
          output.push(
            previousPageTable.headerMarkdown,
            `| ${Array.from(
              { length: previousPageTable.columnCount },
              () => "---",
            ).join(" | ")} |`,
            ...run.map((candidate) =>
              `| ${candidate.cells
                .map((cell) => markdownCell(cell.text))
                .join(" | ")} |`,
            ),
          );
          activeTable = end === rows.length ? previousPageTable : null;
        }
        index = end;
        continue;
      }

      if (run.length >= 2 && isAlignedTable(run)) {
        output.push(...renderTableRows(run[0]!.cells, run.slice(1)));
        activeTable = end === rows.length ? activeTableFromRows(run) : null;
        index = end;
        continue;
      }
    }

    const text = rowText(row);
    activeTable = null;
    const height = Math.max(...row.cells.map((cell) => cell.height));
    if (
      sectionTitle === null &&
      row.cells.length === 1 &&
      height >= 14 &&
      text.length <= 120
    ) {
      sectionTitle = text;
    }
    output.push(text);
    index += 1;
  }
  return { content: output.join("\n").trim(), sectionTitle, activeTable };
}

export async function parsePdf(data: Buffer): Promise<ParsedPage[]> {
  if (data.byteLength === 0) {
    throw new HttpError(422, PDF_NO_EXTRACTABLE_TEXT_MESSAGE);
  }

  try {
    const loadingTask = getDocument({
      data: new Uint8Array(data),
      useSystemFonts: true,
    });
    try {
      const document = await loadingTask.promise;
      const pages: ParsedPage[] = [];
      let activeTable: ActiveTable | null = null;
      for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber += 1) {
        const page = await document.getPage(pageNumber);
        const textContent = await page.getTextContent({ includeMarkedContent: false });
        const rows = groupItemsIntoRows(positionItems(textContent.items));
        const rendered = renderPageRows(rows, activeTable);
        activeTable = rendered.activeTable;
        if (rendered.content.length > 0) {
          pages.push({
            pageNumber,
            sectionTitle: rendered.sectionTitle,
            content: rendered.content,
          });
        }
      }
      if (pages.length === 0) {
        throw new HttpError(422, PDF_NO_EXTRACTABLE_TEXT_MESSAGE);
      }
      return pages;
    } finally {
      await loadingTask.destroy();
    }
  } catch (error) {
    if (error instanceof HttpError) throw error;
    if (isPasswordException(error)) {
      throw new HttpError(422, PDF_NO_EXTRACTABLE_TEXT_MESSAGE);
    }
    throw new HttpError(422, "The PDF is corrupted or could not be parsed.");
  }
}

function isPasswordException(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  if ("name" in error && error.name === "PasswordException") return true;
  return "message" in error &&
    typeof error.message === "string" &&
    /password/i.test(error.message);
}
