/*
 * This file is part of Nurse Scheduling Project, see <https://github.com/j3soon/nurse-scheduling>.
 *
 * Copyright (C) 2023-2026 Johnson Sun
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU Affero General Public License as
 * published by the Free Software Foundation, either version 3 of the
 * License, or (at your option) any later version.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU Affero General Public License for more details.
 *
 * You should have received a copy of the GNU Affero General Public License
 * along with this program.  If not, see <https://www.gnu.org/licenses/>.
 */

// Restore anonymized people IDs in an XLSX workbook before browser download.
import JSZip from 'jszip';

const XLSX_MIME_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const RELATIONSHIP_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const XML_NS = 'http://www.w3.org/XML/1998/namespace';
const PACKAGE_ROOT = 'https://xlsx.invalid/';
const ORIGINAL_ASSIGNMENTS_SHEET = 'Original Assignments';
const REVIEW_SHEETS = ['Request Review', 'Row Count Review', 'Column Count Review'];
// A formula such as 'Schedule'!A3&"" that shows the text of one cell.
const CELL_TEXT_FORMULA = /^(?:'((?:[^']|'')+)'|([^'!]+))!\$?([A-Z]+)\$?(\d+)(?:&"")?$/;
const ROSTER_PEOPLE_NAME = 'RosterPeople';

async function readXmlPart(zip: JSZip, path: string): Promise<Document> {
  const file = zip.file(path);
  if (!file) {
    throw new Error(`Missing XLSX part: ${path}`);
  }
  const document = new DOMParser().parseFromString(await file.async('string'), 'application/xml');
  if (document.documentElement.localName === 'parsererror') {
    throw new Error(`Invalid XLSX XML: ${path}`);
  }
  return document;
}

async function readRelationships(zip: JSZip, partPath: string): Promise<Element[]> {
  const directoryEnd = partPath.lastIndexOf('/') + 1;
  const path = `${partPath.slice(0, directoryEnd)}_rels/${partPath.slice(directoryEnd)}.rels`;
  return Array.from((await readXmlPart(zip, path)).documentElement.children);
}

function partTarget(partPath: string, relationship?: Element): string | undefined {
  const target = relationship?.getAttribute('Target');
  if (target && relationship?.getAttribute('TargetMode') !== 'External') {
    const url = new URL(target, PACKAGE_ROOT + partPath);
    if (url.href.startsWith(PACKAGE_ROOT)) {
      return url.pathname.slice(1);
    }
  }
}

function spreadsheetText(container: Element | undefined): string | undefined {
  if (container) {
    const text = container.getElementsByTagNameNS(container.namespaceURI, 't');
    return Array.from(text, element => element.textContent).join('');
  }
}

function textCellValue(
  cell: Element,
  sharedStrings: HTMLCollectionOf<Element> | Element[]
): string | undefined {
  const type = cell.getAttribute('t');
  const value = cell.firstElementChild;
  if (value && (type === 'inlineStr' || type === 's')) {
    return spreadsheetText(type === 's' ? sharedStrings[Number(value.textContent)] : value);
  }
}

function escapeSpreadsheetText(text: string): string {
  // Escape literal XLSX escape sequences before encoding characters that XML cannot store.
  const escaped = text.replace(/_(?=x[0-9a-f]{4}_)/gi, '_x005F_');
  return escaped.replace(/[\x00-\x08\x0b-\x1f\ud800-\udfff\ufffe\uffff]/gu, character => {
    const hex = character.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0');
    return `_x${hex}_`;
  });
}

// Split a cell reference such as AB3 into its 1-based column and row numbers.
function parseCellReference(reference: string | null): [number, number] | undefined {
  const match = reference?.match(/^([A-Z]+)(\d+)$/);
  if (!match) {
    return undefined;
  }
  let column = 0;
  for (const letter of match[1]) {
    column = column * 26 + letter.charCodeAt(0) - 64;
  }
  return [column, Number(match[2])];
}

function writeInlineString(worksheet: Document, namespace: string | null, cell: Element, value: string) {
  const inlineString = worksheet.createElementNS(namespace, 'is');
  const text = worksheet.createElementNS(namespace, 't');
  if (value.trim() !== value) {
    text.setAttributeNS(XML_NS, 'xml:space', 'preserve');
  }
  text.textContent = escapeSpreadsheetText(value);
  inlineString.append(text);
  cell.firstElementChild?.replaceWith(inlineString);
  cell.setAttribute('t', 'inlineStr');
}

