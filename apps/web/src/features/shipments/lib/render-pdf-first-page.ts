/**
 * Render the first page of a PDF onto a canvas (#4332)
 *
 * pdf.js and its worker are imported lazily, inside this function, so the
 * library never enters the main chunk: a surface that never shows a PDF label
 * never downloads it. Any failure (the import, a malformed file, a missing
 * canvas context) rejects, and the caller keeps its placeholder sheet.
 *
 * @module apps/web/src/features/shipments/lib
 */

/** Draws page 1 of `blob` onto `canvas`, scaled to `targetWidthPx` wide. */
export async function renderPdfFirstPage(
  blob: Blob,
  canvas: HTMLCanvasElement,
  targetWidthPx: number,
): Promise<void> {
  const [pdfjs, worker] = await Promise.all([
    import('pdfjs-dist'),
    import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
  ]);
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
  const data = new Uint8Array(await blob.arrayBuffer());
  const task = pdfjs.getDocument({ data });
  try {
    const doc = await task.promise;
    const page = await doc.getPage(1);
    const natural = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: targetWidthPx / natural.width });
    const context = canvas.getContext('2d');
    if (context === null) throw new Error('no 2d canvas context');
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    await page.render({ canvas, canvasContext: context, viewport }).promise;
  } finally {
    void task.destroy();
  }
}
