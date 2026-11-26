/**
 * Generated PDFs for tests. Nothing here resembles a real catalog: the pipeline must work on
 * any document, so fixtures only exercise mechanics (text positions, scanned detection).
 */
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { createCanvas } from '@napi-rs/canvas';

export const LETTER: [number, number] = [612, 792];

/** One page per entry; each entry's lines are drawn top to bottom. */
export async function makeTextPdf(pages: string[][]): Promise<Buffer> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (const lines of pages) {
    const page = doc.addPage(LETTER);
    lines.forEach((line, i) => {
      page.drawText(line, { x: 72, y: 720 - i * 18, size: 12, font });
    });
  }
  return Buffer.from(await doc.save());
}

/** A page image with the text painted as pixels, so there is no text layer to extract. */
function fakeScanPng(label: string): Buffer {
  const canvas = createCanvas(1224, 1584);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#222222';
  ctx.font = '48px sans-serif';
  ctx.fillText(label, 120, 200);
  return canvas.toBuffer('image/png');
}

/** Pages that contain only an image, like a photocopied catalog. */
export async function makeScannedPdf(pageCount: number): Promise<Buffer> {
  const doc = await PDFDocument.create();
  for (let i = 1; i <= pageCount; i++) {
    const png = await doc.embedPng(fakeScanPng(`Scanned page ${i}`));
    const page = doc.addPage(LETTER);
    page.drawImage(png, { x: 0, y: 0, width: LETTER[0], height: LETTER[1] });
  }
  return Buffer.from(await doc.save());
}

/** Text page, scanned page, text page. */
export async function makeMixedPdf(): Promise<Buffer> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  doc.addPage(LETTER).drawText('First page has text', { x: 72, y: 720, size: 12, font });
  const png = await doc.embedPng(fakeScanPng('Middle page is scanned'));
  doc.addPage(LETTER).drawImage(png, { x: 0, y: 0, width: LETTER[0], height: LETTER[1] });
  doc.addPage(LETTER).drawText('Third page has text', { x: 72, y: 720, size: 12, font });
  return Buffer.from(await doc.save());
}

/** A page with neither text nor images: blank, not scanned. */
export async function makeBlankPdf(): Promise<Buffer> {
  const doc = await PDFDocument.create();
  doc.addPage(LETTER);
  return Buffer.from(await doc.save());
}
