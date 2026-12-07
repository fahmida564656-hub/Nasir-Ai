import 'dotenv/config';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import express, { type Request, type Response } from 'express';
import multer from 'multer';
import { LiveServerMessage, Modality, ThinkingLevel, Type } from '@google/genai';
import { WebSocketServer, WebSocket } from 'ws';
import { buildAgentSystemPrompt } from './src/shared/agents';
import type {
  AgentId,
  AppLanguage,
  AvatarVoice,
  DocumentChunk,
  ModelPreference,
  PersonalMemoryItem,
  ResponseMode,
  ServiceHealthStatus,
  TranslationTone,
} from './src/shared/types';
import { resolveCaller, type VerifiedCaller } from './src/server/authVerify';
import { compareImagesWithGemini, processUploadedFile } from './src/server/fileProcessor';
import { ai, classifyGeminiError, executeWithModelFallback, hasGeminiKey, liveAi, ttsAi } from './src/server/geminiClients';
import {
  DocumentIndexRegistry,
  isCacheEligible,
  normalizeCacheKey,
  RealTelemetryTracker,
  SafeLruTtlCache,
  searchIndexedDocument,
} from './src/server/cache';
import {
  assessTranslationCompleteness,
  buildQualityAndSpeedDirectives,
  clampThinkingLevelForModel,
  generateQuickReplySuggestions,
  selectModelRoute,
  splitTextIntoTranslationChunks,
} from './src/server/router';
import {
  buildUsageCounters,
  checkAndIncrementQuota,
  MAX_UPLOAD_BYTES,
  PersistentServerStore,
  validateUploadedFile,
} from './src/server/quota';

const PORT = 3000;
const app = express();
app.set('trust proxy', true);
app.use(express.json({ limit: '30mb' }));

const telemetry = new RealTelemetryTracker();
const docIndexRegistry = new DocumentIndexRegistry();
const chatResponseCache = new SafeLruTtlCache<{
  text: string;
  model: string;
  taskType: string;
  quickReplies: string[];
}>({ maxEntries: 200, ttlMs: 15 * 60 * 1000 });

const translationCache = new SafeLruTtlCache<{
  translatedText: string;
  detectedSourceLanguage: string;
  pronunciationOrNotes: string;
  model: string;
}>({ maxEntries: 300, ttlMs: 30 * 60 * 1000 });

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_UPLOAD_BYTES },
});

const store = new PersistentServerStore(path.resolve(process.cwd(), 'data', 'nasir-server-state.json'));

// Sliding-window rate limiter per IP/session (120 requests / minute)
const rateBuckets = new Map<string, { count: number; resetAt: number }>();
app.use('/api', (req, res, next) => {
  const key = String(req.headers['x-nasir-session'] || req.ip || 'unknown');
  const now = Date.now();
  const bucket = rateBuckets.get(key);
  if (!bucket || now > bucket.resetAt) {
    rateBuckets.set(key, { count: 1, resetAt: now + 60_000 });
    next();
    return;
  }
  bucket.count += 1;
  if (bucket.count > 120) {
    res.status(429).json({ error: 'Too many requests. Please wait a moment and try again.' });
    return;
  }
  next();
});

function loadFirebaseProjectId(): string {
  try {
    const cfgPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    if (fs.existsSync(cfgPath)) {
      const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as { projectId?: string };
      return parsed.projectId || '';
    }
  } catch {
    // ignore
  }
  return '';
}

function isSafeExternalUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '::1' ||
      host === '0.0.0.0' ||
      host.endsWith('.local') ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      host.startsWith('169.254.') ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host)
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

async function getCallerSafe(req: Request, res: Response): Promise<VerifiedCaller | null> {
  try {
    return await resolveCaller(req);
  } catch (err) {
    res.status(401).json({ error: err instanceof Error ? err.message : 'Unauthorized' });
    return null;
  }
}

function getServiceHealth(): ServiceHealthStatus {
  const geminiReady = hasGeminiKey();
  const stripeReady = Boolean(process.env.STRIPE_SECRET_KEY && process.env.STRIPE_SECRET_KEY.trim().length > 8);
  const projectId = loadFirebaseProjectId();

  return {
    geminiStandard: {
      connected: geminiReady,
      model: 'gemini-4-hydrogen',
      detail: geminiReady
        ? 'Connected via server-side GEMINI_API_KEY'
        : 'Not Connected — set GEMINI_API_KEY in Settings > Secrets',
    },
    geminiLive: {
      connected: geminiReady,
      model: 'gemini-4-live',
      detail: geminiReady
        ? 'Live Audio/Video WebSocket bridge ready (v1beta)'
        : 'Not Connected — set GEMINI_API_KEY in Settings > Secrets',
    },
    paidMediaModels: {
      connected: false,
      detail:
        'Requires billing-enabled GEMINI_API_KEY in Settings > Secrets for Image Studio & Video Studio generation (Prompt Enhancement & Storyboard Planning remain active).',
    },
    stripeBilling: {
      connected: stripeReady,
      detail: stripeReady
        ? 'Stripe Checkout Connected'
        : 'Not Connected — STRIPE_SECRET_KEY is not configured in environment secrets',
    },
    firebase: {
      connected: Boolean(projectId),
      projectId,
    },
  };
}

app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    services: getServiceHealth(),
    features: store.state.features,
  });
});

app.get('/api/telemetry', (_req, res) => {
  res.json(telemetry.snapshot());
});

app.get('/api/usage', async (req, res) => {
  const caller = await getCallerSafe(req, res);
  if (!caller) return;
  const existing = store.state.users[caller.userId];
  if (!existing) {
    const check = checkAndIncrementQuota(store.state, caller.userId, 'chatMessages', 0, {
      email: caller.email,
      displayName: caller.displayName,
    });
    store.save();
    res.json({ usage: check.counters, isAdmin: caller.isAdmin });
    return;
  }
  res.json({ usage: buildUsageCounters(existing), isAdmin: caller.isAdmin });
});

