#!/usr/bin/env node

import { existsSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, dirname, extname, resolve } from 'node:path';

function fail(message) {
  console.error(`error: ${message}`);
  process.exit(2);
}

function usage() {
  console.log(`Usage:
  render-xlsx.mjs INPUT.xlsx OUTPUT.png [options]

Options:
  --module-root PATH    Directory whose node_modules contains exceljs and sharp
  --sheet NAME_OR_INDEX
  --range A1:M16
  --title TEXT
  --expect CELL=VALUE  Repeat to assert important cells before rendering
  --max-rows NUMBER    Default: 60
  --max-columns NUMBER Default: 30
  --force              Replace an existing output file
  --help`);
}

function parseArguments(argv) {
  const positional = [];
  const options = {
    moduleRoot: process.cwd(),
    sheet: undefined,
    range: undefined,
    title: undefined,
    expects: [],
    maxRows: 60,
    maxColumns: 30,
    force: false,
  };

  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === '--help') {
      usage();
      process.exit(0);
    }
    if (argument === '--force') {
      options.force = true;
      continue;
    }
    const valueOptions = new Map([
      ['--module-root', 'moduleRoot'],
      ['--sheet', 'sheet'],
      ['--range', 'range'],
      ['--title', 'title'],
      ['--max-rows', 'maxRows'],
      ['--max-columns', 'maxColumns'],
    ]);
    if (argument === '--expect') {
      const value = argv[index + 1];
      if (value === undefined) fail('--expect requires CELL=VALUE');
      options.expects.push(value);
      index += 1;
      continue;
    }
    if (valueOptions.has(argument)) {
      const value = argv[index + 1];
      if (value === undefined) fail(`${argument} requires a value`);
      options[valueOptions.get(argument)] = value;
      index += 1;
      continue;
    }
    if (argument.startsWith('--')) fail(`unknown option ${argument}`);
    positional.push(argument);
  }

  if (positional.length !== 2) {
    usage();
    fail('provide one input XLSX and one output PNG');
  }
  options.maxRows = Number.parseInt(String(options.maxRows), 10);
  options.maxColumns = Number.parseInt(String(options.maxColumns), 10);
  if (!Number.isInteger(options.maxRows) || options.maxRows < 1) fail('--max-rows must be a positive integer');
  if (!Number.isInteger(options.maxColumns) || options.maxColumns < 1) fail('--max-columns must be a positive integer');
  return { input: resolve(positional[0]), output: resolve(positional[1]), options };
}

function loadDependency(name, moduleRoot) {
  try {
    const requireFromRoot = createRequire(resolve(moduleRoot, 'package.json'));
    return requireFromRoot(requireFromRoot.resolve(name));
  } catch {
    fail(`cannot load ${name} from ${moduleRoot}; choose a --module-root containing that dependency`);
  }
}

function columnNumber(label) {
  return [...label.toUpperCase()].reduce((value, character) => value * 26 + character.charCodeAt(0) - 64, 0);
}

function columnLabel(number) {
  let label = '';
  let remaining = number;
  while (remaining > 0) {
    remaining -= 1;
    label = String.fromCharCode(65 + remaining % 26) + label;
    remaining = Math.floor(remaining / 26);
  }
  return label;
}

const MAX_EXCEL_COLUMN = columnNumber('XFD');
const MAX_EXCEL_ROW = 1_048_576;

function validateCoordinates(column, row, value) {
  if (
    !Number.isSafeInteger(column)
    || !Number.isSafeInteger(row)
    || column < 1
    || column > MAX_EXCEL_COLUMN
    || row < 1
    || row > MAX_EXCEL_ROW
  ) {
    fail(`worksheet coordinate is out of bounds: ${value}`);
  }
}

