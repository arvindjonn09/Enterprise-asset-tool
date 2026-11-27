"use client";

import { useEffect, useRef, useState } from "react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import "./help-resources.css";

export function PdfViewer({ id }: { id: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [document, setDocument] = useState<PDFDocumentProxy | null>(null);
  const [page, setPage] = useState(1);
  const [error, setError] = useState("");
  const [rendered, setRendered] = useState(false);
  useEffect(() => {
    let disposed = false;
    let task: ReturnType<typeof import("pdfjs-dist").getDocument> | undefined;
    void import("pdfjs-dist").then(pdf => {
      if (disposed) return;
      pdf.GlobalWorkerOptions.workerSrc = "/vendor/pdfjs/pdf.worker.min.mjs";
      task = pdf.getDocument({ url: `/api/help-resources/files/${encodeURIComponent(id)}`, enableXfa: false, useWasm: false, cMapUrl: "/vendor/pdfjs/cmaps/", cMapPacked: true, standardFontDataUrl: "/vendor/pdfjs/standard_fonts/" });
      return task.promise.then(value => { if (!disposed) setDocument(value); });
    }).catch(cause => { if (!disposed) setError(cause instanceof Error ? cause.message : "Unable to preview this PDF."); });
    return () => { disposed = true; void task?.destroy(); };
  }, [id]);
  useEffect(() => {
    if (!document || !canvas.current) return;
    let disposed = false;
    let render: ReturnType<Awaited<ReturnType<PDFDocumentProxy["getPage"]>>["render"]> | undefined;
    void document.getPage(page).then(value => {
      if (disposed || !canvas.current) return;
      const viewport = value.getViewport({ scale: 1.4 });
      const context = canvas.current.getContext("2d");
      if (!context) throw new Error("PDF canvas is unavailable.");
      canvas.current.width = viewport.width; canvas.current.height = viewport.height;
      render = value.render({ canvas: canvas.current, canvasContext: context, viewport });
      return render.promise.then(() => { if (!disposed) setRendered(true); });
    }).catch(cause => { if (!disposed) setError(cause instanceof Error ? cause.message : "Unable to render this page."); });
    return () => { disposed = true; render?.cancel(); };
  }, [document, page]);
  return <main className="help-pdf-viewer">
    <nav aria-label="PDF pages"><button disabled={!document || page === 1} onClick={() => { setRendered(false); setPage(page - 1); }}>Previous page</button><span>{document ? `Page ${page} of ${document.numPages}` : "Loading PDF…"}</span><button disabled={!document || page === document.numPages} onClick={() => { setRendered(false); setPage(page + 1); }}>Next page</button></nav>
    {error && <p role="alert">{error} Use the document download link.</p>}
    <canvas ref={canvas} aria-label={`PDF page ${page}`} data-rendered={rendered} />
    <p className="help-muted">Visual preview. Download the original document for accessible text.</p>
  </main>;
}