app.post('/api/chat/stream', async (req, res) => {
  const caller = await getCallerSafe(req, res);
  if (!caller) return;

  const {
    message,
    history = [],
    agentId = 'general',
    language = 'en',
    useWebSearch = false,
    memories = [],
    memoryEnabled = true,
    attachments = [],
    visionFrameBase64,
    responseMode = 'balanced',
    modelPreference = 'auto',
  } = req.body as {
    message?: string;
    history?: Array<{ role: 'user' | 'assistant'; content: string }>;
    agentId?: AgentId;
    language?: AppLanguage;
    useWebSearch?: boolean;
    memories?: PersonalMemoryItem[];
    memoryEnabled?: boolean;
    attachments?: Array<{ name: string; mimeType: string; extractedText?: string; base64Data?: string }>;
    visionFrameBase64?: string;
    responseMode?: ResponseMode;
    modelPreference?: ModelPreference;
  };

  if (!message || typeof message !== 'string' || !message.trim()) {
    res.status(400).json({ error: 'Message text is required.' });
    return;
  }

  if (useWebSearch && !store.state.features.webSearchEnabled) {
    res.status(403).json({ error: 'Web Search is currently disabled by the administrator.' });
    return;
  }

  const quota = checkAndIncrementQuota(store.state, caller.userId, 'chatMessages', 1, {
    email: caller.email,
    displayName: caller.displayName,
  });
  store.save();
  if (!quota.allowed) {
    res.status(429).json({ error: quota.error, usage: quota.counters });
    return;
  }

  if (!hasGeminiKey()) {
    res.status(503).json({
      error: 'GEMINI_API_KEY is not configured. Configure it in Settings > Secrets.',
      usage: quota.counters,
    });
    return;
  }

  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');

  const sendEvent = (payload: Record<string, unknown>) => {
    res.write(`data: ${JSON.stringify(payload)}\n\n`);
  };

  const reqStart = performance.now();
  let firstTokenMs: number | null = null;

  const safeAttachments = Array.isArray(attachments) ? attachments.slice(0, 5) : [];
  const hasVisionAttachment = Boolean(
    visionFrameBase64 ||
      safeAttachments.some((a) => a.mimeType?.startsWith('image/') || a.mimeType?.startsWith('video/')),
  );

  const route = selectModelRoute({
    responseMode,
    modelPreference,
    message,
    agentId,
    attachmentCount: safeAttachments.length,
    hasVisionAttachment,
    useWebSearch,
  });

  const activeMemories = Array.isArray(memories) ? memories.filter((m) => m.enabled) : [];
  const safeHistory = Array.isArray(history) ? history.slice(-14) : [];

  const canCache = isCacheEligible({
    historyCount: safeHistory.length,
    memoryEnabled: Boolean(memoryEnabled),
    activeMemoriesCount: activeMemories.length,
    attachmentCount: safeAttachments.length,
    hasVisionFrame: Boolean(visionFrameBase64),
    useWebSearch: Boolean(useWebSearch),
    message,
  });

  const cacheKey = canCache
    ? normalizeCacheKey({
        userId: caller.userId,
        agentId,
        language,
        responseMode,
        modelPreference,
        message,
      })
    : '';

  if (canCache && cacheKey) {
    const cached = chatResponseCache.get(cacheKey);
    telemetry.recordCacheCheck(Boolean(cached));
    if (cached) {
      const hitStart = performance.now();
      sendEvent({ type: 'delta', text: cached.text });
      const totalMs = Math.max(1, Math.round(performance.now() - reqStart));
      const ftMs = Math.max(1, Math.round(performance.now() - hitStart));
      telemetry.record({
        category: 'chat',
        model: cached.model,
        durationMs: totalMs,
        firstTokenMs: ftMs,
        cacheHit: true,
        fallbackUsed: false,
        success: true,
      });
      sendEvent({
        type: 'done',
        sources: [],
        usage: quota.counters,
        quickReplies: cached.quickReplies,
        meta: {
          model: cached.model,
          fallbackUsed: false,
          responseMode,
          taskType: route.taskType,
          cacheHit: true,
          firstTokenMs: ftMs,
          totalMs,
          routeReason: `${route.routeReason} · Memory Cache Hit`,
        },
      });
      res.end();
      return;
    }
  }

  try {
    const basePrompt = buildAgentSystemPrompt(
      agentId,
      language,
      Array.isArray(memories) ? memories : [],
      Boolean(memoryEnabled),
    );
    const speedAndQualityPrompt = buildQualityAndSpeedDirectives({
      responseMode,
      taskType: route.taskType,
      language,
    });
    const systemInstruction = `${basePrompt}\n\n${speedAndQualityPrompt}`;

    const contents: Array<{ role: 'user' | 'model'; parts: Array<Record<string, unknown>> }> = [];
    for (const item of safeHistory) {
      if (!item?.content) continue;
      contents.push({
        role: item.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: String(item.content).slice(0, 12000) }],
      });
    }

    const userParts: Array<Record<string, unknown>> = [];
    for (const att of safeAttachments) {
      if (
        att.base64Data &&
        att.mimeType &&
        (att.mimeType.startsWith('image/') ||
          att.mimeType === 'application/pdf' ||
          att.mimeType.startsWith('audio/') ||
          att.mimeType.startsWith('video/'))
      ) {
        userParts.push({
          inlineData: {
            mimeType: att.mimeType,
            data: att.base64Data,
          },
        });
      } else if (att.extractedText) {
        userParts.push({
          text: `[Attached File: ${att.name}]\n${att.extractedText.slice(0, 20000)}`,
        });
      }
    }

    if (visionFrameBase64 && typeof visionFrameBase64 === 'string') {
      const cleanBase64 = visionFrameBase64.replace(/^data:image\/\w+;base64,/, '');
      userParts.push({
        inlineData: {
          mimeType: 'image/jpeg',
          data: cleanBase64,
        },
      });
    }

    userParts.push({ text: message.trim().slice(0, 15000) });
    contents.push({ role: 'user', parts: userParts });

    const runStreamWithModel = async (targetModel: string, thinkingLevel: ThinkingLevel) => {
      const cfg: Record<string, unknown> = {
        systemInstruction,
        thinkingConfig: { thinkingLevel },
      };
      if (useWebSearch) {
        cfg.tools = [{ googleSearch: {} }];
      }

      const stream = await ai.models.generateContentStream({
        model: targetModel,
        contents: contents as never,
        config: cfg as never,
      });

      const sourceMap = new Map<string, string>();
      let fullText = '';

      for await (const chunk of stream) {
        if (chunk.text) {
          if (firstTokenMs === null) {
            firstTokenMs = Math.round(performance.now() - reqStart);
          }
          fullText += chunk.text;
          sendEvent({ type: 'delta', text: chunk.text });
        }
        const chunks = chunk.candidates?.[0]?.groundingMetadata?.groundingChunks;
        if (Array.isArray(chunks)) {
          for (const c of chunks) {
            if (c.web?.uri) {
              sourceMap.set(c.web.uri, c.web.title || c.web.uri);
            }
          }
        }
      }

      return { sourceMap, fullText };
    };

    let modelUsed = route.primaryModel;
    let fallbackUsed = false;
    let streamResult: { sourceMap: Map<string, string>; fullText: string };

    try {
      streamResult = await runStreamWithModel(route.primaryModel, route.thinkingLevel);
    } catch (primaryErr) {
      // Only fall back before tokens have been streamed or if paid/model error occurred
      const errMsg = (primaryErr instanceof Error ? primaryErr.message : String(primaryErr)).toLowerCase();
      if (
        firstTokenMs === null &&
        route.fallbackModel &&
        route.fallbackModel !== route.primaryModel &&
        !errMsg.includes('api_key_invalid') &&
        !errMsg.includes('api key not valid')
      ) {
        fallbackUsed = true;
        modelUsed = route.fallbackModel;
        streamResult = await runStreamWithModel(route.fallbackModel, route.fallbackThinkingLevel);
      } else {
        throw primaryErr;
      }
    }

    const totalMs = Math.round(performance.now() - reqStart);
    const ftMs = firstTokenMs ?? totalMs;
    const sources = Array.from(streamResult.sourceMap.entries())
      .slice(0, 8)
      .map(([uri, title]) => ({ uri, title }));
    const quickReplies = generateQuickReplySuggestions({ taskType: route.taskType, language });

    if (canCache && cacheKey && streamResult.fullText.trim()) {
      chatResponseCache.set(cacheKey, {
        text: streamResult.fullText,
        model: modelUsed,
        taskType: route.taskType,
        quickReplies,
      });
    }

    telemetry.record({
      category: 'chat',
      model: modelUsed,
      durationMs: totalMs,
      firstTokenMs: ftMs,
      cacheHit: false,
      fallbackUsed,
      success: true,
    });

    sendEvent({
      type: 'done',
      sources,
      usage: quota.counters,
      quickReplies,
      meta: {
        model: modelUsed,
        fallbackUsed,
        responseMode,
        taskType: route.taskType,
        cacheHit: false,
        firstTokenMs: ftMs,
        totalMs,
        routeReason: route.routeReason,
      },
    });
    res.end();
  } catch (err) {
    const classified = classifyGeminiError(err);
    telemetry.record({
      category: 'chat',
      model: route.primaryModel,
      durationMs: Math.round(performance.now() - reqStart),
      cacheHit: false,
      fallbackUsed: false,
      success: false,
    });
    store.logError('/api/chat/stream', classified.message);
    sendEvent({ type: 'error', error: classified.message, paidKeyRequired: classified.paidKeyRequired });
    res.end();
  }
});

