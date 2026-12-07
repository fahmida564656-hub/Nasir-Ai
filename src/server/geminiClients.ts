import { GoogleGenAI } from '@google/genai';

const apiKey = process.env.GEMINI_API_KEY || '';

export function hasGeminiKey(): boolean {
  return Boolean(apiKey && apiKey !== 'MY_GEMINI_API_KEY' && apiKey.trim().length > 10);
}

export const ai = new GoogleGenAI({
  apiKey,
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

export const ttsAi = new GoogleGenAI({
  apiKey,
  apiVersion: 'v1beta',
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

export const liveAi = new GoogleGenAI({
  apiKey,
  apiVersion: 'v1beta',
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

export function classifyGeminiError(err: unknown): {
  status: number;
  message: string;
  paidKeyRequired: boolean;
} {
  const raw = err instanceof Error ? err.message : String(err);
  const lower = raw.toLowerCase();

  if (!hasGeminiKey()) {
    return {
      status: 503,
      message:
        'GEMINI_API_KEY is not configured on the server. Add your key in Settings > Secrets.',
      paidKeyRequired: false,
    };
  }
  if (lower.includes('api_key_invalid') || lower.includes('api key not valid')) {
    return {
      status: 400,
      message: 'The configured GEMINI_API_KEY is invalid. Check Settings > Secrets.',
      paidKeyRequired: false,
    };
  }
  if (
    lower.includes('resource_exhausted') ||
    lower.includes('429') ||
    lower.includes('quota') ||
    lower.includes('billing') ||
    lower.includes('permission_denied') ||
    lower.includes('403')
  ) {
    const isPaidHint =
      lower.includes('billing') ||
      lower.includes('paid') ||
      lower.includes('free tier') ||
      lower.includes('permission_denied') ||
      lower.includes('403') ||
      lower.includes('429');
    return {
      status: 402,
      message:
        'This feature requires a billing-enabled (paid tier) GEMINI_API_KEY or has reached its API quota. Configure a billing-enabled key in Settings > Secrets.',
      paidKeyRequired: isPaidHint,
    };
  }
  if (lower.includes('not_found') || lower.includes('404')) {
    return {
      status: 404,
      message: `Model or API endpoint not found: ${raw}`,
      paidKeyRequired: false,
    };
  }
  return {
    status: 500,
    message: raw || 'Upstream Gemini request failed.',
    paidKeyRequired: false,
  };
}

function isTransientError(err: unknown): boolean {
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  if (
    msg.includes('api_key_invalid') ||
    msg.includes('api key not valid') ||
    msg.includes('invalid_argument') ||
    msg.includes('400')
  ) {
    return false;
  }
  return (
    msg.includes('503') ||
    msg.includes('unavailable') ||
    msg.includes('timeout') ||
    msg.includes('timed out') ||
    msg.includes('econnreset') ||
    msg.includes('etimedout') ||
    msg.includes('429') ||
    msg.includes('resource_exhausted') ||
    msg.includes('internal')
  );
}

export async function withTimeoutAndRetry<T>(
  fn: () => Promise<T>,
  opts?: { timeoutMs?: number; maxRetries?: number },
): Promise<T> {
  const timeoutMs = opts?.timeoutMs ?? 45_000;
  const maxRetries = opts?.maxRetries ?? 1;
  let lastError: unknown;

  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    try {
      const result = await new Promise<T>((resolve, reject) => {
        const timer = setTimeout(() => {
          reject(new Error(`Upstream AI request timed out after ${timeoutMs}ms`));
        }, timeoutMs);

        fn().then(
          (val) => {
            clearTimeout(timer);
            resolve(val);
          },
          (err) => {
            clearTimeout(timer);
            reject(err);
          },
        );
      });
      return result;
    } catch (err) {
      lastError = err;
      if (attempt < maxRetries && isTransientError(err)) {
        const backoffMs = 250 * Math.pow(2, attempt);
        await new Promise((r) => setTimeout(r, backoffMs));
        continue;
      }
      throw err;
    }
  }

  throw lastError;
}

export async function executeWithModelFallback<T>(params: {
  primaryModel: string;
  fallbackModel: string;
  run: (model: string, isFallback: boolean) => Promise<T>;
  timeoutMs?: number;
}): Promise<{ result: T; modelUsed: string; fallbackUsed: boolean }> {
  try {
    const result = await withTimeoutAndRetry(
      () => params.run(params.primaryModel, false),
      { timeoutMs: params.timeoutMs ?? 45_000, maxRetries: 1 },
    );
    return {
      result,
      modelUsed: params.primaryModel,
      fallbackUsed: false,
    };
  } catch (primaryErr) {
    const raw = (primaryErr instanceof Error ? primaryErr.message : String(primaryErr)).toLowerCase();
    // Do not retry invalid user input / invalid API key on fallback
    if (raw.includes('api_key_invalid') || raw.includes('api key not valid') || !hasGeminiKey()) {
      throw primaryErr;
    }
    if (params.fallbackModel && params.fallbackModel !== params.primaryModel) {
      const result = await withTimeoutAndRetry(
        () => params.run(params.fallbackModel, true),
        { timeoutMs: params.timeoutMs ?? 45_000, maxRetries: 0 },
      );
      return {
        result,
        modelUsed: params.fallbackModel,
        fallbackUsed: true,
      };
    }
    throw primaryErr;
  }
}