// Replace description placeholders, such as legend labels and Request Review descriptions.
function restoreDescriptionCells(
  worksheet: Document,
  namespace: string | null,
  sharedStrings: HTMLCollectionOf<Element> | Element[],
  originalDescriptionByPlaceholder: ReadonlyMap<string, string>,
): boolean {
  let restored = false;
  for (const cell of Array.from(worksheet.getElementsByTagNameNS(namespace, 'c'))) {
    const text = textCellValue(cell, sharedStrings);
    const description = text === undefined ? undefined : originalDescriptionByPlaceholder.get(text);
    if (description !== undefined) {
      writeInlineString(worksheet, namespace, cell, description);
      restored = true;
    }
  }
  return restored;
}

function restorePersonColumns(
  worksheet: Document,
  namespace: string | null,
  sharedStrings: HTMLCollectionOf<Element> | Element[],
  originalIdByAnonymizedId: ReadonlyMap<string, string>,
  firstPersonRow: number,
  endRow: number,
  // 1-based columns that hold person IDs.
  personIdColumns: ReadonlySet<number>,
  widenColumns = false,
): Map<string, string> {
  const sheetData = worksheet.getElementsByTagNameNS(namespace, 'sheetData')[0];

  const restoredNameWidths = new Map<number, number>();
  const restoredNames = new Map<string, string>();
  for (const row of sheetData.children) {
    const rowNumber = Number(row.getAttribute('r'));
    if (rowNumber < firstPersonRow || rowNumber >= endRow) {
      continue;
    }
    for (const cell of row.children) {
      const [column, cellRow] = parseCellReference(cell.getAttribute('r')) ?? [];
      if (column === undefined || cellRow !== rowNumber || !personIdColumns.has(column)) {
        continue;
      }

      const anonymizedId = textCellValue(cell, sharedStrings);
      const originalId = anonymizedId === undefined ? undefined : originalIdByAnonymizedId.get(anonymizedId);
      if (originalId === undefined) {
        continue;
      }

      writeInlineString(worksheet, namespace, cell, originalId);
      restoredNames.set(cell.getAttribute('r')!, originalId);

      for (const line of originalId.split(/\r?\n/)) {
        // Estimate wide glyphs in units of the default font's digit width.
        let width = 2;
        for (const ch of line) {
          width += /[MWmw]|[^ -~]/.test(ch) ? 2 : 1;
        }
        restoredNameWidths.set(column, Math.max(restoredNameWidths.get(column) ?? 0, width));
      }
    }
  }

  if (restoredNames.size === 0) {
    return restoredNames;
  }
  const fitToPage = worksheet.getElementsByTagNameNS(namespace, 'pageSetUpPr')[0]?.getAttribute('fitToPage');
  if (widenColumns || fitToPage === '1' || fitToPage === 'true') {
    const columns = Array.from(worksheet.getElementsByTagNameNS(namespace, 'col'));
    for (const [column, restoredNameWidth] of restoredNameWidths) {
      const names = columns.find(element =>
        element.getAttribute('min') === String(column) && element.getAttribute('max') === String(column));
      if (names) {
        const width = Math.max(Number(names.getAttribute('width') ?? 9), Math.min(restoredNameWidth, 255));
        names.setAttribute('width', String(width));
        names.setAttribute('customWidth', '1');
      }
    }
  }
  return restoredNames;
}

// Cache the restored name in each formula that repeats a restored cell, such as the Request Review Person column.
// Spreadsheet apps that do not recalculate on load would otherwise show the anonymized ID.
function refreshCellTextCaches(worksheet: Document, namespace: string | null, restoredNames: ReadonlyMap<string, string>): boolean {
  let refreshed = false;
  for (const formula of Array.from(worksheet.getElementsByTagNameNS(namespace, 'f'))) {
    const match = formula.textContent?.match(CELL_TEXT_FORMULA);
    const name = match ? restoredNames.get(`${match[1]?.replace(/''/g, "'") ?? match[2]}!${match[3]}${match[4]}`) : undefined;
    const cell = formula.parentElement;
    if (name === undefined || !cell) {
      continue;
    }
    let value = Array.from(cell.children).find(child => child.localName === 'v');
    if (!value) {
      value = worksheet.createElementNS(namespace, 'v');
      cell.append(value);
    }
    value.textContent = escapeSpreadsheetText(name);
    cell.setAttribute('t', 'str');
    refreshed = true;
  }
  return refreshed;
}