app.post('/api/files/analyze', upload.single('file'), async (req, res) => {
  const caller = await getCallerSafe(req, res);
  if (!caller) return;

  const file = req.file;
  if (!file) {
    res.status(400).json({ error: 'No file uploaded.' });
    return;
  }

  const validation = validateUploadedFile({
    name: file.originalname,
    mimeType: file.mimetype,
    sizeBytes: file.size,
  });
  if (!validation.ok) {
    res.status(400).json({ error: validation.error });
    return;
  }

  const quota = checkAndIncrementQuota(store.state, caller.userId, 'fileUploads', 1, {
    email: caller.email,
    displayName: caller.displayName,
    bytesAdded: file.size,
  });
  store.save();
  if (!quota.allowed) {
    res.status(429).json({ error: quota.error, usage: quota.counters });
    return;
  }

  const startedAt = performance.now();
  try {
    const prompt = typeof req.body?.prompt === 'string' ? req.body.prompt : undefined;
    const language = req.body?.language === 'bn' ? 'bn' : 'en';
    const quality = req.body?.quality === 'high' ? 'high' : 'fast';
    const fileId = typeof req.body?.fileId === 'string' && req.body.fileId ? req.body.fileId : `file_${Date.now()}`;

    const result = await processUploadedFile(
      file.buffer,
      file.originalname,
      file.mimetype,
      prompt,
      language,
      quality,
    );

    const indexedChunks = docIndexRegistry.indexDocument(
      caller.userId,
      fileId,
      file.originalname,
      result.extractedText || result.extractedSummary,
    );
    const processingMs = Math.round(performance.now() - startedAt);

    telemetry.record({
      category: 'file',
      model: result.modelUsed,
      durationMs: processingMs,
      cacheHit: false,
      fallbackUsed: false,
      success: true,
    });

    res.json({
      file: {
        id: fileId,
        name: file.originalname,
        mimeType: result.mimeType,
        sizeBytes: file.size,
        category: validation.category,
        extractedSummary: result.extractedSummary,
        extractedText: result.extractedText,
        pageOrSlideCount: result.pageOrSlideCount ?? null,
        chunkCount: indexedChunks.length,
        chunks: indexedChunks,
        modelUsed: result.modelUsed,
        processingMs,
      },
      usage: quota.counters,
    });
  } catch (err) {
    const classified = classifyGeminiError(err);
    telemetry.record({
      category: 'file',
      model: 'gemini-3.1-flash-lite',
      durationMs: Math.round(performance.now() - startedAt),
      cacheHit: false,
      fallbackUsed: false,
      success: false,
    });
    store.logError('/api/files/analyze', classified.message);
    res.status(classified.status).json({ error: classified.message });
  }
});

app.post('/api/files/query', async (req, res) => {
  const caller = await getCallerSafe(req, res);
  if (!caller) return;

  const {
    fileId,
    fileName = 'Document',
    question,
    extractedText = '',
    chunks: clientChunks,
    language = 'en',
    responseMode = 'balanced',
  } = req.body as {
    fileId?: string;
    fileName?: string;
    question?: string;
    extractedText?: string;
    chunks?: DocumentChunk[];
    language?: AppLanguage;
    responseMode?: ResponseMode;
  };

  if (!question || !question.trim()) {
    res.status(400).json({ error: 'Question is required.' });
    return;
  }

  let docChunks: DocumentChunk[] = [];
  if (fileId) {
    docChunks = docIndexRegistry.getChunks(caller.userId, fileId) ?? [];
  }
  if (docChunks.length === 0 && Array.isArray(clientChunks) && clientChunks.length > 0) {
    docChunks = clientChunks;
  }
  if (docChunks.length === 0 && extractedText.trim()) {
    docChunks = docIndexRegistry.indexDocument(caller.userId, fileId || `tmp_${Date.now()}`, fileName, extractedText);
  }

  if (docChunks.length === 0) {
    res.status(400).json({ error: 'No document content available to query.' });
    return;
  }

  const startedAt = performance.now();
  const topHits = searchIndexedDocument(docChunks, question, 5);
  const contextExcerpt = topHits
    .map((h, i) => `[Chunk ${h.chunk.index + 1} | Relevance ${h.score}]\n${h.chunk.text}`)
    .join('\n\n---\n\n');

  const route = selectModelRoute({
    responseMode,
    modelPreference: 'auto',
    message: question,
    agentId: 'document',
    attachmentCount: 1,
  });

  try {
    const langRule =
      language === 'bn'
        ? 'Answer concisely in clear Bengali (বাংলা) using strictly the matched document chunks below.'
        : 'Answer concisely using strictly the matched document chunks below.';

    const exec = await executeWithModelFallback({
      primaryModel: route.primaryModel,
      fallbackModel: route.fallbackModel,
      run: async (model, isFallback) => {
        const level = isFallback ? route.fallbackThinkingLevel : route.thinkingLevel;
        return ai.models.generateContent({
          model,
          contents: `Document: ${fileName}\n\nRelevant Indexed Sections:\n${contextExcerpt}\n\nQuestion: ${question.trim()}\n\n${langRule} Cite chunk numbers if helpful, and if the excerpt does not contain the answer, clearly say so.`,
          config: {
            thinkingConfig: { thinkingLevel: level },
          },
        });
      },
    });

    const latencyMs = Math.round(performance.now() - startedAt);
    telemetry.record({
      category: 'file',
      model: exec.modelUsed,
      durationMs: latencyMs,
      cacheHit: false,
      fallbackUsed: exec.fallbackUsed,
      success: true,
    });

    res.json({
      answer: exec.result.text || '',
      matchedChunks: topHits.map((h) => ({
        chunkId: h.chunk.chunkId,
        index: h.chunk.index,
        score: h.score,
        preview: h.chunk.text.slice(0, 180),
      })),
      totalChunksIndexed: docChunks.length,
      model: exec.modelUsed,
      fallbackUsed: exec.fallbackUsed,
      latencyMs,
    });
  } catch (err) {
    const classified = classifyGeminiError(err);
    store.logError('/api/files/query', classified.message);
    res.status(classified.status).json({ error: classified.message });
  }
});

app.post('/api/vision/compare', upload.array('images', 4), async (req, res) => {
  const caller = await getCallerSafe(req, res);
  if (!caller) return;

  const files = (req.files as Express.Multer.File[] | undefined) ?? [];
  if (files.length === 0) {
    res.status(400).json({ error: 'Upload at least 1 image (up to 4 images for comparison).' });
    return;
  }

  for (const f of files) {
    if (!f.mimetype.startsWith('image/')) {
      res.status(400).json({ error: `Only image files are supported here (received ${f.originalname}).` });
      return;
    }
  }

  const quota = checkAndIncrementQuota(store.state, caller.userId, 'fileUploads', 1, {
    email: caller.email,
    displayName: caller.displayName,
    bytesAdded: files.reduce((s, f) => s + f.size, 0),
  });
  store.save();
  if (!quota.allowed) {
    res.status(429).json({ error: quota.error, usage: quota.counters });
    return;
  }

  const startedAt = performance.now();
  try {
    const prompt =
      typeof req.body?.prompt === 'string' && req.body.prompt.trim()
        ? req.body.prompt.trim()
        : files.length > 1
          ? 'Compare these images side by side, highlight key visual differences, and transcribe any visible text (OCR).'
          : 'Analyze this image thoroughly, extract all visible text (OCR), and explain key elements.';
    const quality = req.body?.quality === 'high' ? 'high' : 'fast';
    const language = req.body?.language === 'bn' ? 'bn' : 'en';

    const out = await compareImagesWithGemini({
      images: files.map((f) => ({
        name: f.originalname,
        mimeType: f.mimetype,
        base64Data: f.buffer.toString('base64'),
      })),
      prompt,
      language,
      quality,
    });

    const latencyMs = Math.round(performance.now() - startedAt);
    telemetry.record({
      category: 'vision',
      model: out.modelUsed,
      durationMs: latencyMs,
      cacheHit: false,
      fallbackUsed: out.fallbackUsed,
      success: true,
    });

    res.json({
      analysis: out.analysis,
      imageCount: files.length,
      model: out.modelUsed,
      fallbackUsed: out.fallbackUsed,
      latencyMs,
      usage: quota.counters,
    });
  } catch (err) {
    const classified = classifyGeminiError(err);
    telemetry.record({
      category: 'vision',
      model: 'gemini-3.1-flash-lite',
      durationMs: Math.round(performance.now() - startedAt),
      cacheHit: false,
      fallbackUsed: false,
      success: false,
    });
    store.logError('/api/vision/compare', classified.message);
    res.status(classified.status).json({ error: classified.message });
  }
});

