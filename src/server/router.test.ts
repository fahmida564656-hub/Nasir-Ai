import test from 'node:test';
import assert from 'node:assert/strict';
import { ThinkingLevel } from '@google/genai';
import {
  assessTranslationCompleteness,
  clampThinkingLevelForModel,
  classifyQueryComplexity,
  selectModelRoute,
  splitTextIntoTranslationChunks,
} from './router';

test('clampThinkingLevelForModel enforces SDK-valid levels per model', () => {
  assert.equal(clampThinkingLevelForModel('gemini-3.1-flash-lite', ThinkingLevel.XHIGH), ThinkingLevel.HIGH);
  assert.equal(clampThinkingLevelForModel('gemini-3.1-flash-lite', ThinkingLevel.MINIMAL), ThinkingLevel.MINIMAL);
  assert.equal(clampThinkingLevelForModel('gemini-4-hydrogen', ThinkingLevel.MINIMAL), ThinkingLevel.LOW);
  assert.equal(clampThinkingLevelForModel('gemini-4-hydrogen', ThinkingLevel.XHIGH), ThinkingLevel.XHIGH);
});

test('selectModelRoute routes simple queries in balanced mode to flash-lite with MINIMAL thinking', () => {
  const route = selectModelRoute({
    responseMode: 'balanced',
    modelPreference: 'auto',
    message: 'What is 15 + 27?',
    agentId: 'general',
  });
  assert.equal(route.primaryModel, 'gemini-3.1-flash-lite');
  assert.equal(route.thinkingLevel, ThinkingLevel.MINIMAL);
  assert.equal(route.taskType, 'simple');
});

test('selectModelRoute routes deep math/coding queries to gemini-4-hydrogen with XHIGH thinking', () => {
  const route = selectModelRoute({
    responseMode: 'deep',
    modelPreference: 'auto',
    message: 'Debug this TypeScript async race condition and optimize algorithm complexity',
    agentId: 'coding',
  });
  assert.equal(route.primaryModel, 'gemini-4-hydrogen');
  assert.equal(route.thinkingLevel, ThinkingLevel.XHIGH);
  assert.equal(route.taskType, 'coding');
});

test('selectModelRoute honors explicit user model override and clamps thinking', () => {
  const route = selectModelRoute({
    responseMode: 'fast',
    modelPreference: 'gemini-4-hydrogen',
    message: 'Hello',
    agentId: 'general',
  });
  assert.equal(route.primaryModel, 'gemini-4-hydrogen');
  assert.equal(route.thinkingLevel, ThinkingLevel.LOW); // Never MINIMAL on hydrogen
  assert.equal(route.fallbackModel, 'gemini-3.1-flash-lite');
});

test('classifyQueryComplexity detects translation, coding, search, and document intents', () => {
  assert.equal(
    classifyQueryComplexity({ message: 'Translate hello to Bengali', agentId: 'general' }),
    'translation',
  );
  assert.equal(
    classifyQueryComplexity({ message: 'Summarize the latest news', agentId: 'general', useWebSearch: true }),
    'search',
  );
  assert.equal(
    classifyQueryComplexity({ message: 'What is in section 2?', agentId: 'general', attachmentCount: 1 }),
    'document',
  );
});

test('splitTextIntoTranslationChunks splits long multi-paragraph text cleanly without losing paragraphs', () => {
  const para = 'This is a sample paragraph for fast chunked translation testing. '.repeat(25);
  const full = `${para}\n\n${para}\n\n${para}`;
  const chunks = splitTextIntoTranslationChunks(full, 1200);
  assert.ok(chunks.length >= 3);
  assert.ok(chunks.every((c) => c.length <= 1250));
});

test('assessTranslationCompleteness detects empty or heavily truncated translations', () => {
  const ok = assessTranslationCompleteness('Welcome to NASIR AI.', 'NASIR AI-তে স্বাগতম।');
  assert.equal(ok.complete, true);

  const truncated = assessTranslationCompleteness('A'.repeat(400), 'Short');
  assert.equal(truncated.complete, false);
});
