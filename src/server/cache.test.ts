import test from 'node:test';
import assert from 'node:assert/strict';
import {
  chunkDocumentText,
  isCacheEligible,
  normalizeCacheKey,
  RealTelemetryTracker,
  SafeLruTtlCache,
  searchIndexedDocument,
} from './cache';

test('isCacheEligible rejects private, stateful, web-search, and memory-backed requests', () => {
  assert.equal(
    isCacheEligible({
      historyCount: 0,
      memoryEnabled: false,
      activeMemoriesCount: 0,
      attachmentCount: 0,
      hasVisionFrame: false,
      useWebSearch: false,
      message: 'What is the capital of Bangladesh?',
    }),
    true,
  );

  // Rejects active personal memories
  assert.equal(
    isCacheEligible({
      historyCount: 0,
      memoryEnabled: true,
      activeMemoriesCount: 2,
      attachmentCount: 0,
      hasVisionFrame: false,
      useWebSearch: false,
      message: 'What is the capital of Bangladesh?',
    }),
    false,
  );

  // Rejects multi-turn conversation history
  assert.equal(
    isCacheEligible({
      historyCount: 2,
      memoryEnabled: false,
      activeMemoriesCount: 0,
      attachmentCount: 0,
      hasVisionFrame: false,
      useWebSearch: false,
      message: 'Tell me more about it',
    }),
    false,
  );

  // Rejects sensitive keywords
  assert.equal(
    isCacheEligible({
      historyCount: 0,
      memoryEnabled: false,
      activeMemoriesCount: 0,
      attachmentCount: 0,
      hasVisionFrame: false,
      useWebSearch: false,
      message: 'Here is my password and OTP token',
    }),
    false,
  );
});

test('SafeLruTtlCache evicts oldest entry at capacity and respects TTL', async () => {
  const cache = new SafeLruTtlCache<string>({ maxEntries: 2, ttlMs: 50 });
  cache.set('k1', 'v1');
  cache.set('k2', 'v2');
  cache.get('k1'); // touch k1 so k2 is oldest
  cache.set('k3', 'v3');
  assert.equal(cache.get('k2'), null);
  assert.equal(cache.get('k1'), 'v1');
  assert.equal(cache.get('k3'), 'v3');

  await new Promise((r) => setTimeout(r, 70));
  assert.equal(cache.get('k1'), null);
});

test('normalizeCacheKey creates deterministic case-insensitive keys', () => {
  const a = normalizeCacheKey({ u: 'User1', prompt: '  Hello   World ' });
  const b = normalizeCacheKey({ prompt: 'hello world', u: 'user1' });
  assert.equal(a, b);
});

test('chunkDocumentText and searchIndexedDocument rank relevant chunks highest', () => {
  const text = [
    'Section 1: Overview of Q1 weather and office relocation logistics in Dhaka.',
    'Section 2: Financial Audit Revenue for Q4 was $4.2 Million with 18% net margin.',
    'Section 3: Employee Cafeteria menu updates and parking schedule.',
  ].join('\n\n');

  const chunks = chunkDocumentText('file_1', 'report.txt', text, 90, 10);
  assert.ok(chunks.length >= 2);
  const hits = searchIndexedDocument(chunks, 'What was Q4 Financial Audit Revenue?', 2);
  assert.ok(hits.length >= 1);
  assert.ok(hits[0].chunk.text.includes('4.2 Million'));
});

test('RealTelemetryTracker returns null averages when 0 samples exist and accurate stats when recorded', () => {
  const tracker = new RealTelemetryTracker();
  const emptySnap = tracker.snapshot();
  assert.equal(emptySnap.metrics.chatResponse.avgMs, null);
  assert.equal(emptySnap.apiAvailabilityPct, null);

  tracker.record({
    category: 'chat',
    model: 'gemini-3.1-flash-lite',
    durationMs: 420,
    firstTokenMs: 180,
    cacheHit: false,
    fallbackUsed: false,
    success: true,
  });
  tracker.record({
    category: 'chat',
    model: 'gemini-4-hydrogen',
    durationMs: 980,
    firstTokenMs: 320,
    cacheHit: false,
    fallbackUsed: true,
    success: true,
  });

  const snap = tracker.snapshot();
  assert.equal(snap.totalRequests, 2);
  assert.equal(snap.apiAvailabilityPct, 100);
  assert.equal(snap.fallbackCount, 1);
  assert.equal(snap.metrics.chatResponse.avgMs, 700);
  assert.equal(snap.metrics.firstToken.avgMs, 250);
});
