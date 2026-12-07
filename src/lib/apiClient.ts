import type { ChatStreamMeta } from '../shared/types';
import { getIdTokenOrNull } from './firebase';

function getOrCreateSessionId(): string {
  const key = 'nasir_ai_session_id';
  try {
    let existing = window.sessionStorage.getItem(key);
    if (!existing) {
      existing = `s_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
      window.sessionStorage.setItem(key, existing);
    }
    return existing;
  } catch {
    return 's_ephemeral_session';
  }
}

export async function buildAuthHeaders(extra?: Record<string, string>): Promise<Record<string, string>> {
  const token = await getIdTokenOrNull();
  const headers: Record<string, string> = {
    'x-nasir-session': getOrCreateSessionId(),
    ...(extra ?? {}),
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

export async function apiJson<T>(url: string, options: RequestInit = {}): Promise<T> {
  const headers = await buildAuthHeaders({
    'Content-Type': 'application/json',
    ...(options.headers as Record<string, string> | undefined),
  });
  const resp = await fetch(url, { ...options, headers });
  const data = (await resp.json().catch(() => ({}))) as T & { error?: string };
  if (!resp.ok) {
    throw new Error(data.error || `Request failed (${resp.status})`);
  }
  return data;
}

export async function apiUpload<T>(url: string, formData: FormData): Promise<T> {
  const headers = await buildAuthHeaders();
  const resp = await fetch(url, {
    method: 'POST',
    headers,
    body: formData,
  });
  const data = (await resp.json().catch(() => ({}))) as T & { error?: string };
  if (!resp.ok) {
    throw new Error(data.error || `Upload failed (${resp.status})`);
  }
  return data;
}

export async function streamChat(
  payload: Record<string, unknown>,
  onDelta: (text: string) => void,
  signal?: AbortSignal,
): Promise<{
  sources: Array<{ title: string; uri: string }>;
  usage?: unknown;
  meta?: ChatStreamMeta;
  quickReplies?: string[];
}> {
  const headers = await buildAuthHeaders({ 'Content-Type': 'application/json' });
  const resp = await fetch('/api/chat/stream', {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
    signal,
  });

  if (!resp.ok) {
    const errBody = (await resp.json().catch(() => ({}))) as { error?: string };
    throw new Error(errBody.error || `Chat request failed (${resp.status})`);
  }

  const reader = resp.body?.getReader();
  if (!reader) {
    throw new Error('Streaming response body unavailable.');
  }

  const decoder = new TextDecoder();
  let buffer = '';
  let finalSources: Array<{ title: string; uri: string }> = [];
  let finalUsage: unknown = undefined;
  let finalMeta: ChatStreamMeta | undefined = undefined;
  let finalQuickReplies: string[] | undefined = undefined;

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    const events = buffer.split('\n\n');
    buffer = events.pop() ?? '';

    for (const evt of events) {
      const line = evt
        .split('\n')
        .find((l) => l.startsWith('data: '));
      if (!line) continue;
      const jsonStr = line.slice(6).trim();
      if (!jsonStr) continue;
      const parsed = JSON.parse(jsonStr) as {
        type: 'delta' | 'done' | 'error';
        text?: string;
        sources?: Array<{ title: string; uri: string }>;
        usage?: unknown;
        meta?: ChatStreamMeta;
        quickReplies?: string[];
        error?: string;
      };
      if (parsed.type === 'delta' && parsed.text) {
        onDelta(parsed.text);
      } else if (parsed.type === 'done') {
        finalSources = parsed.sources ?? [];
        finalUsage = parsed.usage;
        finalMeta = parsed.meta;
        finalQuickReplies = parsed.quickReplies;
      } else if (parsed.type === 'error') {
        throw new Error(parsed.error || 'AI stream error');
      }
    }
  }

  return {
    sources: finalSources,
    usage: finalUsage,
    meta: finalMeta,
    quickReplies: finalQuickReplies,
  };
}

export async function streamTtsAudio(
  payload: { text: string; voice: string; style?: string },
  onChunk: (pcmBase64: string) => void,
  signal?: AbortSignal,
): Promise<{ firstChunkMs?: number; totalMs?: number; chunkCount?: number }> {
  const headers = await buildAuthHeaders({ 'Content-Type': 'application/json' });
  const resp = await fetch('/api/tts/stream', {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
    signal,
  });

  if (!resp.ok) {
    const errBody = (await resp.json().catch(() => ({}))) as { error?: string };
    throw new Error(errBody.error || `TTS stream failed (${resp.status})`);
  }

  const reader = resp.body?.getReader();
  if (!reader) {
    throw new Error('TTS stream body unavailable.');
  }

  const decoder = new TextDecoder();
  let buffer = '';
  let doneMeta: { firstChunkMs?: number; totalMs?: number; chunkCount?: number } = {};

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    const events = buffer.split('\n\n');
    buffer = events.pop() ?? '';

    for (const evt of events) {
      const line = evt.split('\n').find((l) => l.startsWith('data: '));
      if (!line) continue;
      const jsonStr = line.slice(6).trim();
      if (!jsonStr) continue;
      const parsed = JSON.parse(jsonStr) as {
        type: 'audio' | 'done' | 'error';
        data?: string;
        firstChunkMs?: number;
        totalMs?: number;
        chunkCount?: number;
        error?: string;
      };
      if (parsed.type === 'audio' && parsed.data) {
        onChunk(parsed.data);
      } else if (parsed.type === 'done') {
        doneMeta = {
          firstChunkMs: parsed.firstChunkMs,
          totalMs: parsed.totalMs,
          chunkCount: parsed.chunkCount,
        };
      } else if (parsed.type === 'error') {
        throw new Error(parsed.error || 'TTS stream error');
      }
    }
  }

  return doneMeta;
}