function parseRange(value) {
  const match = /^([A-Za-z]+)(\d+):([A-Za-z]+)(\d+)$/.exec(value);
  if (!match) fail(`invalid range ${value}; expected A1:M16`);
  const range = {
    startColumn: columnNumber(match[1]),
    startRow: Number.parseInt(match[2], 10),
    endColumn: columnNumber(match[3]),
    endRow: Number.parseInt(match[4], 10),
  };
  validateCoordinates(range.startColumn, range.startRow, value);
  validateCoordinates(range.endColumn, range.endRow, value);
  if (range.startColumn > range.endColumn || range.startRow > range.endRow) fail(`range starts after it ends: ${value}`);
  return range;
}

function escapeXml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

function argbToHex(argb, fallback) {
  return argb && /^[0-9a-fA-F]{8}$/.test(argb) ? `#${argb.slice(2)}` : fallback;
}

function borderWidth(style) {
  if (style === 'thick') return 3;
  if (style === 'medium' || style?.startsWith('medium')) return 2;
  return 1;
}

function displayText(cell) {
  // exceljs gives empty text for a formula whose cached result is 0.
  const text = typeof cell.result === 'number' ? String(cell.result) : cell.text;
  return String(text ?? '').replaceAll('\n', ' ').trim();
}

function textAnchor(cell) {
  const horizontal = cell.alignment?.horizontal;
  if (horizontal === 'center' || horizontal === 'centerContinuous') return 'middle';
  if (horizontal === 'right' || typeof cell.value === 'number') return 'end';
  return 'start';
}

function cellTextX(x, width, anchor) {
  if (anchor === 'middle') return x + width / 2;
  if (anchor === 'end') return x + width - 8;
  return x + 8;
}

function truncateText(value, maximumLength) {
  return value.length <= maximumLength ? value : `${value.slice(0, maximumLength - 3)}...`;
}

// Pixels of the foreground color in a 4x4 tile at 100% zoom. The layouts approximate Excel's gray patterns.
const PATTERN_DOTS = {
  gray0625: [[0, 0]],
  gray125: [[0, 0], [2, 2]],
  lightGray: [[0, 0], [2, 0], [1, 2], [3, 2]],
  mediumGray: [[0, 0], [2, 0], [1, 1], [3, 1], [0, 2], [2, 2], [1, 3], [3, 3]],
};
PATTERN_DOTS.darkGray = [0, 1, 2, 3].flatMap(y => [0, 1, 2, 3].map(x => [x, y]))
  .filter(([x, y]) => !PATTERN_DOTS.lightGray.some(([dotX, dotY]) => dotX === x && dotY === y));

const warnings = new Set();
function warn(message) {
  if (!warnings.has(message)) console.error(`warning: ${message}`);
  warnings.add(message);
}

function parseCellReference(value) {
  const match = /^\$?([A-Z]+)\$?(\d+)$/.exec(value);
  return { column: columnNumber(match[1]), row: Number.parseInt(match[2], 10), absoluteColumn: value.startsWith('$'), absoluteRow: /\$\d/.test(value) };
}

// Parse the EXACT, NOT, AND and OR formulas that text-matching conditional formats use.
function parseFormula(formula) {
  const tokens = formula.match(/"(?:[^"]|"")*"|\$?[A-Z]+\$?\d+|[A-Z]+(?=\()|[(),]|\S/g) ?? [];
  let position = 0;
  function expression() {
    const token = tokens[position++];
    if (token === undefined) throw new Error('formula ends early');
    if (token.startsWith('"')) return { type: 'text', value: token.slice(1, -1).replaceAll('""', '"') };
    if (/^\$?[A-Z]+\$?\d+$/.test(token)) return { type: 'reference', ...parseCellReference(token) };
    if (!['EXACT', 'NOT', 'AND', 'OR'].includes(token) || tokens[position++] !== '(') throw new Error(`unsupported ${token}`);
    const argumentsList = [expression()];
    while (tokens[position] === ',') {
      position += 1;
      argumentsList.push(expression());
    }
    if (tokens[position++] !== ')') throw new Error('missing )');
    return { type: 'call', name: token, arguments: argumentsList };
  }
  const parsed = expression();
  if (position !== tokens.length) throw new Error('unexpected text after the formula');
  return parsed;
}

