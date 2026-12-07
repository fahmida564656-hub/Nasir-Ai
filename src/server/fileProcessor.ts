import path from 'node:path';
import { ThinkingLevel } from '@google/genai';
import JSZip from 'jszip';
import mammoth from 'mammoth';
import * as XLSX from 'xlsx';
import { ai, executeWithModelFallback, hasGeminiKey } from './geminiClients';

export interface AnalyzedFileResult {
  extractedText: string;
  extractedSummary: string;
  mimeType: string;
  pageOrSlideCount?: number;
  modelUsed: string;
}

function decodeXmlEntities(str: string): string {
  return str
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

async function extractPptxText(buffer: Buffer): Promise<{ text: string; slides: number }> {
  const zip = await JSZip.loadAsync(buffer);
  const slideFiles = Object.keys(zip.files)
    .filter((name) => /^ppt\/slides\/slide\d+\.xml$/i.test(name))
    .sort((a, b) => {
      const na = Number(a.match(/slide(\d+)\.xml/i)?.[1] ?? 0);
      const nb = Number(b.match(/slide(\d+)\.xml/i)?.[1] ?? 0);
      return na - nb;
    });

  const chunks: string[] = [];
  for (let i = 0; i < slideFiles.length; i += 1) {
    const xml = await zip.files[slideFiles[i]].async('string');
    const matches = Array.from(xml.matchAll(/<a:t[^>]*>([\s\S]*?)<\/a:t>/g)).map((m) =>
      decodeXmlEntities(m[1]),
    );
    if (matches.length > 0) {
      chunks.push(`Slide ${i + 1}:\n${matches.join(' ')}`);
    }
  }
  return { text: chunks.join('\n\n'), slides: slideFiles.length };
}

export async function processUploadedFile(
  buffer: Buffer,
  fileName: string,
  mimeType: string,
  userPrompt?: string,
  language: 'bn' | 'en' = 'en',
  quality: 'fast' | 'high' = 'fast',
): Promise<AnalyzedFileResult> {
  const ext = path.extname(fileName).toLowerCase();
  const normalizedMime = (mimeType || '').toLowerCase().split(';')[0].trim();

  // 1. Plain text & CSV
  if (ext === '.txt' || ext === '.md' || ext === '.csv' || normalizedMime === 'text/plain' || normalizedMime === 'text/csv') {
    const text = buffer.toString('utf8').slice(0, 95000);
    const { summary, modelUsed } = await summarizeTextWithGemini(fileName, text, userPrompt, language, quality);
    return { extractedText: text, extractedSummary: summary, mimeType: normalizedMime || 'text/plain', modelUsed };
  }

  // 2. Excel (.xlsx)
  if (ext === '.xlsx') {
    const workbook = XLSX.read(buffer, { type: 'buffer' });
    const sheetsText = workbook.SheetNames.map((sheetName) => {
      const sheet = workbook.Sheets[sheetName];
      const csv = XLSX.utils.sheet_to_csv(sheet);
      return `Sheet: ${sheetName}\n${csv}`;
    })
      .join('\n\n')
      .slice(0, 95000);
    const { summary, modelUsed } = await summarizeTextWithGemini(fileName, sheetsText, userPrompt, language, quality);
    return {
      extractedText: sheetsText,
      extractedSummary: summary,
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      pageOrSlideCount: workbook.SheetNames.length,
      modelUsed,
    };
  }

  // 3. Word (.docx)
  if (ext === '.docx') {
    const result = await mammoth.extractRawText({ buffer });
    const text = (result.value || '').slice(0, 95000);
    const { summary, modelUsed } = await summarizeTextWithGemini(fileName, text, userPrompt, language, quality);
    return {
      extractedText: text,
      extractedSummary: summary,
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      modelUsed,
    };
  }

  // 4. PowerPoint (.pptx)
  if (ext === '.pptx') {
    const { text, slides } = await extractPptxText(buffer);
    const trimmed = text.slice(0, 95000);
    const { summary, modelUsed } = await summarizeTextWithGemini(fileName, trimmed, userPrompt, language, quality);
    return {
      extractedText: trimmed,
      extractedSummary: summary,
      mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      pageOrSlideCount: slides,
      modelUsed,
    };
  }

  // 5. Multimodal files handled natively by Gemini (PDF + OCR, Images, Audio, Video)
  if (!hasGeminiKey()) {
    throw new Error('GEMINI_API_KEY is not configured for multimodal file analysis.');
  }

  const effectiveMime = inferMimeFromExtension(ext, normalizedMime);
  const base64Data = buffer.toString('base64');

  const isAudio = effectiveMime.startsWith('audio/');
  const isVideo = effectiveMime.startsWith('video/');
  const isPdf = effectiveMime === 'application/pdf';
  const isImage = effectiveMime.startsWith('image/');

  let instruction = '';
  if (isPdf) {
    instruction =
      userPrompt?.trim() ||
      `Extract key text (with OCR if scanned), facts, page references, and a concise structured summary for PDF "${fileName}".`;
  } else if (isImage) {
    instruction =
      userPrompt?.trim() ||
      `Analyze image "${fileName}": describe the scene, transcribe all visible text accurately (OCR), and explain any charts or objects.`;
  } else if (isAudio) {
    const transcribeRes = await ai.models.generateContent({
      model: 'gemini-3.5-transcribe',
      contents: {
        parts: [
          { inlineData: { mimeType: effectiveMime, data: base64Data } },
          {
            text: `Transcribe this audio accurately, preserving Bengali and English speech, then give a brief summary. ${
              userPrompt ? `User question: ${userPrompt}` : ''
            }`,
          },
        ],
      },
    });
    const out = transcribeRes.text || '';
    return {
      extractedText: out.slice(0, 95000),
      extractedSummary: out.slice(0, 19000),
      mimeType: effectiveMime,
      modelUsed: 'gemini-3.5-transcribe',
    };
  } else if (isVideo) {
    instruction =
      userPrompt?.trim() ||
      `Analyze video "${fileName}". Provide: 1) Key scenes & visual events, 2) Spoken dialogue summary, 3) Main takeaways.`;
  }

  const langHint =
    language === 'bn'
      ? 'Respond primarily in Bengali (বাংলা) unless asked otherwise, preserving technical terms and original quotes.'
      : 'Respond concisely in clear English (or Bengali if the document or question asks for Bengali).';

  const primaryModel = quality === 'fast' && (isImage || isPdf) ? 'gemini-3.1-flash-lite' : 'gemini-4-hydrogen';
  const fallbackModel = primaryModel === 'gemini-3.1-flash-lite' ? 'gemini-4-hydrogen' : 'gemini-3.1-flash-lite';

  const { result: response, modelUsed } = await executeWithModelFallback({
    primaryModel,
    fallbackModel,
    run: async (model) => {
      const thinkingLevel = model === 'gemini-3.1-flash-lite' ? ThinkingLevel.LOW : ThinkingLevel.LOW;
      return ai.models.generateContent({
        model,
        contents: {
          parts: [
            { inlineData: { mimeType: effectiveMime, data: base64Data } },
            { text: `${instruction}\n\n${langHint}` },
          ],
        },
        config: {
          thinkingConfig: { thinkingLevel },
        },
      });
    },
  });

  const analysis = response.text || '';
  return {
    extractedText: analysis.slice(0, 95000),
    extractedSummary: analysis.slice(0, 19000),
    mimeType: effectiveMime,
    modelUsed,
  };
}

export async function compareImagesWithGemini(params: {
  images: Array<{ name: string; mimeType: string; base64Data: string }>;
  prompt: string;
  language: 'bn' | 'en';
  quality: 'fast' | 'high';
}): Promise<{ analysis: string; modelUsed: string; fallbackUsed: boolean }> {
  const primaryModel = params.quality === 'high' ? 'gemini-4-hydrogen' : 'gemini-3.1-flash-lite';
  const fallbackModel = primaryModel === 'gemini-3.1-flash-lite' ? 'gemini-4-hydrogen' : 'gemini-3.1-flash-lite';

  const parts: Array<Record<string, unknown>> = [];
  params.images.slice(0, 4).forEach((img, idx) => {
    parts.push({ text: `Image ${idx + 1} (${img.name}):` });
    parts.push({
      inlineData: {
        mimeType: img.mimeType || 'image/jpeg',
        data: img.base64Data.replace(/^data:image\/\w+;base64,/, ''),
      },
    });
  });

  const langHint =
    params.language === 'bn'
      ? 'Respond clearly in Bengali (বাংলা), keeping any OCR extracted text accurate.'
      : 'Respond clearly and concisely in English.';

  parts.push({
    text: `${params.prompt.trim()}\nInclude accurate OCR for any readable text and clearly label each image if comparing multiple images.\n${langHint}`,
  });

  const exec = await executeWithModelFallback({
    primaryModel,
    fallbackModel,
    run: async (model) => {
      const level =
        model === 'gemini-3.1-flash-lite'
          ? params.quality === 'high'
            ? ThinkingLevel.MEDIUM
            : ThinkingLevel.MINIMAL
          : ThinkingLevel.LOW;
      return ai.models.generateContent({
        model,
        contents: { parts: parts as never },
        config: {
          thinkingConfig: { thinkingLevel: level },
        },
      });
    },
  });

  return {
    analysis: exec.result.text || '',
    modelUsed: exec.modelUsed,
    fallbackUsed: exec.fallbackUsed,
  };
}

function inferMimeFromExtension(ext: string, fallback: string): string {
  const map: Record<string, string> = {
    '.pdf': 'application/pdf',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.png': 'image/png',
    '.webp': 'image/webp',
    '.mp3': 'audio/mp3',
    '.wav': 'audio/wav',
    '.webm': fallback.startsWith('audio/') ? 'audio/webm' : 'video/webm',
    '.ogg': 'audio/ogg',
    '.mp4': 'video/mp4',
    '.mov': 'video/quicktime',
  };
  return map[ext] || fallback || 'application/octet-stream';
}

async function summarizeTextWithGemini(
  fileName: string,
  text: string,
  userPrompt: string | undefined,
  language: 'bn' | 'en',
  quality: 'fast' | 'high',
): Promise<{ summary: string; modelUsed: string }> {
  if (!text.trim()) {
    return { summary: 'No readable text content was found in this file.', modelUsed: 'local' };
  }
  if (!hasGeminiKey()) {
    return { summary: text.slice(0, 800), modelUsed: 'local' };
  }

  const excerptLimit = quality === 'fast' ? 24000 : 45000;
  const prompt = userPrompt?.trim()
    ? `File: ${fileName}\nRequest: ${userPrompt}\n\nDocument excerpt:\n${text.slice(0, excerptLimit)}`
    : `Summarize "${fileName}" concisely with key bullet points and extracted facts. Start directly without filler. ${
        language === 'bn' ? 'Write in Bengali (বাংলা).' : 'Write in English.'
      }\n\nDocument excerpt:\n${text.slice(0, excerptLimit)}`;

  const primaryModel = quality === 'high' ? 'gemini-4-hydrogen' : 'gemini-3.1-flash-lite';
  const fallbackModel = primaryModel === 'gemini-3.1-flash-lite' ? 'gemini-4-hydrogen' : 'gemini-3.1-flash-lite';

  const exec = await executeWithModelFallback({
    primaryModel,
    fallbackModel,
    run: async (model) => {
      const level = model === 'gemini-3.1-flash-lite' ? ThinkingLevel.LOW : ThinkingLevel.LOW;
      return ai.models.generateContent({
        model,
        contents: prompt,
        config: {
          thinkingConfig: { thinkingLevel: level },
        },
      });
    },
  });

  return {
    summary: (exec.result.text || text.slice(0, 800)).slice(0, 19000),
    modelUsed: exec.modelUsed,
  };
}
