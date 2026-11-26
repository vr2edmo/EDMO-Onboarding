import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  extractPage,
  getPdfPageCount,
  isPdfFile,
  openPdf,
  renderPageToPng,
  sha256File,
} from './pdf.js';
import {
  makeBlankPdf,
  makeMixedPdf,
  makeScannedPdf,
  makeTextPdf,
} from '../../test/fixtures/pdf.js';

let dir: string;
const file = (name: string) => path.join(dir, name);

beforeAll(async () => {
  dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'tce-pdf-'));
  await fsp.writeFile(
    file('text.pdf'),
    await makeTextPdf([['ENGL 1301 Composition I', '3 Credit Hours'], ['Second page line']]),
  );
  await fsp.writeFile(file('scanned.pdf'), await makeScannedPdf(2));
  await fsp.writeFile(file('mixed.pdf'), await makeMixedPdf());
  await fsp.writeFile(file('blank.pdf'), await makeBlankPdf());
  await fsp.writeFile(file('notes.txt'), 'this is not a pdf');
});

afterAll(async () => {
  await fsp.rm(dir, { recursive: true, force: true });
});

describe('file checks', () => {
  it('recognises a PDF by its header', async () => {
    expect(await isPdfFile(file('text.pdf'))).toBe(true);
    expect(await isPdfFile(file('notes.txt'))).toBe(false);
  });

  it('counts pages and hashes files', async () => {
    expect(await getPdfPageCount(file('text.pdf'))).toBe(2);
    expect(await getPdfPageCount(file('scanned.pdf'))).toBe(2);
    await expect(getPdfPageCount(file('notes.txt'))).rejects.toThrow();
    expect(await sha256File(file('text.pdf'))).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('extractPage', () => {
  it('returns text with top-left positions for a text page', async () => {
    const pdf = await openPdf(file('text.pdf'));
    try {
      const page = await extractPage(pdf.doc, 1);
      expect(page.isScanned).toBe(false);
      expect(page.text).toContain('ENGL 1301 Composition I');
      expect(page.text).toContain('3 Credit Hours');
      expect(page.width).toBe(612);
      expect(page.height).toBe(792);
      expect(page.charCount).toBeGreaterThan(20);
      const first = page.items.find((i) => i.str.includes('ENGL'));
      expect(first).toBeDefined();
      // Drawn at x=72, baseline y=720 from the bottom → about 60 points from the top.
      expect(first!.x).toBeCloseTo(72, 0);
      expect(first!.y).toBeGreaterThan(55);
      expect(first!.y).toBeLessThan(72);
      expect(first!.w).toBeGreaterThan(50);
      expect(first!.h).toBeGreaterThan(5);
      const second = await extractPage(pdf.doc, 2);
      expect(second.text).toContain('Second page line');
    } finally {
      await pdf.close();
    }
  });

  it('marks image-only pages as scanned, but not blank pages', async () => {
    const scanned = await openPdf(file('scanned.pdf'));
    try {
      const page = await extractPage(scanned.doc, 1);
      expect(page.charCount).toBe(0);
      expect(page.hasImages).toBe(true);
      expect(page.isScanned).toBe(true);
    } finally {
      await scanned.close();
    }
    const blank = await openPdf(file('blank.pdf'));
    try {
      const page = await extractPage(blank.doc, 1);
      expect(page.charCount).toBe(0);
      expect(page.hasImages).toBe(false);
      expect(page.isScanned).toBe(false);
    } finally {
      await blank.close();
    }
  });

  it('handles mixed PDFs page by page', async () => {
    const pdf = await openPdf(file('mixed.pdf'));
    try {
      const flags = [];
      for (let n = 1; n <= pdf.doc.numPages; n++)
        flags.push((await extractPage(pdf.doc, n)).isScanned);
      expect(flags).toEqual([false, true, false]);
    } finally {
      await pdf.close();
    }
  });
});

describe('renderPageToPng', () => {
  it('renders a page to a PNG no wider than the cap', async () => {
    const pdf = await openPdf(file('scanned.pdf'));
    try {
      const png = await renderPageToPng(pdf.doc, 1, 800);
      expect(png.subarray(0, 8)).toEqual(
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      );
      // IHDR width is the big-endian uint32 at byte 16.
      expect(png.readUInt32BE(16)).toBeLessThanOrEqual(800);
    } finally {
      await pdf.close();
    }
  });
});