app.post('/api/search', async (req, res) => {
  const caller = await getCallerSafe(req, res);
  if (!caller) return;

  if (!store.state.features.webSearchEnabled) {
    res.status(403).json({ error: 'Web Search is disabled by the administrator.' });
    return;
  }

  const { query, mode = 'web', url, language = 'en', responseMode = 'balanced' } = req.body as {
    query?: string;
    mode?: 'web' | 'news' | 'research' | 'url';
    url?: string;
    language?: AppLanguage;
    responseMode?: ResponseMode;
  };

  if (mode === 'url') {
    if (!url || !isSafeExternalUrl(url)) {
      res.status(400).json({ error: 'Please enter a valid public http:// or https:// URL.' });
      return;
    }
  } else if (!query || !query.trim()) {
    res.status(400).json({ error: 'Search query is required.' });
    return;
  }

  const quota = checkAndIncrementQuota(store.state, caller.userId, 'webSearches', 1, {
    email: caller.email,
    displayName: caller.displayName,
  });
  store.save();
  if (!quota.allowed) {
    res.status(429).json({ error: quota.error, usage: quota.counters });
    return;
  }

  const startedAt = performance.now();
  const thinkingLevel =
    responseMode === 'deep'
      ? ThinkingLevel.HIGH
      : responseMode === 'fast'
        ? ThinkingLevel.LOW
        : ThinkingLevel.LOW;

  try {
    const todayStr = new Date().toISOString().slice(0, 10);
    const langInstruction =
      language === 'bn'
        ? 'Write a concise, verified summary in Bengali (বাংলা), keeping source titles and URLs accurate.'
        : 'Write a concise, verified summary in clear English.';

    if (mode === 'url' && url) {
      const exec = await executeWithModelFallback({
        primaryModel: 'gemini-4-hydrogen',
        fallbackModel: 'gemini-3.1-flash-lite',
        run: async (model) =>
          ai.models.generateContent({
            model,
            contents: `Analyze and summarize this webpage directly. If anything cannot be accessed or verified, explicitly say so. Current date: ${todayStr}.\nURL: ${url.trim()}\n${
              query ? `Focus question: ${query.trim()}` : ''
            }\n${langInstruction}`,
            config: {
              tools: [{ urlContext: {} }],
              thinkingConfig: { thinkingLevel: clampThinkingLevelForModel(model as never, thinkingLevel) },
            },
          }),
      });
      const latencyMs = Math.round(performance.now() - startedAt);
      telemetry.record({
        category: 'search',
        model: exec.modelUsed,
        durationMs: latencyMs,
        cacheHit: false,
        fallbackUsed: exec.fallbackUsed,
        success: true,
      });
      res.json({
        summary: exec.result.text || 'No readable summary returned for this URL.',
        sources: [{ title: url.trim(), uri: url.trim() }],
        model: exec.modelUsed,
        latencyMs,
        usage: quota.counters,
      });
      return;
    }

    const modeHint =
      mode === 'news'
        ? `Focus on recent verified news coverage and exact publication dates (Today is ${todayStr}).`
        : mode === 'research'
          ? 'Focus on authoritative primary, technical, or academic sources with concrete findings.'
          : 'Provide a concise, factual web search summary starting with the direct answer.';

    const exec = await executeWithModelFallback({
      primaryModel: 'gemini-4-hydrogen',
      fallbackModel: 'gemini-3.1-flash-lite',
      run: async (model) =>
        ai.models.generateContent({
          model,
          contents: `${modeHint} Do NOT fabricate facts or claim information that is not in search results.\nQuery: ${query?.trim()}\n${langInstruction}`,
          config: {
            tools: [{ googleSearch: {} }],
            thinkingConfig: { thinkingLevel: clampThinkingLevelForModel(model as never, thinkingLevel) },
          },
        }),
    });

    const chunks = exec.result.candidates?.[0]?.groundingMetadata?.groundingChunks ?? [];
    const seen = new Set<string>();
    const sources: Array<{ title: string; uri: string }> = [];
    for (const c of chunks) {
      if (c.web?.uri && !seen.has(c.web.uri)) {
        seen.add(c.web.uri);
        sources.push({ title: c.web.title || c.web.uri, uri: c.web.uri });
      }
    }

    const latencyMs = Math.round(performance.now() - startedAt);
    telemetry.record({
      category: 'search',
      model: exec.modelUsed,
      durationMs: latencyMs,
      cacheHit: false,
      fallbackUsed: exec.fallbackUsed,
      success: true,
    });

    res.json({
      summary: exec.result.text || 'No grounded results were returned.',
      sources: sources.slice(0, 10),
      model: exec.modelUsed,
      latencyMs,
      usage: quota.counters,
    });
  } catch (err) {
    const classified = classifyGeminiError(err);
    telemetry.record({
      category: 'search',
      model: 'gemini-4-hydrogen',
      durationMs: Math.round(performance.now() - startedAt),
      cacheHit: false,
      fallbackUsed: false,
      success: false,
    });
    store.logError('/api/search', classified.message);
    res.status(classified.status).json({ error: classified.message });
  }
});

