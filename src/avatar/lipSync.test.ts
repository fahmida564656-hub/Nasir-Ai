import test from 'node:test';
import assert from 'node:assert/strict';
import { computeFacialPose } from './lipSync';

test('computeFacialPose opens jaw proportionally when speaking with audio energy', () => {
  const idle = computeFacialPose({
    elapsed: 1.0,
    isSpeaking: false,
    audioEnergy: 0,
    expression: 'neutral',
  });
  const loud = computeFacialPose({
    elapsed: 1.0,
    isSpeaking: true,
    audioEnergy: 0.9,
    expression: 'speaking',
  });

  assert.ok(idle.jawOpen < 0.05);
  assert.ok(loud.jawOpen > idle.jawOpen);
  assert.ok(loud.jawOpen <= 0.92);
});

test('computeFacialPose reflects happy and thinking expressions cleanly', () => {
  const happy = computeFacialPose({
    elapsed: 2.0,
    isSpeaking: false,
    audioEnergy: 0,
    expression: 'happy',
  });
  const thinking = computeFacialPose({
    elapsed: 2.0,
    isSpeaking: false,
    audioEnergy: 0,
    expression: 'thinking',
  });

  assert.ok(happy.smile > thinking.smile);
  assert.ok(happy.browLift > thinking.browLift);
  assert.ok(thinking.headTilt > 0);
});
