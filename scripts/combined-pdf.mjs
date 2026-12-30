import { getDocument, VerbosityLevel } from 'pdfjs-dist/build/pdf.mjs';
import { WorkerMessageHandler } from 'pdfjs-dist/build/pdf.worker.mjs';
import { PDFDocument } from 'pdf-lib';

// Use PDF.js's in-process worker in the extension's isolated world. This
// avoids loading a worker from PACER or depending on the site's CSP.
globalThis.pdfjsWorker = { WorkerMessageHandler };

const header = /^USCA(\d+|DC|FC)\s+Case:\s*(\S+)\s+Document:\s*(\d+(?:-\d+)?)\s+Date Filed:\s*(\d{1,2}\/\d{1,2}\/\d{4})\s+Page:\s*(\d+)\s+of\s+(\d+)$/i;
const fourthCircuitHeader = /^USCA(4)\s+Appeal:\s*(\S+)\s+Doc:\s*(\d+(?:-\d+)?)\s+Filed:\s*(\d{1,2}\/\d{1,2}\/\d{4})\s+Pg:\s*(\d+)\s+of\s+(\d+)\s+Total Pages:\s*\(?(\d+)\s+of\s+(\d+)\)?$/i;
const districtHeader = /^Case\s+(\S+)\s+Document\s+(\d+(?:-\d+)?)\s+Filed\s+(\d{1,2}\/\d{1,2}\/\d{2,4})\s+Page\s+(\d+)\s+of\s+(\d+)$/i;

async function readHeader(page, appellate) {
  const { items } = await page.getTextContent();
  const [, , , top] = page.view;
  const lines = new Map();
  for (const item of items) {
    if (!item.str || !item.transform) continue;
    const y = Math.round(item.transform[5]);
    if (top - y < 0 || top - y > 72) continue;
    if (!lines.has(y)) lines.set(y, []);
    lines.get(y).push(item);
  }
  const matches = [];
  for (const line of lines.values()) {
    const text = line.sort((a, b) => a.transform[4] - b.transform[4])
      .map(item => item.str).join(' ').trim();
    const match = appellate ? header.exec(text) || fourthCircuitHeader.exec(text)
      : districtHeader.exec(text);
    if (match && !appellate) match.splice(1, 0, null);
    if (match) matches.push(match);
  }
  if (matches.length !== 1) throw new Error('Missing or ambiguous PACER header');
  return matches[0];
}

export async function splitCombinedPdf(blob, court, receipts) {
  const bytes = await blob.arrayBuffer();
  // PDF.js may transfer ownership of its buffer.
  // The in-process worker is intentional. Report parsing failures through
  // the rejected task instead of emitting PDF.js worker setup warnings.
  const task = getDocument({
    data: bytes.slice(0), stopAtErrors: true, verbosity: VerbosityLevel.ERRORS,
  });
  const groups = new Map();
  const appellate = /^ca(?:\d+|dc|fc)$/.test(court);
  try {
    const pdf = await task.promise;
    for (let i = 0; i < pdf.numPages; i++) {
      const page = await pdf.getPage(i + 1);
      const [, circuit, docket, number, date, current, total, combinedPage, combinedTotal] =
        await readHeader(page, appellate);
      page.cleanup();
      if (combinedPage && (Number(combinedPage) !== i + 1 || Number(combinedTotal) !== pdf.numPages)) {
        throw new Error('Inconsistent combined page sequence');
      }
      const receipt = receipts.find(r => r.number === number && r.docket === docket);
      if (!receipt || (appellate && court !== 'ca' + circuit.toLowerCase())) {
        throw new Error('PACER header does not match the receipt');
      }
      if (!groups.has(receipt)) groups.set(receipt, { date, total, pages: [] });
      const group = groups.get(receipt);
      if (group.total !== total || group.date !== date || Number(current) !== group.pages.length + 1) {
        throw new Error('Inconsistent PACER page sequence');
      }
      group.pages.push(i);
    }
  } finally {
    await task.destroy();
  }
  if (groups.size !== receipts.length ||
      [...groups.values()].some(group => group.pages.length !== Number(group.total))) {
    throw new Error('Incomplete combined PDF');
  }
  const source = await PDFDocument.load(bytes);
  const parts = [];
  for (const [receipt, group] of groups) {
    const document = await PDFDocument.create();
    const pages = await document.copyPages(source, group.pages);
    for (const page of pages) document.addPage(page);
    parts.push({ receipt, blob: new Blob([await document.save()], { type: 'application/pdf' }) });
  }
  return parts;
}