app.post('/api/translate', async (req, res) => {
  const caller = await getCallerSafe(req, res);
  if (!caller) return;

  const {
    text,
    sourceLang = 'auto',
    targetLang = 'Bengali',
    tone = 'formal',
  } = req.body as {
    text?: string;
    sourceLang?: string;
    targetLang?: string;
    tone?: TranslationTone;
  };

  if (!text || !text.trim()) {
    res.status(400).json({ error: 'Text to translate is required.' });
    return;
  }

  const quota = checkAndIncrementQuota(store.state, caller.userId, 'chatMessages', 1, {
    email: caller.email,
    displayName: caller.displayName,
  });
  store.save();
  if (!quota.allowed) {
    res.status(429).json({ error: quota.error, usage: quota.counters });
    return;
  }

  const startedAt = performance.now();
  const safeTone: TranslationTone = tone === 'informal' ? 'informal' : 'formal';
  const cleanText = text.trim().slice(0, 20000);

  const canCache = cleanText.length <= 2000;
  const tKey = canCache
    ? normalizeCacheKey({
        userId: caller.userId,
        sourceLang,
        targetLang,
        tone: safeTone,
        text: cleanText,
      })
    : '';

  if (canCache && tKey) {
    const cached = translationCache.get(tKey);
    telemetry.recordCacheCheck(Boolean(cached));
    if (cached) {
      const latencyMs = Math.max(1, Math.round(performance.now() - startedAt));
      const completeness = assessTranslationCompleteness(cleanText, cached.translatedText);
      telemetry.record({
        category: 'translate',
        model: cached.model,
        durationMs: latencyMs,
        cacheHit: true,
        fallbackUsed: false,
        success: true,
      });
      res.json({
        translatedText: cached.translatedText,
        detectedSourceLanguage: cached.detectedSourceLanguage,
        pronunciationOrNotes: cached.pronunciationOrNotes,
        tone: safeTone,
        chunkCount: 1,
        completeness,
        cacheHit: true,
        model: cached.model,
        latencyMs,
        usage: quota.counters,
      });
      return;
    }
  }

  try {
    const chunks = splitTextIntoTranslationChunks(cleanText, 1600);
    const toneInstruction =
      safeTone === 'formal'
        ? 'Use a polished, respectful, formal register (e.g., আপনি/সাধু-প্রমিত in Bengali; formal register in target language).'
        : 'Use a natural, friendly conversational/informal register suitable for everyday speech.';

    let detectedLanguage = sourceLang === 'Auto Detect' || sourceLang === 'auto' ? 'Auto' : sourceLang;
    let modelUsed = 'gemini-3.1-flash-lite';
    let fallbackUsed = false;

    const translateSingleChunk = async (chunkText: string, idx: number): Promise<string> => {
      const isFirst = idx === 0 && (sourceLang === 'Auto Detect' || sourceLang === 'auto');
      const prompt = isFirst
        ? `Translate from ${sourceLang} to ${targetLang}. ${toneInstruction}
Do NOT add explanations, intro, or extra commentary.
Line 1: DETECTED_LANGUAGE: <language name>
Line 2: ---
Remaining lines: ONLY the faithful translation.

Source text:
${chunkText}`
        : `Translate faithfully to ${targetLang}. ${toneInstruction}
Return ONLY the translated text with zero extra notes or commentary.

Source text:
${chunkText}`;

      const exec = await executeWithModelFallback({
        primaryModel: 'gemini-3.1-flash-lite',
        fallbackModel: 'gemini-4-hydrogen',
        run: async (model) =>
          ai.models.generateContent({
            model,
            contents: prompt,
            config: {
              thinkingConfig: {
                thinkingLevel: model === 'gemini-3.1-flash-lite' ? ThinkingLevel.MINIMAL : ThinkingLevel.LOW,
              },
            },
          }),
      });

      modelUsed = exec.modelUsed;
      if (exec.fallbackUsed) fallbackUsed = true;

      const rawOut = (exec.result.text || '').trim();
      if (isFirst && rawOut.includes('---')) {
        const sepIdx = rawOut.indexOf('---');
        const header = rawOut.slice(0, sepIdx);
        const match = header.match(/DETECTED_LANGUAGE:\s*(.+)/i);
        if (match?.[1]) {
          detectedLanguage = match[1].trim();
        }
        return rawOut.slice(sepIdx + 3).trim();
      }
      return rawOut;
    };

    // Process up to 3 chunks concurrently for huge documents while keeping order intact
    const translatedParts: string[] = new Array(chunks.length);
    const concurrency = 3;
    for (let i = 0; i < chunks.length; i += concurrency) {
      const batch = chunks.slice(i, i + concurrency);
      const batchResults = await Promise.all(
        batch.map((c, offset) => translateSingleChunk(c, i + offset)),
      );
      batchResults.forEach((resText, offset) => {
        translatedParts[i + offset] = resText;
      });
    }

    const translatedText = translatedParts.join('\n\n').trim();
    const completeness = assessTranslationCompleteness(cleanText, translatedText);
    const latencyMs = Math.round(performance.now() - startedAt);
    const notesSummary = `${detectedLanguage} -> ${targetLang} · ${safeTone} tone · ${chunks.length} chunk${
      chunks.length > 1 ? 's' : ''
    } · ${completeness.note}`;

    if (canCache && tKey && translatedText) {
      translationCache.set(tKey, {
        translatedText,
        detectedSourceLanguage: detectedLanguage,
        pronunciationOrNotes: notesSummary,
        model: modelUsed,
      });
    }

    telemetry.record({
      category: 'translate',
      model: modelUsed,
      durationMs: latencyMs,
      cacheHit: false,
      fallbackUsed,
      success: true,
    });

    res.json({
      translatedText,
      detectedSourceLanguage: detectedLanguage,
      pronunciationOrNotes: notesSummary,
      tone: safeTone,
      chunkCount: chunks.length,
      completeness,
      cacheHit: false,
      model: modelUsed,
      latencyMs,
      usage: quota.counters,
    });
  } catch (err) {
    const classified = classifyGeminiError(err);
    telemetry.record({
      category: 'translate',
      model: 'gemini-3.1-flash-lite',
      durationMs: Math.round(performance.now() - startedAt),
      cacheHit: false,
      fallbackUsed: false,
      success: false,
    });
    store.logError('/api/translate', classified.message);
    res.status(classified.status).json({ error: classified.message });
  }
});

app.post('/api/tts/stream', async (req, res) => {
  const caller = await getCallerSafe(req, res);
  if (!caller) return;

  const { text, voice = 'Zephyr', style = 'Warm, natural, clear bilingual assistant' } = req.body as {
    text?: string;
    voice?: AvatarVoice;
    style?: string;
  };

  if (!text || !text.trim()) {
    res.status(400).json({ error: 'Text for speech synthesis is required.' });
    return;
  }

  if (!hasGeminiKey()) {
    res.status(503).json({ error: 'GEMINI_API_KEY is not configured for TTS.' });
    return;
  }

  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');

  const sendEvent = (payload: Record<string, unknown>) => {
    res.write(`data: ${JSON.stringify(payload)}\n\n`);
  };

  const startedAt = performance.now();
  let firstChunkMs: number | null = null;
  let chunkCount = 0;

  try {
    const allowedVoices: AvatarVoice[] = ['Zephyr', 'Kore', 'Puck', 'Charon', 'Fenrir'];
    const safeVoice = allowedVoices.includes(voice) ? voice : 'Zephyr';

    const stream = await ttsAi.models.generateContentStream({
      model: 'gemini-3.8-flash-lite-tts',
      contents: [
        {
          role: 'user',
          parts: [
            {
              text: text.trim().slice(0, 2500),
              speechMetadata: { style },
            } as never,
          ],
        },
      ],
      config: {
        responseModalities: ['AUDIO'],
        speechConfig: {
          voiceConfig: {
            prebuiltVoiceConfig: { voiceName: safeVoice },
          },
        },
      },
    });

    for await (const chunk of stream) {
      const parts = chunk.candidates?.[0]?.content?.parts ?? [];
      for (const p of parts) {
        const b64 = p.inlineData?.data;
        if (b64) {
          if (firstChunkMs === null) {
            firstChunkMs = Math.round(performance.now() - startedAt);
          }
          chunkCount += 1;
          sendEvent({
            type: 'audio',
            data: b64,
            mimeType: p.inlineData?.mimeType || 'audio/l16;rate=24000',
          });
        }
      }
    }

    const totalMs = Math.round(performance.now() - startedAt);
    telemetry.record({
      category: 'tts',
      model: 'gemini-3.8-flash-lite-tts',
      durationMs: firstChunkMs ?? totalMs,
      firstTokenMs: firstChunkMs ?? totalMs,
      cacheHit: false,
      fallbackUsed: false,
      success: chunkCount > 0,
    });

    sendEvent({
      type: 'done',
      firstChunkMs: firstChunkMs ?? totalMs,
      totalMs,
      chunkCount,
    });
    res.end();
  } catch (err) {
    const classified = classifyGeminiError(err);
    telemetry.record({
      category: 'tts',
      model: 'gemini-3.8-flash-lite-tts',
      durationMs: Math.round(performance.now() - startedAt),
      cacheHit: false,
      fallbackUsed: false,
      success: false,
    });
    store.logError('/api/tts/stream', classified.message);
    sendEvent({ type: 'error', error: classified.message });
    res.end();
  }
});

app.post('/api/tts', async (req, res) => {
  const caller = await getCallerSafe(req, res);
  if (!caller) return;

  const { text, voice = 'Zephyr', style = 'Warm, natural, clear bilingual assistant' } = req.body as {
    text?: string;
    voice?: AvatarVoice;
    style?: string;
  };

  if (!text || !text.trim()) {
    res.status(400).json({ error: 'Text for speech synthesis is required.' });
    return;
  }

  const startedAt = performance.now();
  try {
    const allowedVoices: AvatarVoice[] = ['Zephyr', 'Kore', 'Puck', 'Charon', 'Fenrir'];
    const safeVoice = allowedVoices.includes(voice) ? voice : 'Zephyr';

    const response = await ttsAi.models.generateContent({
      model: 'gemini-3.8-flash-lite-tts',
      contents: [
        {
          role: 'user',
          parts: [
            {
              text: text.trim().slice(0, 2500),
              speechMetadata: { style },
            } as never,
          ],
        },
      ],
      config: {
        responseModalities: ['AUDIO'],
        speechConfig: {
          voiceConfig: {
            prebuiltVoiceConfig: { voiceName: safeVoice },
          },
        },
      },
    });

    const base64Audio = response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
    if (!base64Audio) {
      res.status(502).json({ error: 'TTS model returned no audio output.' });
      return;
    }

    const latencyMs = Math.round(performance.now() - startedAt);
    telemetry.record({
      category: 'tts',
      model: 'gemini-3.8-flash-lite-tts',
      durationMs: latencyMs,
      cacheHit: false,
      fallbackUsed: false,
      success: true,
    });

    res.json({
      audioBase64: base64Audio,
      mimeType: 'audio/wav',
      latencyMs,
    });
  } catch (err) {
    const classified = classifyGeminiError(err);
    telemetry.record({
      category: 'tts',
      model: 'gemini-3.8-flash-lite-tts',
      durationMs: Math.round(performance.now() - startedAt),
      cacheHit: false,
      fallbackUsed: false,
      success: false,
    });
    store.logError('/api/tts', classified.message);
    res.status(classified.status).json({ error: classified.message });
  }
});

