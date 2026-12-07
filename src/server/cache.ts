import type {
  DocumentChunk,
  DocumentQueryHit,
  PerformanceTelemetryResponse,
  TelemetryEventRecord,
  TelemetryOperationStats,
} from '../shared/types';

/* -------------------------------------------------------------------------- */
/* 1. Privacy-First Safe Response Cache (LRU + TTL)                           */
/* -------------------------------------------------------------------------- */

const SENSITIVE_OR_PERSONAL_REGEX =
  /(\b(password|passcode|secret|token|api[_\s-]?key|otp|pin|cvv|ssn|nid|passport|credit card|bank account|salary|medical|prescription)\b|\bmy\s+(name|email|phone|address|age|birthday|job)\b|পাসওয়ার্ড|ওটিপি|ব্যাংক|গোপন|আমার\s+(নাম|ঠিকানা|ফোন))/i;

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
  createdAt: number;
}

export function isCacheEligible(params: {
  historyCount: number;
  memoryEnabled: boolean;
  activeMemoriesCount: number;
  attachmentCount: number;
  hasVisionFrame: boolean;
  useWebSearch: boolean;
  message: string;
}): boolean {
  if (params.historyCount > 0) return false;
  if (params.attachmentCount > 0) return false;
  if (params.hasVisionFrame) return false;
  if (params.useWebSearch) return false;
  if (params.memoryEnabled && params.activeMemoriesCount > 0) return false;
  if (SENSITIVE_OR_PERSONAL_REGEX.test(params.message)) return false;
  if (params.message.trim().length > 2000) return false;
  return true;
}

export class SafeLruTtlCache<T> {
  private map = new Map<string, CacheEntry<T>>();
  private readonly maxEntries: number;
  private readonly ttlMs: number;

  constructor(opts?: { maxEntries?: number; ttlMs?: number }) {
    this.maxEntries = opts?.maxEntries ?? 250;
    this.ttlMs = opts?.ttlMs ?? 15 * 60 * 1000;
  }

  public get(key: string): T | null {
    const entry = this.map.get(key);
    if (!entry) return null;
    if (Date.now() > entry.expiresAt) {
      this.map.delete(key);
      return null;
    }
    // Refresh LRU order
    this.map.delete(key);
    this.map.set(key, entry);
    return entry.value;
  }

  public set(key: string, value: T, customTtlMs?: number): void {
    if (this.map.has(key)) {
      this.map.delete(key);
    } else if (this.map.size >= this.maxEntries) {
      const oldestKey = this.map.keys().next().value;
      if (oldestKey !== undefined) {
        this.map.delete(oldestKey);
      }
    }
    const now = Date.now();
    this.map.set(key, {
      value,
      createdAt: now,
      expiresAt: now + (customTtlMs ?? this.ttlMs),
    });
  }

  public clear(): void {
    this.map.clear();
  }

  public size(): number {
    return this.map.size;
  }
}

