import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import {
  getDocument,
  OPS,
  type PDFDocumentProxy,
  type PDFPageProxy,
} from 'pdfjs-dist/legacy/build/pdf.mjs';
import type { TextBox } from '@tce/shared';

/** pdfjs-dist's package folder, for its bundled fonts, CMaps and wasm decoders. */
const PDFJS_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.resolve('pdfjs-dist/legacy/build/pdf.mjs'))),
  '../..',
);

/** Fewer than this many non-whitespace characters, plus images, means a scanned page. */
export const SCANNED_TEXT_THRESHOLD = 25;

/** Rendered page images are capped at this width (px) to bound vision-model input. */
export const RENDER_MAX_WIDTH = 1600;

const IMAGE_OPS = new Set<number>([
  OPS.paintImageXObject,
  OPS.paintInlineImageXObject,
  OPS.paintInlineImageXObjectGroup,
  OPS.paintImageXObjectRepeat,
]);

export interface OpenedPdf {
  doc: PDFDocumentProxy;
  close(): Promise<void>;
}

/**
 * Opens a PDF from disk. pdf.js streams the file lazily, so a 200 MB catalog does not have
 * to fit in memory. pdf.js 5+ never compiles font programs with `new Function`, so nothing
 * from a source is executed; JavaScript actions embedded in PDFs are ignored by default.
 */
export async function openPdf(filePath: string): Promise<OpenedPdf> {
  const task = getDocument({
    url: filePath,
    standardFontDataUrl: `${PDFJS_DIR}/standard_fonts/`,
    cMapUrl: `${PDFJS_DIR}/cmaps/`,
    cMapPacked: true,
    wasmUrl: `${PDFJS_DIR}/wasm/`,
    useSystemFonts: false,
    verbosity: 0,
  });
  const doc = await task.promise;
  return {
    doc,
    close: async () => {
      await task.destroy();
    },
  };
}

/** Page count of a PDF, which also proves pdf.js can parse it. */
export async function getPdfPageCount(filePath: string): Promise<number> {
  const pdf = await openPdf(filePath);
  try {
    return pdf.doc.numPages;
  } finally {
    await pdf.close();
  }
}

/** True when the file starts with a PDF header (within the 1 KB the spec allows). */
export async function isPdfFile(filePath: string): Promise<boolean> {
  const handle = await fsp.open(filePath, 'r');
  try {
    const buf = Buffer.alloc(1024);
    const { bytesRead } = await handle.read(buf, 0, buf.length, 0);
    return buf.subarray(0, bytesRead).includes('%PDF-');
  } finally {
    await handle.close();
  }
}

export function sha256File(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256');
    fs.createReadStream(filePath)
      .on('data', (chunk) => hash.update(chunk))
      .on('error', reject)
      .on('end', () => resolve(hash.digest('hex')));
  });
}

export interface ExtractedPage {
  pageNumber: number;
  width: number;
  height: number;
  text: string;
  items: TextBox[];
  charCount: number;
  hasImages: boolean;
  isScanned: boolean;
}

function round(n: number): number {
  return Math.round(n * 10) / 10;
}

/** Applies a pdf.js 2×3 affine matrix [a, b, c, d, e, f] to a point. */
function toViewport(m: number[], x: number, y: number): [number, number] {
  const [a = 1, b = 0, c = 0, d = 1, e = 0, f = 0] = m;
  return [a * x + c * y + e, b * x + d * y + f];
}

/**
 * Extracts a page's text with the position of every text run. Positions are in PDF points
 * with the origin at the top-left of the rotated page, which is what the viewer draws in.
 */
export async function extractPage(
  doc: PDFDocumentProxy,
  pageNumber: number,
): Promise<ExtractedPage> {
  const page = await doc.getPage(pageNumber);
  try {
    const viewport = page.getViewport({ scale: 1 });
    const content = await page.getTextContent();
    const items: TextBox[] = [];
    let text = '';
    for (const item of content.items) {
      if (!('str' in item)) continue; // marked-content markers carry no text
      const str = item.str;
      if (str.length > 0) {
        const [, , , , tx = 0, ty = 0] = item.transform as number[];
        // Corners in user space (origin bottom-left, y up) → viewport space (top-left, y down).
        const [x1, y1] = toViewport(viewport.transform as number[], tx, ty);
        const [x2, y2] = toViewport(
          viewport.transform as number[],
          tx + item.width,
          ty + item.height,
        );
        items.push({
          str,
          x: round(Math.min(x1, x2)),
          y: round(Math.min(y1, y2)),
          w: round(Math.abs(x2 - x1)),
          h: round(Math.abs(y2 - y1)),
        });
        text += str;
      }
      if (item.hasEOL) text += '\n';
    }
    const charCount = text.replace(/\s/g, '').length;
    let hasImages = false;
    if (charCount < SCANNED_TEXT_THRESHOLD) {
      hasImages = await pageHasImages(page);
    }
    return {
      pageNumber,
      width: round(viewport.width),
      height: round(viewport.height),
      text,
      items,
      charCount,
      hasImages,
      isScanned: charCount < SCANNED_TEXT_THRESHOLD && hasImages,
    };
  } finally {
    page.cleanup();
  }
}

async function pageHasImages(page: PDFPageProxy): Promise<boolean> {
  const ops = await page.getOperatorList();
  return ops.fnArray.some((fn) => IMAGE_OPS.has(fn));
}

interface CanvasLike {
  toBuffer(mime: 'image/png'): Buffer;
}
interface CanvasFactoryLike {
  create(width: number, height: number): { canvas: CanvasLike; context: unknown };
  destroy(canvasAndContext: { canvas: CanvasLike; context: unknown }): void;
}

/** Renders a page to a PNG (via @napi-rs/canvas) for vision extraction and the viewer. */
export async function renderPageToPng(
  doc: PDFDocumentProxy,
  pageNumber: number,
  maxWidth = RENDER_MAX_WIDTH,
): Promise<Buffer> {
  const page = await doc.getPage(pageNumber);
  try {
    const base = page.getViewport({ scale: 1 });
    const scale = Math.min(2, maxWidth / base.width);
    const viewport = page.getViewport({ scale });
    const factory = (doc as unknown as { canvasFactory: CanvasFactoryLike }).canvasFactory;
    const target = factory.create(Math.ceil(viewport.width), Math.ceil(viewport.height));
    try {
      // pdf.js 6 takes the canvas itself; @napi-rs/canvas's is not an HTMLCanvasElement by type.
      const params = { canvas: target.canvas, viewport } as unknown as Parameters<
        PDFPageProxy['render']
      >[0];
      await page.render(params).promise;
      return target.canvas.toBuffer('image/png');
    } finally {
      factory.destroy(target);
    }
  } finally {
    page.cleanup();
  }
}
