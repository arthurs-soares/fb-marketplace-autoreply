import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { parseKitAnuncioPdf, type ParsedKitPdf } from './kitAnuncioParser';

GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

interface PdfTextToken {
  str: string;
  x: number;
  y: number;
}

function reconstructPageLines(items: unknown[]): string {
  const tokens: PdfTextToken[] = [];
  for (const item of items) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as { str?: unknown; transform?: unknown };
    if (typeof rec.str !== 'string' || !rec.str.trim()) continue;
    const tf = Array.isArray(rec.transform) ? rec.transform : [];
    const x = typeof tf[4] === 'number' ? tf[4] : 0;
    const y = typeof tf[5] === 'number' ? tf[5] : 0;
    tokens.push({ str: rec.str, x, y });
  }

  // Ordena de cima para baixo (Y decrescente no PDF) e da esquerda para direita (X crescente)
  tokens.sort((a, b) => {
    if (Math.abs(b.y - a.y) > 3) return b.y - a.y;
    return a.x - b.x;
  });

  const lines: Array<{ y: number; parts: string[] }> = [];
  for (const tok of tokens) {
    const last = lines[lines.length - 1];
    if (last && Math.abs(last.y - tok.y) <= 3.5) {
      last.parts.push(tok.str);
    } else {
      lines.push({ y: tok.y, parts: [tok.str] });
    }
  }

  return lines.map((l) => l.parts.join(' ').replace(/\s+/g, ' ').trim()).join('\n');
}

export async function extractTextFromPdfBuffer(
  data: ArrayBuffer | Uint8Array
): Promise<{ text: string; pageCount: number }> {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  const loadingTask = getDocument({ data: bytes });
  const pdf = await loadingTask.promise;

  try {
    const pages: string[] = [];
    for (let pageNum = 1; pageNum <= pdf.numPages; pageNum++) {
      const page = await pdf.getPage(pageNum);
      const textContent = await page.getTextContent();
      pages.push(reconstructPageLines(textContent.items));
    }
    return {
      text: pages.join('\n\n'),
      pageCount: pdf.numPages,
    };
  } finally {
    await loadingTask.destroy();
  }
}

export async function importPdfFile(file: File): Promise<ParsedKitPdf> {
  if (!/\.pdf$/i.test(file.name) && file.type !== 'application/pdf') {
    throw new Error(`"${file.name}" não é um arquivo PDF válido.`);
  }
  const buffer = await file.arrayBuffer();
  const { text, pageCount } = await extractTextFromPdfBuffer(buffer);
  if (!text.trim()) {
    throw new Error(
      `Não foi possível extrair texto de "${file.name}" (o PDF pode ser apenas imagem escaneada).`
    );
  }
  return parseKitAnuncioPdf(text, file.name, pageCount);
}