export async function restorePeopleIdsInXlsx(
  xlsxBlob: Blob,
  originalIdByAnonymizedId: ReadonlyMap<string, string>,
  peopleCount: number,
  // 0-based schedule worksheet columns that hold person IDs.
  personIdColumns: readonly number[],
  originalDescriptionByPlaceholder: ReadonlyMap<string, string> = new Map(),
): Promise<Blob> {
  const restoresPeople = originalIdByAnonymizedId.size > 0 && peopleCount > 0;
  if (!restoresPeople && originalDescriptionByPlaceholder.size === 0) {
    return xlsxBlob;
  }

  // Keep the backend's workbook, including its named ranges and print settings.
  // ExcelJS rewrites sheetPr children out of order when fit-to-page is enabled.
  const zip = await JSZip.loadAsync(await xlsxBlob.arrayBuffer());
  const packageRelationships = await readRelationships(zip, '');
  const workbookPath = partTarget('', packageRelationships.find(
    relation => relation.getAttribute('Type') === `${RELATIONSHIP_NS}/officeDocument`
  ));
  if (!workbookPath) {
    throw new Error('Missing XLSX workbook');
  }
  const workbook = await readXmlPart(zip, workbookPath);
  const namespace = workbook.documentElement.namespaceURI;
  const sheets = Array.from(workbook.getElementsByTagNameNS(namespace, 'sheet'));
  const relationships = await readRelationships(zip, workbookPath);
  const sharedStringsPath = partTarget(workbookPath, relationships.find(
    relation => relation.getAttribute('Type') === `${RELATIONSHIP_NS}/sharedStrings`
  ));
  const sharedStrings = sharedStringsPath
    ? (await readXmlPart(zip, sharedStringsPath)).getElementsByTagNameNS(namespace, 'si')
    : [];
  // The exporter names the first assignment row, which rows can separate from the headers.
  const peopleName = Array.from(workbook.getElementsByTagNameNS(namespace, 'definedName'))
    .find(name => name.getAttribute('localSheetId') === '0' && name.getAttribute('name') === ROSTER_PEOPLE_NAME);
  const peopleCell = peopleName?.textContent?.match(/!\$A\$(\d+)$/);
  const rosterStartRow = peopleCell ? Number(peopleCell[1]) : 3;
  const snapshot = sheets.find(sheet => sheet.getAttribute('name') === ORIGINAL_ASSIGNMENTS_SHEET);
  const restoredNames = new Map<string, string>();
  let changed = false;
  const sheetPathOf = (sheet: Element | undefined) => {
    const sheetId = sheet?.getAttributeNS(RELATIONSHIP_NS, 'id');
    return partTarget(workbookPath, relationships.find(relation => relation.getAttribute('Id') === sheetId));
  };
  for (const sheet of snapshot ? [sheets[0], snapshot] : [sheets[0]]) {
    const sheetPath = sheetPathOf(sheet);
    if (!sheetPath) {
      throw new Error('Missing XLSX schedule worksheet');
    }
    const worksheet = await readXmlPart(zip, sheetPath);
    const isSnapshot = sheet === snapshot;
    // The Original Assignments worksheet keeps the person IDs in column A.
    const columns = new Set(isSnapshot ? [1] : personIdColumns.map(column => column + 1));
    const firstRow = isSnapshot ? 2 : rosterStartRow;
    const endRow = isSnapshot ? Infinity : firstRow + peopleCount;
    const names = restoresPeople
      ? restorePersonColumns(worksheet, namespace, sharedStrings, originalIdByAnonymizedId, firstRow, endRow, columns, isSnapshot)
      : new Map<string, string>();
    const descriptions = !isSnapshot && restoreDescriptionCells(worksheet, namespace, sharedStrings, originalDescriptionByPlaceholder);
    if (names.size > 0 || descriptions) {
      changed = true;
      zip.file(sheetPath, new XMLSerializer().serializeToString(worksheet), { createFolders: false });
      for (const [address, name] of names) {
        restoredNames.set(`${sheet.getAttribute('name')}!${address}`, name);
      }
    }
  }
  for (const name of REVIEW_SHEETS) {
    const reviewPath = sheetPathOf(sheets.find(sheet => sheet.getAttribute('name') === name));
    if (!reviewPath) continue;
    const review = await readXmlPart(zip, reviewPath);
    // Column B is the date in Row Count Review and the person ID in the other reviews.
    const names = restoresPeople && name !== 'Row Count Review'
      ? restorePersonColumns(review, namespace, sharedStrings, originalIdByAnonymizedId, 2, Infinity, new Set([2]))
      : new Map<string, string>();
    const refreshed = refreshCellTextCaches(review, namespace, restoredNames);
    const descriptions = restoreDescriptionCells(review, namespace, sharedStrings, originalDescriptionByPlaceholder);
    if (names.size > 0 || refreshed || descriptions) {
      zip.file(reviewPath, new XMLSerializer().serializeToString(review), { createFolders: false });
      changed = true;
    }
  }
  if (!changed) return xlsxBlob;
  const output = await zip.generateAsync({ type: 'arraybuffer', compression: 'DEFLATE' });
  return new Blob([output], { type: XLSX_MIME_TYPE });
}