app.post('/api/transcribe', upload.single('audio'), async (req, res) => {
  const caller = await getCallerSafe(req, res);
  if (!caller) return;

  const file = req.file;
  const summarizeMeeting = req.body?.summarizeMeeting === 'true';
  const language = req.body?.language === 'bn' ? 'bn' : 'en';

  if (!file) {
    res.status(400).json({ error: 'Audio file is required.' });
    return;
  }

  try {
    const base64 = file.buffer.toString('base64');
    const mime = file.mimetype || 'audio/webm';
    const transcribeRes = await ai.models.generateContent({
      model: 'gemini-3.5-transcribe',
      contents: {
        parts: [
          { inlineData: { mimeType: mime, data: base64 } },
          { text: 'Transcribe this audio accurately, preserving Bengali and English speech.' },
        ],
      },
    });
    const transcript = transcribeRes.text || '';

    let summary = '';
    let actionItems = '';
    if (summarizeMeeting && transcript.trim()) {
      const sumRes = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: `Create structured meeting notes from this transcript (${
          language === 'bn' ? 'in Bengali' : 'in English'
        }). Return JSON with "summary" (concise overview + key decisions) and "actionItems" (bullet list of tasks).\n\nTranscript:\n${transcript.slice(0, 30000)}`,
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              summary: { type: Type.STRING },
              actionItems: { type: Type.STRING },
            },
            required: ['summary', 'actionItems'],
          },
        },
      });
      const parsed = JSON.parse(sumRes.text || '{}') as { summary?: string; actionItems?: string };
      summary = parsed.summary || '';
      actionItems = parsed.actionItems || '';
    }

    res.json({ transcript, summary, actionItems });
  } catch (err) {
    const classified = classifyGeminiError(err);
    store.logError('/api/transcribe', classified.message);
    res.status(classified.status).json({ error: classified.message });
  }
});

app.post('/api/meetings/summarize', async (req, res) => {
  const caller = await getCallerSafe(req, res);
  if (!caller) return;

  const { transcript, consentConfirmed, language = 'en' } = req.body as {
    transcript?: string;
    consentConfirmed?: boolean;
    language?: AppLanguage;
  };

  if (!consentConfirmed) {
    res.status(400).json({ error: 'Participant recording consent must be confirmed first.' });
    return;
  }
  if (!transcript || !transcript.trim()) {
    res.status(400).json({ error: 'Meeting transcript text is required.' });
    return;
  }

  try {
    const sumRes = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: `Summarize this consented meeting transcript (${
        language === 'bn' ? 'in Bengali' : 'in English'
      }). Return JSON with "summary" and "actionItems".\n\nTranscript:\n${transcript.slice(0, 40000)}`,
      config: {
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            summary: { type: Type.STRING },
            actionItems: { type: Type.STRING },
          },
          required: ['summary', 'actionItems'],
        },
      },
    });
    const parsed = JSON.parse(sumRes.text || '{}') as { summary?: string; actionItems?: string };
    res.json({
      summary: parsed.summary || '',
      actionItems: parsed.actionItems || '',
    });
  } catch (err) {
    const classified = classifyGeminiError(err);
    store.logError('/api/meetings/summarize', classified.message);
    res.status(classified.status).json({ error: classified.message });
  }
});

app.post('/api/studio/image', async (req, res) => {
  const caller = await getCallerSafe(req, res);
  if (!caller) return;

  if (!store.state.features.imageStudioEnabled) {
    res.status(403).json({ error: 'Image Studio is disabled by the administrator.' });
    return;
  }

  const { mode = 'generate', prompt, style = 'photorealistic', aspectRatio = '1:1', referenceImageBase64, referenceMimeType } =
    req.body as {
      mode?: 'enhance' | 'generate' | 'edit';
      prompt?: string;
      style?: string;
      aspectRatio?: '1:1' | '16:9' | '9:16' | '4:3' | '3:4';
      referenceImageBase64?: string;
      referenceMimeType?: string;
    };

  if (!prompt || !prompt.trim()) {
    res.status(400).json({ error: 'Prompt is required.' });
    return;
  }

  const quota = checkAndIncrementQuota(store.state, caller.userId, 'studioActions', 1, {
    email: caller.email,
    displayName: caller.displayName,
  });
  store.save();
  if (!quota.allowed) {
    res.status(429).json({ error: quota.error, usage: quota.counters });
    return;
  }

  try {
    if (mode === 'enhance') {
      const enhanced = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: `Enhance this image generation prompt for studio-quality results in ${style} style. Return only the improved English prompt.\n\nOriginal prompt: ${prompt.trim()}`,
      });
      res.json({ enhancedPrompt: enhanced.text?.trim() || prompt.trim(), usage: quota.counters });
      return;
    }

    const parts: Array<Record<string, unknown>> = [];
    if (mode === 'edit' && referenceImageBase64) {
      parts.push({
        inlineData: {
          data: referenceImageBase64.replace(/^data:image\/\w+;base64,/, ''),
          mimeType: referenceMimeType || 'image/png',
        },
      });
    }
    parts.push({ text: `${prompt.trim()}. Visual style: ${style}.` });

    const response = await ai.models.generateContent({
      model: 'gemini-3.1-flash-lite-image',
      contents: { parts: parts as never },
      config: {
        imageConfig: { aspectRatio },
      },
    });

    for (const part of response.candidates?.[0]?.content?.parts ?? []) {
      if (part.inlineData?.data) {
        const mime = part.inlineData.mimeType ?? 'image/png';
        res.json({
          imageUrl: `data:${mime};base64,${part.inlineData.data}`,
          usage: quota.counters,
        });
        return;
      }
    }

    res.status(502).json({ error: 'No image data returned by model.', usage: quota.counters });
  } catch (err) {
    const classified = classifyGeminiError(err);
    store.logError('/api/studio/image', classified.message);
    res.status(classified.status).json({
      error: classified.message,
      paidKeyRequired: true,
      usage: quota.counters,
    });
  }
});