export function normalizeCacheKey(parts: Record<string, string | undefined>): string {
  return Object.entries(parts)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${k}=${(v || '').trim().replace(/\s+/g, ' ').toLowerCase()}`)
    .join('|');
}

/* -------------------------------------------------------------------------- */
/* 2. Document Chunk Indexing & Semantic/Keyword Scoring                      */
/* -------------------------------------------------------------------------- */

const STOP_WORDS = new Set([
  'the',
  'is',
  'a',
  'an',
  'and',
  'or',
  'of',
  'to',
  'in',
  'for',
  'on',
  'with',
  'that',
  'this',
  'what',
  'how',
  'why',
  'when',
  'where',
  'who',
  'from',
  'about',
  'into',
  'are',
  'was',
  'were',
  'এটি',
  'ও',
  'এবং',
  'কী',
  'কি',
  'কেন',
  'কোথায়',
  'থেকে',
  'জন্য',
  'হয়',
  'করে',
]);

export function tokenizeForSearch(text: string): string[] {
  const normalized = text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ');
  const tokens = normalized
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2 && !STOP_WORDS.has(t));
  return tokens;
}

export function chunkDocumentText(
  fileId: string,
  fileName: string,
  text: string,
  chunkSize = 900,
  overlap = 150,
): DocumentChunk[] {
  const clean = text.trim();
  if (!clean) return [];

  const chunks: DocumentChunk[] = [];
  const step = Math.max(200, chunkSize - overlap);
  let pos = 0;
  let index = 0;

  while (pos < clean.length && index < 200) {
    let end = Math.min(clean.length, pos + chunkSize);
    if (end < clean.length) {
      const nextBreak = clean.lastIndexOf('\n', end);
      const spaceBreak = clean.lastIndexOf(' ', end);
      if (nextBreak > pos + chunkSize * 0.5) {
        end = nextBreak;
      } else if (spaceBreak > pos + chunkSize * 0.5) {
        end = spaceBreak;
      }
    }

    const slice = clean.slice(pos, end).trim();
    if (slice) {
      chunks.push({
        chunkId: `${fileId}_c${index}`,
        fileId,
        fileName,
        index,
        text: slice,
        charStart: pos,
        charEnd: end,
      });
      index += 1;
    }
    if (end >= clean.length) break;
    pos = Math.max(pos + 1, end - overlap);
  }

  return chunks;
}

export function searchIndexedDocument(
  chunks: DocumentChunk[],
  query: string,
  topK = 5,
): DocumentQueryHit[] {
  if (chunks.length === 0) return [];
  const queryTokens = tokenizeForSearch(query);
  const rawLowerQuery = query.trim().toLowerCase();

  if (queryTokens.length === 0) {
    return chunks.slice(0, topK).map((chunk, i) => ({ chunk, score: 1 - i * 0.05 }));
  }

  // Document frequency across chunks for IDF weighting
  const df = new Map<string, number>();
  const chunkTokenSets = chunks.map((chunk) => {
    const toks = tokenizeForSearch(chunk.text);
    const unique = new Set(toks);
    for (const u of unique) {
      df.set(u, (df.get(u) ?? 0) + 1);
    }
    return { chunk, toks };
  });

  const N = chunks.length;
  const scored: DocumentQueryHit[] = [];

  for (const { chunk, toks } of chunkTokenSets) {
    const lowerText = chunk.text.toLowerCase();
    let score = 0;

    // Exact phrase match bonus
    if (rawLowerQuery.length >= 4 && lowerText.includes(rawLowerQuery)) {
      score += 8;
    }

    const tfMap = new Map<string, number>();
    for (const t of toks) {
      tfMap.set(t, (tfMap.get(t) ?? 0) + 1);
    }

    for (const qt of queryTokens) {
      const freq = tfMap.get(qt) ?? 0;
      if (freq > 0) {
        const idf = Math.log(1 + N / (1 + (df.get(qt) ?? 1)));
        score += (1 + Math.log(freq)) * (1 + idf);
      } else {
        // Substring prefix match (helpful for inflected Bengali/English roots)
        for (const [ct, cFreq] of tfMap.entries()) {
          if (ct.startsWith(qt) || (qt.length >= 4 && ct.includes(qt))) {
            score += 0.6 * Math.min(2, cFreq);
            break;
          }
        }
      }
    }

    if (score > 0) {
      scored.push({ chunk, score: Number(score.toFixed(3)) });
    }
  }

  scored.sort((a, b) => b.score - a.score);

  if (scored.length === 0) {
    // Fallback to leading overview chunks when question is broad ("summarize this")
    return chunks.slice(0, Math.min(topK, 3)).map((chunk, idx) => ({
      chunk,
      score: Number((0.2 - idx * 0.02).toFixed(3)),
    }));
  }

  return scored.slice(0, topK);
}

export class DocumentIndexRegistry {
  private store = new SafeLruTtlCache<DocumentChunk[]>({
    maxEntries: 200,
    ttlMs: 24 * 60 * 60 * 1000,
  });

  public indexDocument(userId: string, fileId: string, fileName: string, text: string): DocumentChunk[] {
    const chunks = chunkDocumentText(fileId, fileName, text);
    this.store.set(`${userId}:${fileId}`, chunks);
    return chunks;
  }

  public getChunks(userId: string, fileId: string): DocumentChunk[] | null {
    return this.store.get(`${userId}:${fileId}`);
  }
}

/* -------------------------------------------------------------------------- */
/* 3. Real Performance Telemetry Tracker (Zero Fake Metrics)                  */
/* -------------------------------------------------------------------------- */

function summarizeSamples(samples: number[]): TelemetryOperationStats {
  if (samples.length === 0) {
    return {
      count: 0,
      avgMs: null,
      p95Ms: null,
      lastMs: null,
      minMs: null,
      maxMs: null,
    };
  }
  const sorted = [...samples].sort((a, b) => a - b);
  const sum = samples.reduce((acc, v) => acc + v, 0);
  const p95Idx = Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95));

  return {
    count: samples.length,
    avgMs: Math.round(sum / samples.length),
    p95Ms: Math.round(sorted[p95Idx]),
    lastMs: Math.round(samples[samples.length - 1]),
    minMs: Math.round(sorted[0]),
    maxMs: Math.round(sorted[sorted.length - 1]),
  };
}

export class RealTelemetryTracker {
  private readonly startedAt = Date.now();
  private readonly maxSamples = 200;

  private chatSamples: number[] = [];
  private firstTokenSamples: number[] = [];
  private ttsSamples: number[] = [];
  private fileSamples: number[] = [];
  private translateSamples: number[] = [];
  private searchSamples: number[] = [];
  private visionSamples: number[] = [];

  private totalRequests = 0;
  private successfulRequests = 0;
  private failedRequests = 0;
  private cacheHits = 0;
  private cacheChecks = 0;
  private fallbackCount = 0;
  private modelUsage: Record<string, number> = {};
  private recentEvents: TelemetryEventRecord[] = [];

  private pushSample(arr: number[], valueMs: number) {
    if (!Number.isFinite(valueMs) || valueMs < 0) return;
    arr.push(valueMs);
    if (arr.length > this.maxSamples) arr.shift();
  }

  public recordCacheCheck(hit: boolean): void {
    this.cacheChecks += 1;
    if (hit) this.cacheHits += 1;
  }

  public record(event: Omit<TelemetryEventRecord, 'id' | 'timestamp'>): void {
    this.totalRequests += 1;
    if (event.success) this.successfulRequests += 1;
    else this.failedRequests += 1;

    if (event.fallbackUsed) this.fallbackCount += 1;
    if (event.model) {
      this.modelUsage[event.model] = (this.modelUsage[event.model] ?? 0) + 1;
    }

    if (event.success) {
      switch (event.category) {
        case 'chat':
          this.pushSample(this.chatSamples, event.durationMs);
          if (typeof event.firstTokenMs === 'number') {
            this.pushSample(this.firstTokenSamples, event.firstTokenMs);
          }
          break;
        case 'tts':
          this.pushSample(this.ttsSamples, event.durationMs);
          break;
        case 'file':
          this.pushSample(this.fileSamples, event.durationMs);
          break;
        case 'translate':
          this.pushSample(this.translateSamples, event.durationMs);
          break;
        case 'search':
          this.pushSample(this.searchSamples, event.durationMs);
          break;
        case 'vision':
          this.pushSample(this.visionSamples, event.durationMs);
          break;
      }
    }

    this.recentEvents.unshift({
      ...event,
      durationMs: Math.round(event.durationMs),
      firstTokenMs: typeof event.firstTokenMs === 'number' ? Math.round(event.firstTokenMs) : undefined,
      id: `evt_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      timestamp: Date.now(),
    });
    if (this.recentEvents.length > 40) {
      this.recentEvents.length = 40;
    }
  }

  public snapshot(): PerformanceTelemetryResponse {
    const availability =
      this.totalRequests > 0
        ? Number(((this.successfulRequests / this.totalRequests) * 100).toFixed(1))
        : null;
    const errorRate =
      this.totalRequests > 0
        ? Number(((this.failedRequests / this.totalRequests) * 100).toFixed(1))
        : null;
    const cacheRate =
      this.cacheChecks > 0
        ? Number(((this.cacheHits / this.cacheChecks) * 100).toFixed(1))
        : null;

    return {
      uptimeSec: Math.round((Date.now() - this.startedAt) / 1000),
      totalRequests: this.totalRequests,
      successfulRequests: this.successfulRequests,
      failedRequests: this.failedRequests,
      apiAvailabilityPct: availability,
      errorRatePct: errorRate,
      cacheHits: this.cacheHits,
      cacheChecks: this.cacheChecks,
      cacheHitRatePct: cacheRate,
      fallbackCount: this.fallbackCount,
      modelUsage: { ...this.modelUsage },
      metrics: {
        chatResponse: summarizeSamples(this.chatSamples),
        firstToken: summarizeSamples(this.firstTokenSamples),
        voiceResponse: summarizeSamples(this.ttsSamples),
        fileProcessing: summarizeSamples(this.fileSamples),
        translation: summarizeSamples(this.translateSamples),
        webSearch: summarizeSamples(this.searchSamples),
        visionAnalysis: summarizeSamples(this.visionSamples),
      },
      recentEvents: [...this.recentEvents],
    };
  }
}
