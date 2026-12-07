import type { AvatarExpression } from '../shared/types';

export interface FacialPose {
  jawOpen: number; // 0..1
  mouthWidth: number; // 0.7..1.3
  mouthRound: number; // 0..1
  smile: number; // -0.2..1
  browLift: number; // -0.5..1
  headNod: number; // radians
  headTurn: number; // radians
  headTilt: number; // radians
}

/**
 * Computes articulated facial & lip-sync targets from real-time audio energy,
 * active expression state, and elapsed time. Works for both Bengali and English speech.
 */
export function computeFacialPose(params: {
  elapsed: number;
  isSpeaking: boolean;
  audioEnergy: number; // 0..1 from Web Audio AnalyserNode or speech cadencer
  expression: AvatarExpression;
  speechText?: string;
}): FacialPose {
  const { elapsed, isSpeaking, audioEnergy, expression } = params;

  const clampedEnergy = Math.max(0, Math.min(1, audioEnergy));
  const syllableWave =
    Math.sin(elapsed * 14.5) * 0.45 +
    Math.sin(elapsed * 23.0 + 1.1) * 0.35 +
    Math.cos(elapsed * 9.2) * 0.2;

  const activeSpeechEnergy = isSpeaking
    ? Math.max(0.18, Math.min(1, clampedEnergy > 0.02 ? clampedEnergy : 0.45 + syllableWave * 0.35))
    : 0;

  const jawOpen = isSpeaking ? Math.min(0.92, activeSpeechEnergy * (0.65 + 0.35 * Math.abs(syllableWave))) : 0.02;
  const mouthRound = isSpeaking ? Math.max(0, (Math.sin(elapsed * 8.3) + 1) * 0.4 * activeSpeechEnergy) : 0;
  const mouthWidth = isSpeaking
    ? 0.92 + Math.cos(elapsed * 11.4) * 0.18 * activeSpeechEnergy
    : expression === 'happy'
      ? 1.15
      : 1.0;

  let smile = 0.22;
  let browLift = 0.05;
  if (expression === 'happy') {
    smile = 0.85;
    browLift = 0.45;
  } else if (expression === 'thinking') {
    smile = 0.05;
    browLift = -0.28;
  } else if (expression === 'listening') {
    smile = 0.35;
    browLift = 0.25;
  } else if (isSpeaking || expression === 'speaking') {
    smile = 0.38;
    browLift = 0.18 + Math.sin(elapsed * 3.1) * 0.12;
  }

  const idleBreath = Math.sin(elapsed * 1.4);
  const headNod = isSpeaking
    ? Math.sin(elapsed * 3.2) * 0.045 + idleBreath * 0.015
    : expression === 'listening'
      ? Math.sin(elapsed * 1.9) * 0.035 + 0.02
      : idleBreath * 0.018;

  const headTurn = isSpeaking
    ? Math.sin(elapsed * 1.5) * 0.06
    : expression === 'thinking'
      ? 0.11 + Math.sin(elapsed * 0.7) * 0.03
      : Math.sin(elapsed * 0.55) * 0.045;

  const headTilt =
    expression === 'thinking'
      ? 0.07
      : expression === 'listening'
        ? -0.05
        : Math.sin(elapsed * 0.8) * 0.025;

  return {
    jawOpen,
    mouthWidth,
    mouthRound,
    smile,
    browLift,
    headNod,
    headTurn,
    headTilt,
  };
}