app.post('/api/studio/video', async (req, res) => {
  const caller = await getCallerSafe(req, res);
  if (!caller) return;

  if (!store.state.features.videoStudioEnabled) {
    res.status(403).json({ error: 'Video Studio is disabled by the administrator.' });
    return;
  }

  const { mode = 'plan', prompt, aspectRatio = '16:9', duration = '5s', referenceImageBase64, referenceMimeType } =
    req.body as {
      mode?: 'plan' | 'generate';
      prompt?: string;
      aspectRatio?: '16:9' | '9:16';
      duration?: string;
      referenceImageBase64?: string;
      referenceMimeType?: string;
    };

  if (!prompt || !prompt.trim()) {
    res.status(400).json({ error: 'Video prompt is required.' });
    return;
  }

  const quota = checkAndIncrementQuota(store.state, caller.userId, 'studioActions', 1, {
    email: caller.email,
    displayName: caller.displayName,
  });
  store.save();
  if (!quota.allowed) {
    res.status(429).json({ error: quota.error, usage: quota.counters });
    return;
  }

  try {
    if (mode === 'plan') {
      const planRes = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: `Create a detailed scene-by-scene video production plan and refined Omni/Veo prompt for: "${prompt.trim()}". Target aspect ratio: ${aspectRatio}, duration: ${duration}. Include camera angles, lighting, sound cues, and shot breakdown.`,
      });
      res.json({
        status: 'planned',
        storyboard: planRes.text || '',
        usage: quota.counters,
      });
      return;
    }

    const input: unknown = referenceImageBase64
      ? [
          {
            type: 'image',
            mime_type: referenceMimeType || 'image/png',
            data: referenceImageBase64.replace(/^data:image\/\w+;base64,/, ''),
          },
          { type: 'text', text: prompt.trim() },
        ]
      : prompt.trim();

    const interaction = await ai.interactions.create(
      {
        model: 'gemini-omni-1.2-flash',
        input: input as never,
        background: false,
        store: false,
        stream: false,
        response_format: {
          type: 'video',
          aspect_ratio: aspectRatio,
          duration: duration as never,
          resolution: '720p',
        } as never,
      },
      { timeout: 240000 },
    );

    const videoPart = interaction.output_video;
    if (videoPart?.data) {
      res.json({
        status: 'completed',
        videoUrl: `data:${videoPart.mime_type || 'video/mp4'};base64,${videoPart.data}`,
        usage: quota.counters,
      });
      return;
    }

    res.status(502).json({ status: 'failed', error: 'Video model returned no output.', usage: quota.counters });
  } catch (err) {
    const classified = classifyGeminiError(err);
    store.logError('/api/studio/video', classified.message);
    res.status(classified.status).json({
      status: 'failed',
      error: classified.message,
      paidKeyRequired: true,
      usage: quota.counters,
    });
  }
});

app.post('/api/studio/code', async (req, res) => {
  const caller = await getCallerSafe(req, res);
  if (!caller) return;

  if (!store.state.features.codingStudioEnabled) {
    res.status(403).json({ error: 'Coding Studio is disabled by the administrator.' });
    return;
  }

  const { action = 'generate', language = 'HTML/CSS/JS', prompt, currentCode = '' } = req.body as {
    action?: 'generate' | 'explain' | 'debug';
    language?: string;
    prompt?: string;
    currentCode?: string;
  };

  if (!prompt?.trim() && !currentCode.trim()) {
    res.status(400).json({ error: 'Provide a coding prompt or code snippet.' });
    return;
  }

  const quota = checkAndIncrementQuota(store.state, caller.userId, 'studioActions', 1, {
    email: caller.email,
    displayName: caller.displayName,
  });
  store.save();
  if (!quota.allowed) {
    res.status(429).json({ error: quota.error, usage: quota.counters });
    return;
  }

  try {
    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: `Action: ${action}. Target language/framework: ${language}.
User instruction: ${prompt || 'Analyze the provided code.'}
Current code:
\`\`\`
${currentCode.slice(0, 25000)}
\`\`\`
Return JSON with:
- "code": clean updated source code (or original if only explaining)
- "explanation": clear explanation or debugging fix notes
- "previewHtml": a complete self-contained HTML5 document (with inline <style> and <script>) that can run safely inside a sandboxed iframe if this is HTML/CSS/JS/React UI (for Python or non-browser code, provide an interactive HTML visualization or terminal output explanation).`,
      config: {
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            code: { type: Type.STRING },
            explanation: { type: Type.STRING },
            previewHtml: { type: Type.STRING },
          },
          required: ['code', 'explanation', 'previewHtml'],
        },
      },
    });
    const parsed = JSON.parse(response.text || '{}') as {
      code?: string;
      explanation?: string;
      previewHtml?: string;
    };
    res.json({
      code: parsed.code || currentCode,
      explanation: parsed.explanation || '',
      previewHtml: parsed.previewHtml || '',
      usage: quota.counters,
    });
  } catch (err) {
    const classified = classifyGeminiError(err);
    store.logError('/api/studio/code', classified.message);
    res.status(classified.status).json({ error: classified.message });
  }
});

app.post('/api/education', async (req, res) => {
  const caller = await getCallerSafe(req, res);
  if (!caller) return;

  const { mode = 'explain', topic, level = 'High School', language = 'bn', documentText = '' } = req.body as {
    mode?: 'explain' | 'quiz' | 'study-plan';
    topic?: string;
    level?: string;
    language?: AppLanguage;
    documentText?: string;
  };

  if (!topic || !topic.trim()) {
    res.status(400).json({ error: 'Topic or question is required.' });
    return;
  }

  const quota = checkAndIncrementQuota(store.state, caller.userId, 'chatMessages', 1, {
    email: caller.email,
    displayName: caller.displayName,
  });
  store.save();
  if (!quota.allowed) {
    res.status(429).json({ error: quota.error, usage: quota.counters });
    return;
  }

  try {
    const langText = language === 'bn' ? 'Bengali (বাংলা)' : 'English';
    const docBlock = documentText ? `\nReference Document Excerpt:\n${documentText.slice(0, 15000)}` : '';

    if (mode === 'quiz') {
      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: `Generate a 5-question multiple-choice quiz on "${topic.trim()}" for ${level} level in ${langText}.${docBlock}`,
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              title: { type: Type.STRING },
              questions: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    question: { type: Type.STRING },
                    options: { type: Type.ARRAY, items: { type: Type.STRING } },
                    correctIndex: { type: Type.INTEGER },
                    explanation: { type: Type.STRING },
                  },
                  required: ['question', 'options', 'correctIndex', 'explanation'],
                },
              },
            },
            required: ['title', 'questions'],
          },
        },
      });
      res.json({ quiz: JSON.parse(response.text || '{}'), usage: quota.counters });
      return;
    }

    const promptText =
      mode === 'study-plan'
        ? `Create a practical 7-day study plan in ${langText} for "${topic.trim()}" at ${level} level with daily goals, practice exercises, and milestones.${docBlock}`
        : `As a personal AI teacher, explain "${topic.trim()}" step-by-step in ${langText} for ${level} level. Include intuitive examples and key formulas/rules.${docBlock}`;

    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: promptText,
    });
    res.json({ lesson: response.text || '', usage: quota.counters });
  } catch (err) {
    const classified = classifyGeminiError(err);
    store.logError('/api/education', classified.message);
    res.status(classified.status).json({ error: classified.message });
  }
});

app.post('/api/billing/checkout', async (req, res) => {
  const caller = await getCallerSafe(req, res);
  if (!caller) return;

  const { ownerConsent } = req.body as { ownerConsent?: boolean };
  if (!ownerConsent) {
    res.status(400).json({
      connected: false,
      error: 'Authorized account owner or guardian confirmation is required before billing.',
    });
    return;
  }

  const stripeKey = process.env.STRIPE_SECRET_KEY;
  if (!stripeKey || !stripeKey.trim()) {
    res.status(503).json({
      connected: false,
      error:
        'Stripe Payment Provider is Not Connected. Configure STRIPE_SECRET_KEY in Settings > Secrets to enable live subscription checkout.',
    });
    return;
  }

  res.status(501).json({
    connected: true,
    error: 'Configure Stripe Price IDs and webhook endpoint to complete live checkout.',
  });
});

app.get('/api/admin/overview', async (req, res) => {
  const caller = await getCallerSafe(req, res);
  if (!caller) return;
  if (!caller.isAdmin) {
    res.status(403).json({ error: 'Admin authorization required.' });
    return;
  }

  const usersList = Object.values(store.state.users);
  const totalBytes = usersList.reduce((sum, u) => sum + u.totalBytesStored, 0);
  const activeToday = usersList.filter((u) => Date.now() - u.lastActiveAt < 24 * 60 * 60 * 1000).length;

  res.json({
    totalUsers: usersList.length,
    activeUsers: activeToday,
    totalStorageBytes: totalBytes,
    users: usersList.slice(0, 100),
    errors: store.state.errors.slice(0, 50),
    features: store.state.features,
    services: getServiceHealth(),
  });
});

