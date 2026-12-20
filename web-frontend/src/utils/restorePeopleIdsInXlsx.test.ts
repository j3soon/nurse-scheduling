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

import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import { restorePeopleIdsInXlsx } from '@/utils/restorePeopleIdsInXlsx';

describe('restorePeopleIdsInXlsx', () => {
  it('restores people IDs in roster and original assignment columns', async () => {
    const workbook = new ExcelJS.Workbook();
    const worksheet = workbook.addWorksheet('Schedule');
    worksheet.getColumn(1).width = 10;
    worksheet.pageSetup = {
      paperSize: 9,
      orientation: 'landscape',
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
      printArea: 'A1:B5',
      printTitlesRow: '1:2',
    };
    worksheet.getCell('A1').value = 'P1';
    worksheet.getCell('A3').value = 'P1';
    worksheet.getCell('A3').font = { bold: true };
    worksheet.getCell('A4').value = 'P2';
    worksheet.getCell('A5').value = 'P1';
    worksheet.getCell('B3').value = 'P1';
    workbook.addWorksheet('Notes').getCell('A3').value = 'P1';
    const snapshot = workbook.addWorksheet('Original Assignments');
    snapshot.addRow(['Person ID', '2026-05-01']);
    snapshot.addRow(['P1', 'P1']);
    snapshot.addRow(['P2', 'OFF']);
    workbook.addWorksheet('Version').getCell('A1').value = 'v0.2.0-1462-g90212328';
    const inputBuffer = await workbook.xlsx.writeBuffer();
    const inputBytes = Uint8Array.from(inputBuffer as unknown as ArrayLike<number>);

    const outputBlob = await restorePeopleIdsInXlsx(
      new Blob([inputBytes.buffer]),
      new Map([
        ['P1', '陳小華測試姓名'],
        ['P2', 'Bob'],
      ]),
      2,
      [0]
    );
    const outputWorkbook = new ExcelJS.Workbook();
    await outputWorkbook.xlsx.load(
      await outputBlob.arrayBuffer() as unknown as Parameters<typeof outputWorkbook.xlsx.load>[0]
    );
    const outputWorksheet = outputWorkbook.getWorksheet('Schedule')!;

    expect(outputWorksheet.getCell('A1').value).toBe('P1');
    expect(outputWorksheet.getCell('A3').value).toBe('陳小華測試姓名');
    expect(outputWorksheet.getCell('A3').font.bold).toBe(true);
    expect(outputWorksheet.getCell('A4').value).toBe('Bob');
    expect(outputWorksheet.getCell('A5').value).toBe('P1');
    expect(outputWorksheet.getCell('B3').value).toBe('P1');
    expect(outputWorksheet.getColumn(1).width).toBeGreaterThanOrEqual(16);
    expect(outputWorksheet.pageSetup).toMatchObject(worksheet.pageSetup);
    expect(outputWorkbook.getWorksheet('Notes')!.getCell('A3').value).toBe('P1');
    const outputSnapshot = outputWorkbook.getWorksheet('Original Assignments')!;
    expect(outputSnapshot.getCell('A1').value).toBe('Person ID');
    expect(outputSnapshot.getCell('A2').value).toBe('陳小華測試姓名');
    expect(outputSnapshot.getCell('A3').value).toBe('Bob');
    expect(outputSnapshot.getCell('B2').value).toBe('P1');
    expect(outputSnapshot.getCell('B3').value).toBe('OFF');
    expect(outputWorkbook.getWorksheet('Version')!.getCell('A1').value).toBe('v0.2.0-1462-g90212328');
  });

  it('restores description placeholders in the legend and Request Review', async () => {
    const workbook = new ExcelJS.Workbook();
    const worksheet = workbook.addWorksheet('Schedule');
    worksheet.getCell('A3').value = 'P1';
    worksheet.getCell('A6').value = '\u20631\u2063';
    worksheet.getCell('A7').value = 'Shift request';
    const review = workbook.addWorksheet('Request Review');
    review.addRow(['Cell', 'Person', 'Date', 'Description']);
    review.addRow(['B3', 'P1', '2026-05-01', '\u20632\u2063']);
    const inputBytes = Uint8Array.from(await workbook.xlsx.writeBuffer() as unknown as ArrayLike<number>);

    const outputBlob = await restorePeopleIdsInXlsx(
      new Blob([inputBytes.buffer]), new Map([['P1', 'Alice']]), 1, [0],
      new Map([['\u20631\u2063', 'Vacation request'], ['\u20632\u2063', '=Wedding']]),
    );
    const output = new ExcelJS.Workbook();
    await output.xlsx.load(await outputBlob.arrayBuffer() as unknown as Parameters<typeof output.xlsx.load>[0]);
    expect(output.getWorksheet('Schedule')!.getCell('A6').value).toBe('Vacation request');
    expect(output.getWorksheet('Schedule')!.getCell('A7').value).toBe('Shift request');
    // The restored text stays text, even when it looks like a formula.
    expect(output.getWorksheet('Request Review')!.getCell('D2').value).toBe('=Wedding');
    expect(output.getWorksheet('Request Review')!.getCell('B2').value).toBe('Alice');
  });

  it('caches restored names in Request Review formulas that repeat a restored cell', async () => {
    const workbook = new ExcelJS.Workbook();
    const worksheet = workbook.addWorksheet('Schedule');
    worksheet.getCell('A1').value = 'P1';
    worksheet.getCell('A3').value = 'P1';
    worksheet.getCell('B3').value = 'D';
    const review = workbook.addWorksheet('Request Review');
    review.getCell('B2').value = { formula: "'Schedule'!A3&\"\"", result: 'P1' };
    review.getCell('B3').value = { formula: "'Schedule'!A1&\"\"", result: 'P1' };
    review.getCell('B4').value = { formula: "LOWER('Schedule'!A3)", result: 'p1' };
    review.getCell('H2').value = { formula: "'Schedule'!B3&\"\"", result: 'D' };
    const inputBytes = Uint8Array.from(await workbook.xlsx.writeBuffer() as unknown as ArrayLike<number>);

    const outputBlob = await restorePeopleIdsInXlsx(new Blob([inputBytes.buffer]), new Map([['P1', 'Alice']]), 1, [0]);
    const outputWorkbook = new ExcelJS.Workbook();
    await outputWorkbook.xlsx.load(
      await outputBlob.arrayBuffer() as unknown as Parameters<typeof outputWorkbook.xlsx.load>[0]
    );
    const outputReview = outputWorkbook.getWorksheet('Request Review')!;

    expect(outputWorkbook.getWorksheet('Schedule')!.getCell('A3').value).toBe('Alice');
    expect(outputReview.getCell('B2').value).toEqual({ formula: "'Schedule'!A3&\"\"", result: 'Alice' });
    expect(outputReview.getCell('B3').value).toEqual({ formula: "'Schedule'!A1&\"\"", result: 'P1' });
    expect(outputReview.getCell('B4').value).toEqual({ formula: "LOWER('Schedule'!A3)", result: 'p1' });
    expect(outputReview.getCell('H2').value).toEqual({ formula: "'Schedule'!B3&\"\"", result: 'D' });
  });

  it('restores literal review names when Schedule has no person ID column', async () => {
    const workbook = new ExcelJS.Workbook();
    workbook.addWorksheet('Schedule').getCell('A3').value = 'P1';
    workbook.addWorksheet('Original Assignments').addRows([['Person ID', 1], ['P1', 'D']]);
    const review = workbook.addWorksheet('Request Review');
    review.addRows([['Cell', 'Person', 'Date', 'Description'], ['A3', 'P1', '2026-05-01', 'P1']]);
    workbook.addWorksheet('Row Count Review').addRows([['Cell', 'Date'], ['C5', '2026-05-01']]);
    workbook.addWorksheet('Column Count Review').addRows([['Cell', 'Person'], ['C3', 'P1']]);
    const inputBytes = Uint8Array.from(await workbook.xlsx.writeBuffer() as unknown as ArrayLike<number>);

    const identities = new Map([['P1', 'Alice'], ['2026-05-01', 'Bob']]);
    const outputBlob = await restorePeopleIdsInXlsx(new Blob([inputBytes.buffer]), identities, 1, []);
    const output = new ExcelJS.Workbook();
    await output.xlsx.load(await outputBlob.arrayBuffer() as unknown as Parameters<typeof output.xlsx.load>[0]);

    expect(output.getWorksheet('Schedule')!.getCell('A3').value).toBe('P1');
    expect(output.getWorksheet('Original Assignments')!.getCell('A2').value).toBe('Alice');
    expect(output.getWorksheet('Request Review')!.getCell('B2').value).toBe('Alice');
    expect(output.getWorksheet('Request Review')!.getCell('D2').value).toBe('P1');
    expect(output.getWorksheet('Row Count Review')!.getCell('B2').value).toBe('2026-05-01');
    expect(output.getWorksheet('Column Count Review')!.getCell('B2').value).toBe('Alice');
  });

  it('restores the People block at its named first row and leaves other rows unchanged', async () => {
    const workbook = new ExcelJS.Workbook();
    const worksheet = workbook.addWorksheet('Schedule', {
      views: [{ state: 'frozen', xSplit: 1, ySplit: 1 }],
      pageSetup: { printTitlesRow: '3:4' },
    });
    // A count above the headers and an empty row between the headers and the people.
    const cells = ['A1', 'A2', 'A5', 'A6', 'A7'];
    for (const cell of cells) worksheet.getCell(cell).value = 'P1';
    const zip = await JSZip.loadAsync(await workbook.xlsx.writeBuffer());
    const path = 'xl/workbook.xml';
    const xml = await zip.file(path)!.async('string');
    const peopleName = '<definedName name="RosterPeople" localSheetId="0" hidden="1">Schedule!$A$6</definedName>';
    zip.file(path, xml.replace('</definedNames>', peopleName + '</definedNames>'));
    const input = await zip.generateAsync({ type: 'blob' });
    const restored = await restorePeopleIdsInXlsx(input, new Map([['P1', 'Alice']]), 1, [0]);
    const output = new ExcelJS.Workbook();
    await output.xlsx.load(await restored.arrayBuffer() as unknown as Parameters<typeof output.xlsx.load>[0]);
    const sheet = output.getWorksheet('Schedule')!;
    expect(cells.map(cell => sheet.getCell(cell).value)).toEqual(['P1', 'P1', 'P1', 'Alice', 'P1']);
  });

  it('restores people IDs in every listed person ID column of the schedule worksheet', async () => {
    const workbook = new ExcelJS.Workbook();
    const worksheet = workbook.addWorksheet('Schedule');
    worksheet.pageSetup = { fitToPage: true };
    worksheet.getColumn(2).width = 10;
    worksheet.getColumn(28).width = 10;
    worksheet.getRow(3).values = ['P1', 'P1'];
    worksheet.getCell('AB3').value = 'P1';
    const inputBuffer = await workbook.xlsx.writeBuffer();
    const inputBytes = Uint8Array.from(inputBuffer as unknown as ArrayLike<number>);

    // Column A holds a people display value that equals an anonymized ID.
    const outputBlob = await restorePeopleIdsInXlsx(new Blob([inputBytes.buffer]), new Map([['P1', '陳小華測試姓名']]), 1, [1, 27]);
    const output = new ExcelJS.Workbook();
    await output.xlsx.load(await outputBlob.arrayBuffer() as unknown as Parameters<typeof output.xlsx.load>[0]);
    const outputWorksheet = output.getWorksheet('Schedule')!;
    expect(['A3', 'B3', 'AB3'].map(cell => outputWorksheet.getCell(cell).value)).toEqual(['P1', '陳小華測試姓名', '陳小華測試姓名']);
    expect(outputWorksheet.getColumn(2).width).toBeGreaterThanOrEqual(16);
    expect(outputWorksheet.getColumn(28).width).toBeGreaterThanOrEqual(16);
  });

  it('keeps print definitions, worksheet property order and array counts when restoring inline names', async () => {
    const workbook = new ExcelJS.Workbook();
    workbook.addWorksheet('Schedule');
    const notes = workbook.addWorksheet('Notes');
    notes.getCell('A1').value = 'Request notes';
    notes.autoFilter = 'A1:C1';
    const inputBuffer = await workbook.xlsx.writeBuffer();
    const original = await JSZip.loadAsync(inputBuffer);
    const schedulePart = 'xl/worksheets/sheet1.xml';
    const namespace = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
    const sheetProperties = '<sheetPr><outlinePr summaryBelow="1" /><pageSetUpPr fitToPage="1" /></sheetPr>';
    original.file(schedulePart, `
      <worksheet xmlns="${namespace}">
        ${sheetProperties}
        <cols><col min="1" max="1" width="10" customWidth="1" /><col min="2" max="2" width="4.5" /></cols>
        <sheetData><row r="3">
          <c r="A3" t="inlineStr"><is><t>P1</t></is></c>
          <c r="B3" t="inlineStr"><is><t>D</t></is></c>
          <c r="D3"><f t="array" ref="D3">SUMPRODUCT(--ISTEXT(B3:C3),--IFERROR(EXACT(B3:C3,"D"),FALSE))</f><v>1</v></c>
        </row></sheetData>
        <pageMargins left="0.197" right="0.197" top="0.197" bottom="0.197" header="0.5" footer="0.5" />
        <pageSetup paperSize="9" orientation="landscape" fitToWidth="1" fitToHeight="0" />
      </worksheet>`);
    const workbookPart = 'xl/workbook.xml';
    const workbookXml = (await original.file(workbookPart)!.async('string')).replace(
      '<calcPr',
      `<definedNames>
        <definedName name="_xlnm.Print_Titles" localSheetId="0">'Schedule'!$1:$2</definedName>
        <definedName name="_xlnm.Print_Area" localSheetId="0">'Schedule'!$A$1:$AF$5</definedName>
        <definedName name="_xlnm._FilterDatabase" localSheetId="1" hidden="1">'Notes'!$A$1:$C$1</definedName>
      </definedNames><calcPr`
    );
    original.file(workbookPart, workbookXml);
    const blob = new Blob([await original.generateAsync({ type: 'arraybuffer' })]);

    const restored = await restorePeopleIdsInXlsx(blob, new Map([['P1', ' =林<&>_x0008_\r\b ']]), 1, [0]);
    const output = await JSZip.loadAsync(await restored.arrayBuffer());
    const xml = await output.file(schedulePart)!.async('string');
    const sheet = new DOMParser().parseFromString(xml, 'application/xml');
    expect(Array.from(sheet.querySelector('sheetPr')!.children, child => child.localName))
      .toEqual(['outlinePr', 'pageSetUpPr']);
    expect(Object.keys(output.files).filter(path => !output.files[path].dir).sort())
      .toEqual(Object.keys(original.files).filter(path => !original.files[path].dir).sort());
    for (const [path, file] of Object.entries(original.files)) {
      if (!file.dir && path !== schedulePart) {
        expect(await output.file(path)?.async('uint8array'), path).toEqual(await file.async('uint8array'));
      }
    }

    expect(sheet.querySelector('pageSetup')?.getAttribute('fitToHeight')).toBe('0');
    expect(sheet.querySelector('pageMargins')?.getAttribute('left')).toBe('0.197');
    expect(sheet.querySelector('col[min="2"]')?.getAttribute('width')).toBe('4.5');
    const countFormula = sheet.querySelector('c[r="D3"] f');
    expect(countFormula?.getAttribute('t')).toBe('array');
    expect(sheet.querySelector('c[r="D3"] v')?.textContent).toBe('1');
    expect(countFormula?.getAttribute('ref')).toBe('D3');
    expect(countFormula?.textContent).toBe('SUMPRODUCT(--ISTEXT(B3:C3),--IFERROR(EXACT(B3:C3,"D"),FALSE))');
    const cell = sheet.querySelector('c[r="A3"]');
    expect(cell?.getAttribute('t')).toBe('inlineStr');
    expect(cell?.querySelector('f')).toBeNull();
    expect(cell?.querySelector('t')?.getAttribute('xml:space')).toBe('preserve');
    expect(cell?.querySelector('t')?.textContent).toBe(' =林<&>_x005F_x0008__x000D__x0008_ ');
  });
});