function evaluateFormula(node, sheet, rowOffset, columnOffset) {
  if (node.type === 'text') return node.value;
  if (node.type === 'reference') {
    const row = node.absoluteRow ? node.row : node.row + rowOffset;
    const column = node.absoluteColumn ? node.column : node.column + columnOffset;
    return displayText(sheet.getCell(row, column));
  }
  const values = node.arguments.map(argument => evaluateFormula(argument, sheet, rowOffset, columnOffset));
  if (node.name === 'EXACT') return String(values[0]) === String(values[1]);
  if (node.name === 'NOT') return !values[0];
  if (node.name === 'AND') return values.every(Boolean);
  return values.some(Boolean);
}

function compileConditionalFormats(sheet) {
  const rules = [];
  for (const format of sheet.conditionalFormattings ?? []) {
    const ranges = format.ref.split(/\s+/).map(reference => (reference.includes(':') ? parseRange(reference) : parseRange(`${reference}:${reference}`)));
    for (const rule of format.rules) {
      if (rule.type !== 'expression' || rule.formulae?.length !== 1) {
        warn(`skipped a ${rule.type} conditional format at ${format.ref}`);
        continue;
      }
      try {
        rules.push({ ranges, anchor: ranges[0], formula: parseFormula(rule.formulae[0]), priority: rule.priority ?? 0, style: rule.style ?? {} });
      } catch (error) {
        warn(`skipped the conditional format ${rule.formulae[0]} at ${format.ref}: ${error.message}`);
      }
    }
  }
  return rules.sort((first, second) => first.priority - second.priority);
}

// Excel takes each property from the true format with the highest priority, including each part of a fill.
function conditionalStyle(rules, sheet, row, column) {
  const style = { fill: {}, border: {}, font: {} };
  for (const rule of rules) {
    const inRange = rule.ranges.some(range => row >= range.startRow && row <= range.endRow && column >= range.startColumn && column <= range.endColumn);
    if (!inRange || !evaluateFormula(rule.formula, sheet, row - rule.anchor.startRow, column - rule.anchor.startColumn)) continue;
    const { fill, border, font } = rule.style;
    if (fill) {
      style.fill.pattern ??= fill.pattern;
      style.fill.fgColor ??= fill.fgColor?.argb;
      style.fill.bgColor ??= fill.bgColor?.argb;
    }
    for (const side of ['top', 'left', 'bottom', 'right']) {
      if (border?.[side]?.style) style.border[side] ??= border[side];
    }
    for (const key of ['color', 'bold', 'italic', 'underline']) {
      const value = key === 'color' ? font?.color?.argb : font?.[key];
      if (value !== undefined && value !== null) style.font[key] ??= value;
    }
  }
  return style;
}

// Return the background color and any pattern dots of a cell. A conditional fill without a
// pattern type is solid, and its solid color is the background color.
function shownFill(cell, conditional) {
  const fill = conditional.fill;
  if (fill.pattern || fill.fgColor || fill.bgColor) {
    const pattern = fill.pattern ?? 'solid';
    if (pattern === 'solid') return { background: argbToHex(fill.bgColor ?? fill.fgColor, '#ffffff') };
    return { background: argbToHex(fill.bgColor, '#ffffff'), pattern, dots: argbToHex(fill.fgColor, '#000000') };
  }
  if (cell.fill?.type !== 'pattern' || !cell.fill.pattern || cell.fill.pattern === 'none') return { background: '#ffffff' };
  if (cell.fill.pattern === 'solid') return { background: argbToHex(cell.fill.fgColor?.argb, '#ffffff') };
  return { background: argbToHex(cell.fill.bgColor?.argb, '#ffffff'), pattern: cell.fill.pattern, dots: argbToHex(cell.fill.fgColor?.argb, '#000000') };
}