app.post('/api/admin/user-plan', async (req, res) => {
  const caller = await getCallerSafe(req, res);
  if (!caller) return;
  if (!caller.isAdmin) {
    res.status(403).json({ error: 'Admin authorization required.' });
    return;
  }
  const { targetUserId, plan } = req.body as { targetUserId?: string; plan?: 'free' | 'premium' };
  if (!targetUserId || (plan !== 'free' && plan !== 'premium')) {
    res.status(400).json({ error: 'Valid targetUserId and plan ("free" or "premium") required.' });
    return;
  }
  const rec = store.state.users[targetUserId];
  if (!rec) {
    res.status(404).json({ error: 'User record not found.' });
    return;
  }
  rec.plan = plan;
  store.save();
  res.json({ ok: true, user: rec });
});

app.post('/api/admin/features', async (req, res) => {
  const caller = await getCallerSafe(req, res);
  if (!caller) return;
  if (!caller.isAdmin) {
    res.status(403).json({ error: 'Admin authorization required.' });
    return;
  }
  const updates = req.body as Partial<typeof store.state.features>;
  store.state.features = {
    webSearchEnabled: updates.webSearchEnabled ?? store.state.features.webSearchEnabled,
    voiceCallEnabled: updates.voiceCallEnabled ?? store.state.features.voiceCallEnabled,
    videoCallEnabled: updates.videoCallEnabled ?? store.state.features.videoCallEnabled,
    imageStudioEnabled: updates.imageStudioEnabled ?? store.state.features.imageStudioEnabled,
    videoStudioEnabled: updates.videoStudioEnabled ?? store.state.features.videoStudioEnabled,
    codingStudioEnabled: updates.codingStudioEnabled ?? store.state.features.codingStudioEnabled,
  };
  store.save();
  res.json({ ok: true, features: store.state.features });
});

const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws/live' });

wss.on('connection', async (clientWs: WebSocket, req) => {
  const url = new URL(req.url || '/ws/live', `http://${req.headers.host || 'localhost'}`);
  const mode = url.searchParams.get('mode') || 'voice'; // 'voice' | 'video' | 'translate' | 'transcribe'
  const voice = (url.searchParams.get('voice') || 'Zephyr') as AvatarVoice;
  const language = url.searchParams.get('lang') === 'bn' ? 'bn' : 'en';
  const targetLang = url.searchParams.get('targetLang') || 'en';

  if (!hasGeminiKey()) {
    clientWs.send(
      JSON.stringify({
        type: 'error',
        error: 'GEMINI_API_KEY is not configured. Live Voice & Video require GEMINI_API_KEY.',
      }),
    );
    clientWs.close();
    return;
  }

  let liveSession: Awaited<ReturnType<typeof liveAi.live.connect>> | null = null;

  try {
    if (mode === 'translate') {
      liveSession = await liveAi.live.connect({
        model: 'gemini-4-live-translate',
        config: {
          responseModalities: [Modality.AUDIO],
          inputAudioTranscription: {},
          outputAudioTranscription: {},
          translationConfig: {
            targetLanguageCode: targetLang,
            echoTargetLanguage: false,
          },
        } as never,
        callbacks: {
          onmessage: (message: LiveServerMessage) => {
            const content = message.serverContent;
            if (content?.inputTranscription?.text) {
              clientWs.send(JSON.stringify({ type: 'inputTranscript', text: content.inputTranscription.text }));
            }
            if (content?.outputTranscription?.text) {
              clientWs.send(JSON.stringify({ type: 'outputTranscript', text: content.outputTranscription.text }));
            }
            for (const part of content?.modelTurn?.parts ?? []) {
              if (part.inlineData?.data) {
                clientWs.send(JSON.stringify({ type: 'audio', data: part.inlineData.data }));
              }
            }
            if (content?.interrupted) {
              clientWs.send(JSON.stringify({ type: 'interrupted' }));
            }
          },
          onerror: (err) => {
            clientWs.send(JSON.stringify({ type: 'error', error: String(err) }));
          },
        },
      });
    } else if (mode === 'transcribe') {
      liveSession = await liveAi.live.connect({
        model: 'gemini-3.5-transcribe-live',
        config: {
          responseModalities: [Modality.TEXT],
          inputAudioTranscription: { languageCodes: [] },
        } as never,
        callbacks: {
          onmessage: (message: LiveServerMessage) => {
            const content = message.serverContent;
            if (content?.interimInputTranscription?.text) {
              clientWs.send(
                JSON.stringify({ type: 'interimTranscript', text: content.interimInputTranscription.text }),
              );
            }
            if (content?.inputTranscription?.text) {
              clientWs.send(JSON.stringify({ type: 'inputTranscript', text: content.inputTranscription.text }));
            }
          },
          onerror: (err) => {
            clientWs.send(JSON.stringify({ type: 'error', error: String(err) }));
          },
        },
      });
    } else {
      const langPrompt =
        language === 'bn'
          ? 'You are NASIR AI, a warm Digital Human Assistant. Reply concisely and naturally in Bengali (বাংলা) or English matching the user, without long filler intros.'
          : 'You are NASIR AI, a warm Digital Human Assistant. Reply clearly, concisely, and naturally in English or Bengali matching the user, without long filler intros.';

      liveSession = await liveAi.live.connect({
        model: 'gemini-4-live',
        config: {
          responseModalities: [Modality.AUDIO],
          thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL },
          inputAudioTranscription: {},
          outputAudioTranscription: {},
          speechConfig: {
            voiceConfig: { prebuiltVoiceConfig: { voiceName: voice } },
          },
          systemInstruction: langPrompt,
        } as never,
        callbacks: {
          onmessage: (message: LiveServerMessage) => {
            const content = message.serverContent;
            if (content?.inputTranscription?.text) {
              clientWs.send(JSON.stringify({ type: 'inputTranscript', text: content.inputTranscription.text }));
            }
            if (content?.outputTranscription?.text) {
              clientWs.send(JSON.stringify({ type: 'outputTranscript', text: content.outputTranscription.text }));
            }
            for (const part of content?.modelTurn?.parts ?? []) {
              if (part.inlineData?.data) {
                clientWs.send(JSON.stringify({ type: 'audio', data: part.inlineData.data }));
              }
            }
            if (content?.interrupted) {
              clientWs.send(JSON.stringify({ type: 'interrupted' }));
            }
            if (content?.turnComplete) {
              clientWs.send(JSON.stringify({ type: 'turnComplete' }));
            }
          },
          onerror: (err) => {
            clientWs.send(JSON.stringify({ type: 'error', error: String(err) }));
          },
        },
      });
    }

    clientWs.send(JSON.stringify({ type: 'ready', mode }));
  } catch (err) {
    const classified = classifyGeminiError(err);
    store.logError('/ws/live', classified.message);
    clientWs.send(JSON.stringify({ type: 'error', error: classified.message }));
    clientWs.close();
    return;
  }

  clientWs.on('message', (raw) => {
    try {
      const msg = JSON.parse(raw.toString()) as {
        type?: string;
        ts?: number;
        audio?: string;
        video?: string;
        text?: string;
      };
      if (msg.type === 'ping') {
        clientWs.send(JSON.stringify({ type: 'pong', ts: msg.ts ?? Date.now() }));
        return;
      }
      if (!liveSession) return;
      if (msg.audio) {
        liveSession.sendRealtimeInput({
          audio: { data: msg.audio, mimeType: 'audio/pcm;rate=16000' },
        });
      }
      if (msg.video) {
        liveSession.sendRealtimeInput({
          video: { data: msg.video, mimeType: 'image/jpeg' },
        });
      }
      if (msg.text) {
        liveSession.sendRealtimeInput({ text: msg.text });
      }
    } catch {
      // ignore malformed frames
    }
  });

  clientWs.on('close', () => {
    try {
      liveSession?.close();
    } catch {
      // ignore
    }
    liveSession = null;
  });
});

async function startServer() {
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`NASIR AI server listening on http://localhost:${PORT}`);
  });
}

startServer();
