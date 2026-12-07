import { ThinkingLevel } from '@google/genai';
import type {
  AgentId,
  AppLanguage,
  ModelPreference,
  ResponseMode,
  TaskRouteType,
} from '../shared/types';

export interface RouteSelection {
  primaryModel: Exclude<ModelPreference, 'auto'>;
  fallbackModel: Exclude<ModelPreference, 'auto'>;
  thinkingLevel: ThinkingLevel;
  fallbackThinkingLevel: ThinkingLevel;
  taskType: TaskRouteType;
  routeReason: string;
}

const MATH_OR_REASONING_REGEX =
  /(\b(prove|proof|derive|integral|derivative|equation|matrix|probability|algorithm|complexity|optimize|compare|architecture|tradeoff|calculate|solve|step by step|why does|how does)\b|[=+\-*/^]{2,}|\d+\s*[+\-*/^×÷]\s*\d+|সমীকরণ|প্রমাণ|গণিত|হিসাব|বিশ্লেষণ|তুলনা)/i;

const CODING_REGEX =
  /(\b(code|function|typescript|javascript|python|react|html|css|sql|api|bug|debug|compile|error|stack trace|refactor|regex|component|express|node)\b|```|কোড|প্রোগ্রাম|বাগ)/i;

const TRANSLATION_REGEX =
  /(\b(translate|translation|meaning in|convert to bengali|convert to english|in arabic|in hindi|in urdu)\b|অনুবাদ|বাংলায় কর|ইংরেজিতে কর)/i;

const SIMPLE_GREETING_OR_SHORT_QA_REGEX =
  /^(hi|hello|hey|salam|assalamu alaikum|good morning|good evening|thanks|thank you|ok|who are you|what is your name|নমস্কার|আসসালামু আলাইকুম|হ্যালো|ধন্যবাদ|কেমন আছো|তুমি কে)[\s!?.]*$/i;

export function classifyQueryComplexity(params: {
  message: string;
  agentId: AgentId;
  attachmentCount?: number;
  hasVisionAttachment?: boolean;
  useWebSearch?: boolean;
}): TaskRouteType {
  const clean = params.message.trim();
  const hasVision = Boolean(params.hasVisionAttachment);
  const attCount = params.attachmentCount ?? 0;

  if (params.useWebSearch || params.agentId === 'research') {
    return 'search';
  }
  if (hasVision || params.agentId === 'image' || params.agentId === 'video') {
    return 'vision';
  }
  if (attCount > 0 || params.agentId === 'document') {
    return 'document';
  }
  if (params.agentId === 'translation' || TRANSLATION_REGEX.test(clean)) {
    return 'translation';
  }
  if (params.agentId === 'coding' || CODING_REGEX.test(clean)) {
    return 'coding';
  }
  if (MATH_OR_REASONING_REGEX.test(clean)) {
    // Very short arithmetic like "What is 15 + 27?" doesn't need deep reasoning if < 65 chars & no proof keywords
    if (
      clean.length <= 65 &&
      !/\b(prove|proof|derive|integral|derivative|matrix|probability|compare|tradeoff|explain)\b/i.test(clean)
    ) {
      return 'simple';
    }
    return 'math_reasoning';
  }
  if (
    SIMPLE_GREETING_OR_SHORT_QA_REGEX.test(clean) ||
    (clean.length <= 95 && !clean.includes('\n'))
  ) {
    return 'simple';
  }
  return 'general';
}

/**
 * Enforces exact Gemini SDK ThinkingLevel constraints per model so requests
 * never return HTTP 400 INVALID_ARGUMENT.
 * - gemini-3.1-flash-lite supports MINIMAL, LOW, MEDIUM, HIGH (never XHIGH)
 * - gemini-4-hydrogen / neon / carbon support LOW, MEDIUM, HIGH, XHIGH (never MINIMAL)
 */
export function clampThinkingLevelForModel(
  model: Exclude<ModelPreference, 'auto'>,
  desired: ThinkingLevel,
): ThinkingLevel {
  if (model === 'gemini-3.1-flash-lite') {
    if (desired === ThinkingLevel.XHIGH) return ThinkingLevel.HIGH;
    return desired;
  }
  if (desired === ThinkingLevel.MINIMAL) {
    return ThinkingLevel.LOW;
  }
  return desired;
}

export function selectModelRoute(params: {
  responseMode?: ResponseMode;
  modelPreference?: ModelPreference;
  message: string;
  agentId?: AgentId;
  attachmentCount?: number;
  hasVisionAttachment?: boolean;
  useWebSearch?: boolean;
}): RouteSelection {
  const responseMode: ResponseMode = params.responseMode ?? 'balanced';
  const modelPref: ModelPreference = params.modelPreference ?? 'auto';
  const taskType = classifyQueryComplexity({
    message: params.message,
    agentId: params.agentId ?? 'general',
    attachmentCount: params.attachmentCount,
    hasVisionAttachment: params.hasVisionAttachment,
    useWebSearch: params.useWebSearch,
  });

  // Base thinking desired from response mode & task complexity
  let desiredThinking: ThinkingLevel = ThinkingLevel.LOW;
  let primaryModel: Exclude<ModelPreference, 'auto'> = 'gemini-3.1-flash-lite';
  let fallbackModel: Exclude<ModelPreference, 'auto'> = 'gemini-4-hydrogen';
  let routeReason = 'Balanced smart routing';

  if (responseMode === 'fast') {
    primaryModel = taskType === 'coding' || taskType === 'search' ? 'gemini-4-hydrogen' : 'gemini-3.1-flash-lite';
    if (taskType === 'simple' || taskType === 'translation' || taskType === 'general') {
      primaryModel = 'gemini-3.1-flash-lite';
      desiredThinking = ThinkingLevel.MINIMAL;
    } else {
      desiredThinking = ThinkingLevel.LOW;
    }
    fallbackModel = primaryModel === 'gemini-3.1-flash-lite' ? 'gemini-4-hydrogen' : 'gemini-3.1-flash-lite';
    routeReason = `Fast mode (${taskType})`;
  } else if (responseMode === 'deep') {
    primaryModel = 'gemini-4-hydrogen';
    fallbackModel = 'gemini-3.1-flash-lite';
    desiredThinking =
      taskType === 'coding' || taskType === 'math_reasoning'
        ? ThinkingLevel.XHIGH
        : ThinkingLevel.HIGH;
    routeReason = `Deep reasoning mode (${taskType})`;
  } else {
    // Balanced default
    switch (taskType) {
      case 'simple':
      case 'translation':
        primaryModel = 'gemini-3.1-flash-lite';
        fallbackModel = 'gemini-4-hydrogen';
        desiredThinking = ThinkingLevel.MINIMAL;
        routeReason = `Balanced direct route (${taskType})`;
        break;
      case 'general':
        primaryModel = 'gemini-3.1-flash-lite';
        fallbackModel = 'gemini-4-hydrogen';
        desiredThinking = ThinkingLevel.LOW;
        routeReason = 'Balanced general Q&A (low latency)';
        break;
      case 'coding':
      case 'math_reasoning':
        primaryModel = 'gemini-4-hydrogen';
        fallbackModel = 'gemini-3.1-flash-lite';
        desiredThinking = ThinkingLevel.MEDIUM;
        routeReason = `Balanced specialized reasoning (${taskType})`;
        break;
      case 'vision':
      case 'document':
      case 'search':
        primaryModel = 'gemini-4-hydrogen';
        fallbackModel = 'gemini-3.1-flash-lite';
        desiredThinking = ThinkingLevel.LOW;
        routeReason = `Balanced multimodal/grounded route (${taskType})`;
        break;
    }
  }

  // Respect explicit user model preference while keeping safe fallback
  if (modelPref !== 'auto') {
    primaryModel = modelPref;
    fallbackModel =
      modelPref === 'gemini-3.1-flash-lite' ? 'gemini-4-hydrogen' : modelPref === 'gemini-4-hydrogen' ? 'gemini-3.1-flash-lite' : 'gemini-4-hydrogen';
    routeReason = `User-selected ${modelPref} (${responseMode})`;
  }

  const thinkingLevel = clampThinkingLevelForModel(primaryModel, desiredThinking);
  const fallbackThinkingLevel = clampThinkingLevelForModel(
    fallbackModel,
    responseMode === 'fast' ? ThinkingLevel.LOW : desiredThinking,
  );

  return {
    primaryModel,
    fallbackModel,
    thinkingLevel,
    fallbackThinkingLevel,
    taskType,
    routeReason,
  };
}

export function buildQualityAndSpeedDirectives(params: {
  responseMode: ResponseMode;
  taskType: TaskRouteType;
  language: AppLanguage;
}): string {
  const modeRule =
    params.responseMode === 'fast'
      ? 'SPEED & DIRECTNESS: Give the direct answer immediately in the first sentence. Skip filler openings, preambles, or meta-commentary.'
      : params.responseMode === 'deep'
        ? 'DEEP ANALYSIS: Provide thorough, well-structured reasoning, edge cases, and verification steps while staying clear and concrete.'
        : 'BALANCED CLARITY: Start directly with the answer, then provide only clear, necessary explanation or structure.';

  const qualityRules: string[] = [
    'TRUTH & VERIFICATION: Never fabricate citations, URLs, dates, statistics, or execution results. If uncertain, explicitly state what is unverified.',
    `CURRENT YEAR CONTEXT: Today is ${new Date().toISOString().slice(0, 10)}.`,
  ];

  if (params.taskType === 'math_reasoning') {
    qualityRules.push('MATH CHECK: Double-check every intermediate calculation step before stating the final numerical answer.');
  } else if (params.taskType === 'coding') {
    qualityRules.push('CODE QUALITY: Write clean, secure, working code with correct imports and zero placeholder comments.');
  } else if (params.taskType === 'translation') {
    qualityRules.push('TRANSLATION ACCURACY: Preserve original meaning, numbers, names, and tone without adding unsolicited commentary.');
  }

  const langConsistency =
    params.language === 'bn'
      ? 'Match the user’s script cleanly (natural Bengali unless another language was asked for).'
      : 'Reply clearly in English unless the user wrote in Bengali (then reply fluently in Bengali).';

  return `${modeRule}\n${qualityRules.join('\n')}\n${langConsistency}`;
}

export function generateQuickReplySuggestions(params: {
  taskType: TaskRouteType;
  language: AppLanguage;
}): string[] {
  if (params.language === 'bn') {
    switch (params.taskType) {
      case 'coding':
        return ['কোডটি সংক্ষেপে ব্যাখ্যা করো', 'এরর হ্যান্ডলিং যোগ করো', 'ইউনিট টেস্ট লিখে দাও'];
      case 'math_reasoning':
        return ['ধাপে ধাপে সমাধান দেখাও', 'আরেকটি উদাহরণ দাও', 'সংক্ষেপে মূল সূত্র বলো'];
      case 'translation':
        return ['আরও আনুষ্ঠানিক (Formal) করো', 'সহজ ভাষায় বলো', 'ইংরেজিতে সারাংশ দাও'];
      case 'search':
        return ['মূল পয়েন্টগুলো বুলেটে দাও', 'সর্বশেষ আপডেট কী?', 'বাংলায় সংক্ষিপ্ত সারসংক্ষেপ দাও'];
      default:
        return ['আরও সংক্ষেপে বলো', 'বাস্তব উদাহরণসহ বোঝাও', 'পরবর্তী পদক্ষেপ কী হবে?'];
    }
  }

  switch (params.taskType) {
    case 'coding':
      return ['Explain key logic briefly', 'Add edge-case handling', 'Write unit tests'];
    case 'math_reasoning':
      return ['Show step-by-step check', 'Give another example', 'Summarize final formula'];
    case 'translation':
      return ['Make tone more formal', 'Make tone conversational', 'Give key vocabulary notes'];
    case 'search':
      return ['Summarize in 3 bullets', 'Compare key sources', 'Any recent updates?'];
    default:
      return ['Summarize briefly', 'Give a concrete example', 'What should I do next?'];
  }
}

export function splitTextIntoTranslationChunks(text: string, maxChunkChars = 1600): string[] {
  const clean = text.trim();
  if (!clean) return [];
  if (clean.length <= maxChunkChars) return [clean];

  const paragraphs = clean.split(/\n{2,}/);
  const chunks: string[] = [];
  let current = '';

  const pushCurrent = () => {
    if (current.trim()) {
      chunks.push(current.trim());
      current = '';
    }
  };

  for (const para of paragraphs) {
    const trimmedPara = para.trim();
    if (!trimmedPara) continue;

    if (trimmedPara.length > maxChunkChars) {
      pushCurrent();
      const sentences = trimmedPara.split(/(?<=[.!?।])\s+/);
      let sentenceBuf = '';
      for (const s of sentences) {
        if (s.length > maxChunkChars) {
          if (sentenceBuf.trim()) {
            chunks.push(sentenceBuf.trim());
            sentenceBuf = '';
          }
          for (let i = 0; i < s.length; i += maxChunkChars) {
            chunks.push(s.slice(i, i + maxChunkChars).trim());
          }
          continue;
        }
        if ((sentenceBuf + ' ' + s).length > maxChunkChars) {
          chunks.push(sentenceBuf.trim());
          sentenceBuf = s;
        } else {
          sentenceBuf = sentenceBuf ? `${sentenceBuf} ${s}` : s;
        }
      }
      if (sentenceBuf.trim()) chunks.push(sentenceBuf.trim());
      continue;
    }

    if ((current ? `${current}\n\n${trimmedPara}` : trimmedPara).length > maxChunkChars) {
      pushCurrent();
      current = trimmedPara;
    } else {
      current = current ? `${current}\n\n${trimmedPara}` : trimmedPara;
    }
  }
  pushCurrent();

  return chunks;
}

export function assessTranslationCompleteness(
  sourceText: string,
  translatedText: string,
): {
  complete: boolean;
  sourceLength: number;
  translatedLength: number;
  note: string;
} {
  const srcLen = sourceText.trim().length;
  const outLen = translatedText.trim().length;

  if (srcLen === 0 || outLen === 0) {
    return {
      complete: false,
      sourceLength: srcLen,
      translatedLength: outLen,
      note: 'Empty output',
    };
  }

  // Cross-script translations (e.g., English <-> Bengali/Arabic/Japanese) can vary significantly in char length;
  // flag only suspiciously tiny outputs (< 15% of long inputs).
  const ratio = outLen / srcLen;
  const looksTruncated = srcLen > 80 && ratio < 0.15;

  return {
    complete: !looksTruncated,
    sourceLength: srcLen,
    translatedLength: outLen,
    note: looksTruncated
      ? 'Output appears shorter than expected for source text length'
      : 'Verified full-text output',
  };
}
