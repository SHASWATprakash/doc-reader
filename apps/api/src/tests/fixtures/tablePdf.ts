interface PdfTablePage {
  heading: string;
  rows: string[][];
}

const columnPositions = [50, 250, 350];

function escapePdfText(value: string): string {
  return value.replaceAll("\\", "\\\\").replaceAll("(", "\\(").replaceAll(")", "\\)");
}

function drawTextLine(y: number, cells: string[], fontSize: number): string {
  const cellsAtPositions = cells
    .map(
      (cell, index) =>
        `1 0 0 1 ${columnPositions[index] ?? 50} ${y} Tm (${escapePdfText(cell)}) Tj`,
    )
    .join("\n");
  return `/F1 ${fontSize} Tf\n${cellsAtPositions}`;
}

function pageContent(page: PdfTablePage): string {
  const lines = [
    drawTextLine(770, [page.heading], 16),
    drawTextLine(745, ["Region", "Q1", "Q2"], 12),
    ...page.rows.map((row, index) => drawTextLine(725 - index * 20, row, 12)),
  ];
  return `BT\n${lines.join("\n")}\nET\n`;
}

function streamObject(content: string): string {
  const length = Buffer.byteLength(content, "ascii");
  return `<< /Length ${length} >>\nstream\n${content}endstream`;
}

export function createTableHeavyPdf(): Buffer {
  const pages: PdfTablePage[] = [
    {
      heading: "Quarterly Revenue",
      rows: [
        ["North", "10", "20"],
        ["South", "15", "25"],
        ["West", "18", "28"],
        ["Central", "21", "31"],
      ],
    },
    {
      heading: "Quarterly Revenue Continued",
      rows: [
        ["East", "30", "40"],
        ["Coastal", "35", "45"],
        ["Metro", "38", "48"],
        ["Rural", "41", "51"],
      ],
    },
  ];

  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R 5 0 R] /Count 2 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 7 0 R >> >> /Contents 4 0 R >>",
    streamObject(pageContent(pages[0]!)),
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 7 0 R >> >> /Contents 6 0 R >>",
    streamObject(pageContent(pages[1]!)),
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];

  let document = "%PDF-1.7\n";
  const offsets = [0];
  for (const [index, object] of objects.entries()) {
    offsets.push(Buffer.byteLength(document, "ascii"));
    document += `${index + 1} 0 obj\n${object}\nendobj\n`;
  }

  const crossReferenceOffset = Buffer.byteLength(document, "ascii");
  document += `xref\n0 ${offsets.length}\n0000000000 65535 f \n`;
  for (const offset of offsets.slice(1)) {
    document += `${offset.toString().padStart(10, "0")} 00000 n \n`;
  }
  document +=
    `trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\n` +
    `startxref\n${crossReferenceOffset}\n%%EOF\n`;
  return Buffer.from(document, "ascii");
}