const patternIds = new Map();
function patternId(pattern, color, definitions) {
  if (!PATTERN_DOTS[pattern]) {
    warn(`drew the ${pattern} fill pattern as its background color`);
    return undefined;
  }
  const key = `${pattern}-${color}`;
  if (!patternIds.has(key)) {
    const id = `pattern-${patternIds.size}`;
    patternIds.set(key, id);
    const dots = PATTERN_DOTS[pattern].map(([x, y]) => `<rect x="${x}" y="${y}" width="1" height="1" fill="${color}"/>`).join('');
    definitions.push(`<pattern id="${id}" width="4" height="4" patternUnits="userSpaceOnUse">${dots}</pattern>`);
  }
  return patternIds.get(key);
}

const { input, output, options } = parseArguments(process.argv.slice(2));
if (!existsSync(input)) fail(`input does not exist: ${input}`);
if (extname(input).toLowerCase() !== '.xlsx') fail('input must use the .xlsx extension');
if (extname(output).toLowerCase() !== '.png') fail('output must use the .png extension');
if (existsSync(output) && !options.force) fail(`output exists: ${output}; pass --force to replace it`);

const ExcelJsImport = loadDependency('exceljs', resolve(options.moduleRoot));
const ExcelJS = ExcelJsImport.default ?? ExcelJsImport;
const sharpImport = loadDependency('sharp', resolve(options.moduleRoot));
const sharp = sharpImport.default ?? sharpImport;
const workbook = new ExcelJS.Workbook();
await workbook.xlsx.readFile(input);
if (workbook.worksheets.length === 0) fail('workbook contains no worksheets');

let worksheet;
if (options.sheet === undefined) {
  worksheet = workbook.worksheets[0];
} else if (/^\d+$/.test(String(options.sheet))) {
  worksheet = workbook.getWorksheet(Number.parseInt(String(options.sheet), 10));
} else {
  worksheet = workbook.getWorksheet(String(options.sheet));
}
if (!worksheet) fail(`worksheet not found: ${options.sheet}`);

