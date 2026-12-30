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

test('rejects a combined download with a missing header', async () => {
  await assert.rejects(
    splitCombinedPdf(await fixture(true), 'txwd', receipts),
    /Missing or ambiguous PACER header/
  );
});
