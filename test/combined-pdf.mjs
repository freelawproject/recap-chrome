import assert from 'node:assert/strict';
import test from 'node:test';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import 'pdfjs-dist/legacy/build/pdf.mjs';
import { splitCombinedPdf } from '../src/assets/js/combined-pdf.mjs';

const receipts = ['146', '146-1'].map(number => ({
  number,
  docket: '6:24-cv-00197-CRW',
}));

async function fixture(omitHeader = false) {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  for (const [index, receipt] of receipts.entries()) {
    const count = index ? 2 : 4;
    for (let page = 1; page <= count; page++) {
      const sheet = pdf.addPage([612, 792]);
      if (omitHeader && index && page === 2) continue;
      sheet.drawText(
        `Case ${receipt.docket} Document ${receipt.number} Filed 11/02/26 Page ${page} of ${count}`,
        { font, size: 10, x: 30, y: 755 }
      );
    }
  }
  return new Blob([await pdf.save()]);
}

test('splits a district filing and its attachment by header', async () => {
  const parts = await splitCombinedPdf(await fixture(), 'txwd', receipts);
  assert.deepEqual(parts.map(part => part.receipt.number), ['146', '146-1']);
  const counts = await Promise.all(parts.map(async part =>
    (await PDFDocument.load(await part.blob.arrayBuffer())).getPageCount()
  ));
  assert.deepEqual(counts, [4, 2]);
});

test('checks only range boundaries against multiple stamps and rejects reversed order', async () => {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const selected = receipts.map((r, i) => ({ ...r, pageCount: i ? 2 : 4 }));
  for (const receipt of selected) {
    for (let page = 1; page <= receipt.pageCount; page++) {
      const sheet = pdf.addPage([601 + pdf.getPageCount(), 792]);
      if (page !== 1 && page !== receipt.pageCount) continue;
      const stamps = [
        'Case 1:20-cv-123 Document 5 Filed 01/02/20 Page 1 of 3',
        `Case ${receipt.docket} Document ${receipt.number} Filed 11/02/26 Page ${page} of ${receipt.pageCount}`,
        'Case 2:21-cv-234 Document 6 Filed 02/03/21 Page 2 of 5',
      ];
      stamps.forEach((text, i) => sheet.drawText(text, { font, size: 10, x: 30, y: 765 - i * 5 }));
    }
  }
  const blob = new Blob([await pdf.save()]);
  const parts = await splitCombinedPdf(blob, 'txwd', selected);
  const widths = await Promise.all(parts.map(async part => {
    const document = await PDFDocument.load(await part.blob.arrayBuffer());
    return document.getPages().map(page => page.getWidth());
  }));
  assert.deepEqual(widths, [[601, 602, 603, 604], [605, 606]]);
  const reversed = await PDFDocument.create();
  for (const page of await reversed.copyPages(pdf, [4, 5, 0, 1, 2, 3])) reversed.addPage(page);
  await assert.rejects(
    splitCombinedPdf(new Blob([await reversed.save()]), 'txwd', selected),
    /expected document range/
  );
  await assert.rejects(splitCombinedPdf(await fixture(true), 'txwd', selected), /Missing or ambiguous/);
  selected[1].pageCount = 1;
  await assert.rejects(splitCombinedPdf(blob, 'txwd', selected), /page count mismatch/);
});

test('rejects a combined download with a missing header', async () => {
  await assert.rejects(
    splitCombinedPdf(await fixture(true), 'txwd', receipts),
    /Missing or ambiguous PACER header/
  );
});
