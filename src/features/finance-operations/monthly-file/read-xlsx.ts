import { strFromU8, unzipSync } from "fflate";

export type WorkbookCell = number | string | null;
export type WorkbookSheet = { name: string; rows: WorkbookCell[][] };

export const maxWorkbookFileBytes = 5 * 1024 * 1024;
const maxWorkbookPartBytes = 20 * 1024 * 1024;
const maxSheetRows = 5000;

const entities: Record<string, string> = { amp: "&", apos: "'", gt: ">", lt: "<", quot: '"' };

function decodeXml(value: string) {
  return value.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, code: string) => {
    if (code.startsWith("#x") || code.startsWith("#X")) return String.fromCodePoint(Number.parseInt(code.slice(2), 16));
    if (code.startsWith("#")) return String.fromCodePoint(Number(code.slice(1)));
    return entities[code] ?? match;
  });
}

function attribute(tag: string, name: string) {
  return new RegExp(`(?:^|\\s)${name}="([^"]*)"`).exec(tag)?.[1];
}

// Rich text and phonetic runs both use <t>; only the phonetic ones are noise.
function textRuns(xml: string) {
  return [...xml.replace(/<rPh\b[\s\S]*?<\/rPh>/g, "").matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)]
    .map((match) => decodeXml(match[1])).join("");
}

function columnIndex(reference: string) {
  let index = 0;
  for (const letter of /^[A-Z]+/.exec(reference)?.[0] ?? "A") index = index * 26 + letter.charCodeAt(0) - 64;
  return index - 1;
}

function readSheet(xml: string, sharedStrings: string[]) {
  const rows: WorkbookCell[][] = [];
  for (const rowMatch of xml.matchAll(/<row\b([^>]*)>([\s\S]*?)<\/row>/g)) {
    const rowIndex = Number(attribute(rowMatch[1], "r") ?? rows.length + 1) - 1;
    if (!Number.isInteger(rowIndex) || rowIndex < 0) continue;
    if (rowIndex >= maxSheetRows) {
      // A filled row past the limit must stop the import. Reading only the rows before it would look complete.
      if (/<(v|t)\b/.test(rowMatch[2])) throw new Error("workbook_too_large");
      continue;
    }
    const row: WorkbookCell[] = [];
    for (const cellMatch of rowMatch[2].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const reference = attribute(cellMatch[1], "r");
      const column = reference ? columnIndex(reference) : row.length;
      const type = attribute(cellMatch[1], "t");
      const body = cellMatch[2] ?? "";
      const raw = /<v\b[^>]*>([\s\S]*?)<\/v>/.exec(body)?.[1];
      let value: WorkbookCell = null;
      if (type === "inlineStr") value = textRuns(body);
      else if (raw === undefined) value = null;
      else if (type === "s") value = sharedStrings[Number(raw)] ?? null;
      else if (type === "str" || type === "e") value = decodeXml(raw);
      else if (type === "b") value = raw === "1" ? "TRUE" : "FALSE";
      else value = Number.isFinite(Number(raw)) ? Number(raw) : decodeXml(raw);
      if (typeof value === "string" && value.trim() === "") value = null;
      row[column] = value;
    }
    rows[rowIndex] = Array.from(row, (cell) => cell ?? null);
  }
  return Array.from(rows, (row) => row ?? []);
}

/**
 * Reads the cached cell values of an .xlsx workbook. It reads values only: it
 * never evaluates formulas, follows links, or keeps anything but text and numbers.
 */
export function readWorkbook(file: Uint8Array): WorkbookSheet[] {
  if (file.byteLength > maxWorkbookFileBytes) throw new Error("workbook_too_large");
  let parts: Record<string, Uint8Array>;
  try {
    parts = unzipSync(file, {
      filter: (part) => {
        const wanted = /^xl\/(workbook\.xml|_rels\/workbook\.xml\.rels|sharedStrings\.xml|worksheets\/[^/]+\.xml)$/.test(part.name);
        if (wanted && part.originalSize > maxWorkbookPartBytes) throw new Error("workbook_too_large");
        return wanted;
      },
    });
  } catch (error) {
    if (error instanceof Error && error.message === "workbook_too_large") throw error;
    throw new Error("workbook_unreadable");
  }
  const workbook = parts["xl/workbook.xml"];
  const relations = parts["xl/_rels/workbook.xml.rels"];
  if (!workbook || !relations) throw new Error("workbook_unreadable");
  const targets = new Map<string, string>();
  for (const match of strFromU8(relations).matchAll(/<Relationship\b([^>]*)\/?>/g)) {
    const id = attribute(match[1], "Id");
    const target = attribute(match[1], "Target");
    if (id && target) targets.set(id, target.replace(/^\/?xl\//, "").replace(/^\//, ""));
  }
  const shared = parts["xl/sharedStrings.xml"];
  const sharedStrings = shared
    ? [...strFromU8(shared).matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)].map((match) => textRuns(match[1]))
    : [];
  const sheets: WorkbookSheet[] = [];
  for (const match of strFromU8(workbook).matchAll(/<sheet\b([^>]*)\/?>/g)) {
    const name = decodeXml(attribute(match[1], "name") ?? "");
    const target = targets.get(attribute(match[1], "r:id") ?? "");
    const sheet = target ? parts[`xl/${target}`] : undefined;
    if (sheet) sheets.push({ name, rows: readSheet(strFromU8(sheet), sharedStrings) });
  }
  if (sheets.length === 0) throw new Error("workbook_unreadable");
  return sheets;
}