for (const expectation of options.expects) {
  const separator = expectation.indexOf('=');
  if (separator < 1) fail(`invalid expectation ${expectation}; expected CELL=VALUE`);
  const reference = expectation.slice(0, separator).toUpperCase();
  const expected = expectation.slice(separator + 1);
  const match = /^([A-Z]+)(\d+)$/.exec(reference);
  if (!match) fail(`invalid expectation cell: ${reference}`);
  validateCoordinates(columnNumber(match[1]), Number.parseInt(match[2], 10), reference);
  const actual = displayText(worksheet.getCell(reference));
  if (actual !== expected) fail(`expected ${reference}=${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}

const selectedRange = options.range
  ? parseRange(options.range)
  : {
      startColumn: 1,
      startRow: 1,
      endColumn: Math.max(worksheet.actualColumnCount, 1),
      endRow: Math.max(worksheet.actualRowCount, 1),
    };
const selectedRows = selectedRange.endRow - selectedRange.startRow + 1;
const selectedColumns = selectedRange.endColumn - selectedRange.startColumn + 1;
if (selectedRows > options.maxRows) fail(`range has ${selectedRows} rows; narrow it or raise --max-rows`);
if (selectedColumns > options.maxColumns) fail(`range has ${selectedColumns} columns; narrow it or raise --max-columns`);

const columns = [];
for (let number = selectedRange.startColumn; number <= selectedRange.endColumn; number += 1) {
  const column = worksheet.getColumn(number);
  if (column.hidden) continue;
  let longest = columnLabel(number).length;
  for (let row = selectedRange.startRow; row <= selectedRange.endRow; row += 1) {
    longest = Math.max(longest, displayText(worksheet.getCell(row, number)).length);
  }
  const workbookWidth = column.width ? Math.round(column.width * 7 + 12) : 0;
  const contentWidth = Math.round(longest * 7.2 + 24);
  columns.push({ number, width: Math.min(220, Math.max(58, workbookWidth, contentWidth)) });
}

const rows = [];
for (let number = selectedRange.startRow; number <= selectedRange.endRow; number += 1) {
  const row = worksheet.getRow(number);
  if (row.hidden) continue;
  const hasContent = columns.some(column => displayText(worksheet.getCell(number, column.number)) !== '');
  const workbookHeight = row.height ? Math.round(row.height * 96 / 72) : 0;
  rows.push({ number, height: Math.min(80, Math.max(hasContent ? 32 : 20, workbookHeight)) });
}
if (rows.length === 0 || columns.length === 0) fail('selected range contains no visible rows or columns');

const left = 50;
const top = 112;
const tableWidth = columns.reduce((sum, column) => sum + column.width, 0);
const tableHeight = rows.reduce((sum, row) => sum + row.height, 0);
const width = Math.max(720, left + tableWidth + 24);
const height = top + tableHeight + 52;
if (width > 6000 || height > 6000) fail(`rendered canvas ${width}x${height} is too large; narrow the range`);

const title = truncateText(options.title ?? basename(input), Math.max(20, Math.floor((width - 220) / 8)));
const fragments = [
  `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`,
  '<rect width="100%" height="100%" fill="#ffffff"/>',
  '<rect width="100%" height="46" fill="#217346"/>',
  `<text x="22" y="29" fill="#ffffff" font-family="Arial, sans-serif" font-size="17" font-weight="600">${escapeXml(title)}</text>`,
  `<text x="${width - 22}" y="29" text-anchor="end" fill="#e8f3ed" font-family="Arial, sans-serif" font-size="13">Rendered XLSX</text>`,
  '<rect y="46" width="100%" height="38" fill="#f5f7f6"/>',
  '<text x="22" y="70" xml:space="preserve" fill="#26332d" font-family="Arial, sans-serif" font-size="13">File   Home   Insert   Page Layout   Formulas   Data   Review   View</text>',
  `<rect x="0" y="84" width="${left}" height="28" fill="#f0f2f1" stroke="#d5dad7"/>`,
  '<defs>',
];

let y = top;
for (const row of rows) {
  let x = left;
  for (const column of columns) {
    fragments.push(`<clipPath id="cell-${row.number}-${column.number}"><rect x="${x + 3}" y="${y + 2}" width="${column.width - 6}" height="${row.height - 4}"/></clipPath>`);
    x += column.width;
  }
  y += row.height;
}
const conditionalRules = compileConditionalFormats(worksheet);
const patternDefinitions = [];
const definitionsEnd = fragments.push('</defs>') - 1;
const conditionalBorders = [];

let x = left;
for (const column of columns) {
  fragments.push(`<rect x="${x}" y="84" width="${column.width}" height="28" fill="#f0f2f1" stroke="#d5dad7"/>`);
  fragments.push(`<text x="${x + column.width / 2}" y="103" text-anchor="middle" fill="#4b5563" font-family="Arial, sans-serif" font-size="12">${columnLabel(column.number)}</text>`);
  x += column.width;
}

y = top;
for (const row of rows) {
  fragments.push(`<rect x="0" y="${y}" width="${left}" height="${row.height}" fill="#f0f2f1" stroke="#d5dad7"/>`);
  fragments.push(`<text x="${left - 10}" y="${y + row.height / 2 + 4}" text-anchor="end" fill="#4b5563" font-family="Arial, sans-serif" font-size="12">${row.number}</text>`);
  x = left;
  for (const column of columns) {
    const cell = worksheet.getCell(row.number, column.number);
    const conditional = conditionalStyle(conditionalRules, worksheet, row.number, column.number);
    const fill = shownFill(cell, conditional);
    const topBorder = cell.border?.top;
    const leftBorder = cell.border?.left;
    const rightBorderColor = argbToHex(cell.border?.right?.color?.argb, '#d9dedb');
    const bottomBorderColor = argbToHex(cell.border?.bottom?.color?.argb, '#d9dedb');
    fragments.push(`<rect x="${x}" y="${y}" width="${column.width}" height="${row.height}" fill="${fill.background}"/>`);
    const dotsId = fill.pattern && patternId(fill.pattern, fill.dots, patternDefinitions);
    if (dotsId) fragments.push(`<rect x="${x}" y="${y}" width="${column.width}" height="${row.height}" fill="url(#${dotsId})"/>`);
    // Draw conditional borders after all cells, so that the fill of a neighbor cannot cover them.
    for (const [side, line] of Object.entries(conditional.border)) {
      const [x1, y1, x2, y2] = {
        top: [x, y, x + column.width, y],
        left: [x, y, x, y + row.height],
        bottom: [x, y + row.height, x + column.width, y + row.height],
        right: [x + column.width, y, x + column.width, y + row.height],
      }[side];
      conditionalBorders.push(`<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${argbToHex(line.color?.argb, '#000000')}" stroke-width="${borderWidth(line.style)}" stroke-linecap="square"/>`);
    }
    if (topBorder?.style) {
      fragments.push(`<line x1="${x}" y1="${y}" x2="${x + column.width}" y2="${y}" stroke="${argbToHex(topBorder.color?.argb, '#d9dedb')}" stroke-width="${borderWidth(topBorder.style)}"/>`);
    }
    if (leftBorder?.style) {
      fragments.push(`<line x1="${x}" y1="${y}" x2="${x}" y2="${y + row.height}" stroke="${argbToHex(leftBorder.color?.argb, '#d9dedb')}" stroke-width="${borderWidth(leftBorder.style)}"/>`);
    }
    fragments.push(`<line x1="${x + column.width}" y1="${y}" x2="${x + column.width}" y2="${y + row.height}" stroke="${rightBorderColor}" stroke-width="${borderWidth(cell.border?.right?.style)}"/>`);
    fragments.push(`<line x1="${x}" y1="${y + row.height}" x2="${x + column.width}" y2="${y + row.height}" stroke="${bottomBorderColor}" stroke-width="${borderWidth(cell.border?.bottom?.style)}"/>`);
    const text = displayText(cell);
    if (text) {
      const anchor = textAnchor(cell);
      const font = { ...cell.font, ...conditional.font, color: conditional.font.color ?? cell.font?.color?.argb };
      const color = argbToHex(font.color, '#1f2937');
      const weight = font.bold ? '600' : '400';
      const style = font.italic ? 'italic' : 'normal';
      const decoration = font.underline && font.underline !== 'none' ? ' text-decoration="underline"' : '';
      fragments.push(`<text x="${cellTextX(x, column.width, anchor)}" y="${y + row.height / 2 + 5}" text-anchor="${anchor}" clip-path="url(#cell-${row.number}-${column.number})" fill="${color}" font-family="Arial, sans-serif" font-size="13" font-weight="${weight}" font-style="${style}"${decoration}>${escapeXml(text)}</text>`);
    }
    x += column.width;
  }
  y += row.height;
}

fragments.push(...conditionalBorders);
fragments.splice(definitionsEnd, 0, ...patternDefinitions);
fragments.push(`<rect x="0" y="${height - 40}" width="100%" height="40" fill="#f5f7f6" stroke="#d5dad7"/>`);
fragments.push(`<rect x="${left}" y="${height - 39}" width="110" height="38" fill="#ffffff"/>`);
fragments.push(`<rect x="${left}" y="${height - 3}" width="110" height="3" fill="#217346"/>`);
fragments.push(`<text x="${left + 55}" y="${height - 15}" text-anchor="middle" fill="#1f2937" font-family="Arial, sans-serif" font-size="13">${escapeXml(worksheet.name)}</text>`);
fragments.push('</svg>');

mkdirSync(dirname(output), { recursive: true });
await sharp(Buffer.from(fragments.join(''))).png().toFile(output);
console.log(JSON.stringify({
  input,
  output,
  sheet: worksheet.name,
  range: `${columnLabel(selectedRange.startColumn)}${selectedRange.startRow}:${columnLabel(selectedRange.endColumn)}${selectedRange.endRow}`,
  assertions: options.expects.length,
  width,
  height,
}));
