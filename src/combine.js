import { PDFDocument, PageSizes, degrees } from '../lib/pdf-lib.esm.min.js';

const [SHEET_HEIGHT, SHEET_WIDTH] = PageSizes.A4; // landscape
const MARGIN = 0; // points; the printer's own unprintable edge is left to "Fit to printable area"
const GAP = 8.4; // between the label and the receipt, about 3 mm
const LARGEST = 1.3; // small documents are enlarged up to this much

async function open(bytes, name) {
  try {
    return await PDFDocument.load(bytes);
  } catch (error) {
    throw new Error(/encrypted/i.test(error.message)
      ? `${name} е защитен с парола и не може да се обедини.`
      : `${name} не може да се прочете като PDF.`);
  }
}

/**
 * Finds the printed area of every page, by drawing the page and looking for
 * anything that is not white. Returns boxes in PDF coordinates, null for a blank page.
 */
async function printedAreas(bytes) {
  const pdfjs = await import('../lib/pdf.min.mjs');
  pdfjs.GlobalWorkerOptions.workerSrc = chrome.runtime.getURL('lib/pdf.worker.min.mjs');
  // pdf.js takes over the memory it is given, so it gets a copy.
  const task = pdfjs.getDocument({ data: bytes.slice(), isEvalSupported: false });
  const areas = [];
  try {
    const file = await task.promise;
    for (let number = 1; number <= file.numPages; number += 1) {
      const page = await file.getPage(number);
      const viewport = page.getViewport({ scale: 2 });
      const canvas = document.createElement('canvas');
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      const canvasContext = canvas.getContext('2d', { willReadFrequently: true });
      // "print" draws without waiting for screen frames, which a hidden page never gets.
      await page.render({ canvasContext, viewport, intent: 'print', annotationMode: 0 }).promise;

      const { data, width, height } = canvasContext.getImageData(0, 0, canvas.width, canvas.height);
      let left = width;
      let top = height;
      let right = -1;
      let bottom = -1;
      for (let y = 0; y < height; y += 1) {
        for (let x = 0; x < width; x += 1) {
          const i = (y * width + x) * 4;
          if (data[i] < 245 || data[i + 1] < 245 || data[i + 2] < 245) {
            if (x < left) left = x;
            if (x > right) right = x;
            if (y < top) top = y;
            if (y > bottom) bottom = y;
          }
        }
      }
      if (right < 0) {
        areas.push(null);
        continue;
      }
      const [x1, y1] = viewport.convertToPdfPoint(Math.max(0, left - 2), Math.max(0, top - 2));
      const [x2, y2] = viewport.convertToPdfPoint(Math.min(width, right + 3), Math.min(height, bottom + 3));
      areas.push({ left: Math.min(x1, x2), bottom: Math.min(y1, y2), right: Math.max(x1, x2), top: Math.max(y1, y2) });
    }
  } finally {
    await task.destroy();
  }
  return areas;
}

/** The pages of a document that have something on them, cropped to it and with their size as shown. */
async function croppedPages(output, bytes, name) {
  const pages = (await open(bytes, name)).getPages();
  const areas = await printedAreas(bytes);
  const cropped = [];
  for (const [index, page] of pages.entries()) {
    const area = areas[index];
    if (!area) continue;
    const turn = ((page.getRotation().angle % 360) + 360) % 360;
    const width = area.right - area.left;
    const height = area.top - area.bottom;
    const sideways = turn % 180 !== 0;
    cropped.push({
      content: await output.embedPage(page, area),
      turn,
      width: sideways ? height : width,
      height: sideways ? width : height,
    });
  }
  if (!cropped.length) throw new Error(`${name} е празен.`);
  return cropped;
}

function draw(sheet, { content, turn, width, height }, x, top, scale) {
  const y = top - height * scale;
  // Embedding ignores the page's own rotation, so it is applied around the corner
  // that ends up at the bottom left.
  sheet.drawPage(content, {
    x: x + (turn === 180 || turn === 270 ? width * scale : 0),
    y: y + (turn === 90 || turn === 180 ? height * scale : 0),
    xScale: scale,
    yScale: scale,
    rotate: degrees(-turn),
  });
}

/**
 * A4 landscape sheets with document 2 on the left and document 1 on the right.
 * Both are cropped to what is printed on them and share one scale, as large as
 * the sheet allows, so they keep their sizes relative to each other.
 */
export async function combineDocuments(doc1, doc2) {
  const output = await PDFDocument.create();
  const left = await croppedPages(output, doc2, 'Документ 2');
  const right = await croppedPages(output, doc1, 'Документ 1');
  for (let i = 0; i < Math.max(left.length, right.length); i += 1) {
    const parts = [left[i], right[i]].filter(Boolean);
    const gaps = GAP * (parts.length - 1);
    const width = parts.reduce((sum, part) => sum + part.width, 0);
    const height = Math.max(...parts.map((part) => part.height));
    const scale = Math.min(LARGEST, (SHEET_WIDTH - 2 * MARGIN - gaps) / width, (SHEET_HEIGHT - 2 * MARGIN) / height);

    const sheet = output.addPage([SHEET_WIDTH, SHEET_HEIGHT]);
    const top = SHEET_HEIGHT - MARGIN; // any height left over stays at the bottom
    let x = (SHEET_WIDTH - width * scale - gaps) / 2;
    for (const part of parts) {
      draw(sheet, part, x, top, scale);
      x += part.width * scale + GAP;
    }
  }
  return output.save();
}
