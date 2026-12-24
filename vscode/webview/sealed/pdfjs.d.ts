// (pdf.js's types have no part for its worker's half: draw.ts runs that itself)
declare module "pdfjs-dist/build/pdf.worker.mjs" {
  export const WorkerMessageHandler: unknown;
}
