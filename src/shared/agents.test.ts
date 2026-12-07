import test from 'node:test';
import assert from 'node:assert/strict';
import { AGENTS, buildAgentSystemPrompt, getAgentById } from './agents';

test('AGENTS includes all 10 specialized NASIR AI assistants', () => {
  assert.equal(AGENTS.length, 10);
  assert.equal(getAgentById('coding').id, 'coding');
  assert.equal(getAgentById('non-existent').id, 'general');
});

test('buildAgentSystemPrompt respects memoryEnabled toggle and Bengali language preference', () => {
  const memories = [
    { id: 'm1', content: 'Prefer step-by-step physics examples', category: 'preference' as const, enabled: true, createdAt: 1, updatedAt: 1 },
    { id: 'm2', content: 'Disabled secret', category: 'fact' as const, enabled: false, createdAt: 1, updatedAt: 1 },
  ];

  const withMem = buildAgentSystemPrompt('education', 'bn', memories, true);
  assert.match(withMem, /Bengali/);
  assert.match(withMem, /Prefer step-by-step physics examples/);
  assert.doesNotMatch(withMem, /Disabled secret/);

  const withoutMem = buildAgentSystemPrompt('education', 'en', memories, false);
  assert.doesNotMatch(withoutMem, /Prefer step-by-step physics examples/);
});
