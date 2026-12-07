import type { AppLanguage, WorkspaceView } from '../shared/types';

export type ShortcutCategory = 'chat' | 'navigation' | 'workspace';

export type ShortcutActionId =
  | 'open-command-palette'
  | 'new-chat'
  | 'focus-chat-search'
  | 'focus-chat-input'
  | 'open-shortcuts-help'
  | 'toggle-language'
  | 'start-video-call'
  | 'start-voice-call'
  | 'nav-chat'
  | 'nav-files'
  | 'nav-agents'
  | 'nav-search'
  | 'nav-translator'
  | 'nav-education'
  | 'nav-meetings'
  | 'nav-coding'
  | 'nav-performance'
  | 'nav-settings';

export interface ShortcutDefinition {
  id: ShortcutActionId;
  category: ShortcutCategory;
  defaultCombo: string;
  labelEn: string;
  labelBn: string;
  descriptionEn: string;
  descriptionBn: string;
  allowInInput: boolean;
  targetView?: WorkspaceView;
}

export interface ShortcutPreferences {
  enabled: boolean;
  overrides: Partial<Record<ShortcutActionId, string>>;
}

export const SHORTCUT_STORAGE_KEY = 'nasir_ai_shortcuts_v1';

export const SHORTCUT_DEFINITIONS: ShortcutDefinition[] = [
  {
    id: 'open-command-palette',
    category: 'chat',
    defaultCombo: 'Mod+K',
    labelEn: 'Quick Command & Search',
    labelBn: 'কুইক সার্চ ও কমান্ড প্যালেট',
    descriptionEn: 'Search workspaces, chats, and instant actions',
    descriptionBn: 'চ্যাট, ওয়ার্কস্পেস ও অ্যাকশন দ্রুত খুঁজুন',
    allowInInput: true,
  },
  {
    id: 'new-chat',
    category: 'chat',
    defaultCombo: 'Mod+N',
    labelEn: 'New Chat',
    labelBn: 'নতুন চ্যাট',
    descriptionEn: 'Start a fresh AI conversation immediately',
    descriptionBn: 'তাৎক্ষণিক নতুন চ্যাট শুরু করুন',
    allowInInput: true,
  },
  {
    id: 'focus-chat-search',
    category: 'chat',
    defaultCombo: 'Mod+Shift+F',
    labelEn: 'Search Conversation History',
    labelBn: 'চ্যাট ইতিহাস খুঁজুন',
    descriptionEn: 'Focus the sidebar conversation filter input',
    descriptionBn: 'সাইডবার চ্যাট সার্চ বক্সে ফোকাস করুন',
    allowInInput: true,
  },
  {
    id: 'focus-chat-input',
    category: 'chat',
    defaultCombo: '/',
    labelEn: 'Focus Message Composer',
    labelBn: 'মেসেজ বক্সে ফোকাস',
    descriptionEn: 'Jump directly to the AI chat message box',
    descriptionBn: 'সরাসরি চ্যাট লেখার বক্সে যান',
    allowInInput: false,
  },
  {
    id: 'open-shortcuts-help',
    category: 'workspace',
    defaultCombo: 'Mod+/',
    labelEn: 'Keyboard Shortcuts Manager',
    labelBn: 'কিবোর্ড শর্টকাট ম্যানেজার',
    descriptionEn: 'View, toggle, or customize all keyboard shortcuts',
    descriptionBn: 'সব শর্টকাট দেখুন বা পরিবর্তন করুন',
    allowInInput: true,
  },
  {
    id: 'toggle-language',
    category: 'workspace',
    defaultCombo: 'Mod+Shift+L',
    labelEn: 'Switch Language (EN / বাংলা)',
    labelBn: 'ভাষা পরিবর্তন (EN / বাংলা)',
    descriptionEn: 'Toggle interface language between English and Bengali',
    descriptionBn: 'ইংরেজি ও বাংলার মধ্যে ভাষা পরিবর্তন করুন',
    allowInInput: true,
  },
  {
    id: 'start-video-call',
    category: 'workspace',
    defaultCombo: 'Mod+Shift+V',
    labelEn: 'Open Video Call',
    labelBn: 'ভিডিও কল খুলুন',
    descriptionEn: 'Launch the real-time 3D avatar video call',
    descriptionBn: 'রিয়েল-টাইম ভিডিও কল চালু করুন',
    allowInInput: true,
    targetView: 'video-call',
  },
  {
    id: 'start-voice-call',
    category: 'workspace',
    defaultCombo: 'Mod+Shift+A',
    labelEn: 'Open Voice Call',
    labelBn: 'ভয়েস কল খুলুন',
    descriptionEn: 'Launch the real-time voice conversation',
    descriptionBn: 'রিয়েল-টাইম ভয়েস কল চালু করুন',
    allowInInput: true,
    targetView: 'voice-call',
  },
  {
    id: 'nav-chat',
    category: 'navigation',
    defaultCombo: 'Alt+1',
    labelEn: 'Go to AI Chat',
    labelBn: 'AI চ্যাটে যান',
    descriptionEn: 'Switch to main AI Chat workspace',
    descriptionBn: 'মূল চ্যাট ওয়ার্কস্পেসে যান',
    allowInInput: true,
    targetView: 'chat',
  },
  {
    id: 'nav-files',
    category: 'navigation',
    defaultCombo: 'Alt+2',
    labelEn: 'Go to My Files',
    labelBn: 'আমার ফাইলে যান',
    descriptionEn: 'Open Document Library and Multi-Image OCR',
    descriptionBn: 'ডকুমেন্ট লাইব্রেরি ও OCR খুলুন',
    allowInInput: true,
    targetView: 'files',
  },
  {
    id: 'nav-agents',
    category: 'navigation',
    defaultCombo: 'Alt+3',
    labelEn: 'Go to AI Agents',
    labelBn: 'AI এজেন্টে যান',
    descriptionEn: 'Browse specialized NASIR AI assistants',
    descriptionBn: 'বিশেষায়িত AI এজেন্ট দেখুন',
    allowInInput: true,
    targetView: 'agents',
  },
  {
    id: 'nav-search',
    category: 'navigation',
    defaultCombo: 'Alt+4',
    labelEn: 'Go to Web Search',
    labelBn: 'ওয়েব সার্চে যান',
    descriptionEn: 'Open real-time grounded Web Search',
    descriptionBn: 'লাইভ ওয়েব সার্চ খুলুন',
    allowInInput: true,
    targetView: 'search',
  },
  {
    id: 'nav-translator',
    category: 'navigation',
    defaultCombo: 'Alt+5',
    labelEn: 'Go to Translator',
    labelBn: 'অনুবাদকে যান',
    descriptionEn: 'Open instant multilingual Translator',
    descriptionBn: 'তাৎক্ষণিক অনুবাদক খুলুন',
    allowInInput: true,
    targetView: 'translator',
  },
  {
    id: 'nav-education',
    category: 'navigation',
    defaultCombo: 'Alt+6',
    labelEn: 'Go to AI Teacher',
    labelBn: 'AI শিক্ষকে যান',
    descriptionEn: 'Open AI Teacher & Study Workspace',
    descriptionBn: 'AI শিক্ষক ও স্টাডি মোড খুলুন',
    allowInInput: true,
    targetView: 'education',
  },
  {
    id: 'nav-meetings',
    category: 'navigation',
    defaultCombo: 'Alt+7',
    labelEn: 'Go to Meetings',
    labelBn: 'মিটিং সহকারীতে যান',
    descriptionEn: 'Open Meeting transcripts & action items',
    descriptionBn: 'মিটিং নোট ও অ্যাকশন আইটেম খুলুন',
    allowInInput: true,
    targetView: 'meetings',
  },
  {
    id: 'nav-coding',
    category: 'navigation',
    defaultCombo: 'Alt+8',
    labelEn: 'Go to Coding Studio',
    labelBn: 'কোডিং স্টুডিওতে যান',
    descriptionEn: 'Open live Coding & Preview Studio',
    descriptionBn: 'কোডিং স্টুডিও খুলুন',
    allowInInput: true,
    targetView: 'coding-studio',
  },
  {
    id: 'nav-performance',
    category: 'navigation',
    defaultCombo: 'Alt+9',
    labelEn: 'Go to Performance',
    labelBn: 'পারফরম্যান্সে যান',
    descriptionEn: 'Inspect live telemetry, cache hit rate & latency',
    descriptionBn: 'লাইভ পারফরম্যান্স ও লেটেন্সি দেখুন',
    allowInInput: true,
    targetView: 'performance',
  },
  {
    id: 'nav-settings',
    category: 'navigation',
    defaultCombo: 'Alt+0',
    labelEn: 'Go to Settings',
    labelBn: 'সেটিংসে যান',
    descriptionEn: 'Configure language, avatar, and account settings',
    descriptionBn: 'অ্যাকাউন্ট ও অ্যাপ সেটিংস খুলুন',
    allowInInput: true,
    targetView: 'settings',
  },
];

export interface KeyEventLike {
  key: string;
  code?: string;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  shiftKey?: boolean;
}

const IGNORED_KEYS = new Set(['Control', 'Shift', 'Alt', 'Meta', 'CapsLock', 'Dead', 'Unidentified']);

export function normalizeKeyName(key: string, code?: string): string {
  if (code && /^Digit[0-9]$/.test(code)) {
    return code.slice(5);
  }
  if (code && /^Key[A-Z]$/.test(code)) {
    return code.slice(3).toUpperCase();
  }
  if (key === ' ') return 'Space';
  if (key === 'Escape' || key === 'Esc') return 'Escape';
  if (key === 'Enter') return 'Enter';
  if (key === 'Slash') return '/';
  if (key.length === 1) {
    return key.toUpperCase();
  }
  return key;
}

export function normalizeShortcutCombo(raw: string): string {
  const parts = raw
    .split('+')
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length === 0) return '';

  let hasMod = false;
  let hasAlt = false;
  let hasShift = false;
  let mainKey = '';

  for (const part of parts) {
    const lower = part.toLowerCase();
    if (lower === 'mod' || lower === 'ctrl' || lower === 'control' || lower === 'cmd' || lower === 'meta') {
      hasMod = true;
    } else if (lower === 'alt' || lower === 'option') {
      hasAlt = true;
    } else if (lower === 'shift') {
      hasShift = true;
    } else {
      mainKey = normalizeKeyName(part);
    }
  }

  if (!mainKey) return '';
  const ordered: string[] = [];
  if (hasMod) ordered.push('Mod');
  if (hasAlt) ordered.push('Alt');
  if (hasShift) ordered.push('Shift');
  ordered.push(mainKey);
  return ordered.join('+');
}

export function eventToShortcutCombo(e: KeyEventLike): string | null {
  if (!e || !e.key || IGNORED_KEYS.has(e.key)) return null;
  const hasMod = Boolean(e.ctrlKey || e.metaKey);
  const hasAlt = Boolean(e.altKey);
  // Treat shifted '?' cleanly when no modifiers are pressed
  if (!hasMod && !hasAlt && e.key === '?') {
    return '?';
  }
  const hasShift = Boolean(e.shiftKey && (hasMod || hasAlt || e.key.length > 1));
  const normalizedKey = normalizeKeyName(e.key, e.code);
  if (!normalizedKey) return null;

  const parts: string[] = [];
  if (hasMod) parts.push('Mod');
  if (hasAlt) parts.push('Alt');
  if (hasShift) parts.push('Shift');
  parts.push(normalizedKey);
  return parts.join('+');
}

export function isEditableTarget(target: unknown): boolean {
  if (!target || typeof target !== 'object') return false;
  const el = target as {
    tagName?: string;
    isContentEditable?: boolean;
    getAttribute?: (name: string) => string | null;
  };
  if (el.isContentEditable) return true;
  const tag = (el.tagName || '').toUpperCase();
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  const role = el.getAttribute?.('role');
  return role === 'textbox' || role === 'searchbox' || role === 'combobox';
}

export function getEffectiveCombo(
  def: ShortcutDefinition,
  preferences: ShortcutPreferences,
): string {
  const override = preferences.overrides[def.id];
  if (override) {
    const normalized = normalizeShortcutCombo(override);
    if (normalized) return normalized;
  }
  return normalizeShortcutCombo(def.defaultCombo);
}

export function resolveMatchedShortcut(
  e: KeyEventLike,
  target: unknown,
  preferences: ShortcutPreferences,
  definitions: ShortcutDefinition[] = SHORTCUT_DEFINITIONS,
): ShortcutDefinition | null {
  if (!preferences.enabled) return null;
  const combo = eventToShortcutCombo(e);
  if (!combo) return null;

  const inEditable = isEditableTarget(target);

  for (const def of definitions) {
    if (inEditable && !def.allowInInput) {
      continue;
    }
    const effective = getEffectiveCombo(def, preferences);
    if (effective === combo) {
      return def;
    }
  }
  return null;
}

export function findShortcutConflict(
  targetId: ShortcutActionId,
  candidateCombo: string,
  preferences: ShortcutPreferences,
  definitions: ShortcutDefinition[] = SHORTCUT_DEFINITIONS,
): ShortcutDefinition | null {
  const normalized = normalizeShortcutCombo(candidateCombo);
  if (!normalized) return null;

  for (const def of definitions) {
    if (def.id === targetId) continue;
    if (getEffectiveCombo(def, preferences) === normalized) {
      return def;
    }
  }
  return null;
}

export function formatShortcutDisplay(combo: string, isMac = false): string[] {
  const normalized = combo === '?' ? '?' : normalizeShortcutCombo(combo);
  if (!normalized) return [];
  return normalized.split('+').map((part) => {
    if (part === 'Mod') return isMac ? '⌘' : 'Ctrl';
    if (part === 'Alt') return isMac ? '⌥' : 'Alt';
    if (part === 'Shift') return isMac ? '⇧' : 'Shift';
    return part;
  });
}

export function isMacPlatform(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent || '');
}

export function loadShortcutPreferences(): ShortcutPreferences {
  try {
    const raw = window.localStorage.getItem(SHORTCUT_STORAGE_KEY);
    if (!raw) return { enabled: true, overrides: {} };
    const parsed = JSON.parse(raw) as Partial<ShortcutPreferences>;
    return {
      enabled: typeof parsed.enabled === 'boolean' ? parsed.enabled : true,
      overrides: parsed.overrides && typeof parsed.overrides === 'object' ? parsed.overrides : {},
    };
  } catch {
    return { enabled: true, overrides: {} };
  }
}

export function saveShortcutPreferences(prefs: ShortcutPreferences): void {
  try {
    window.localStorage.setItem(SHORTCUT_STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // ignore storage quota errors
  }
}

export interface CommandPaletteItem {
  id: string;
  group: 'action' | 'workspace' | 'conversation';
  title: string;
  subtitle: string;
  keywords: string;
  shortcutCombo?: string;
  execute: () => void;
}

export function filterPaletteItems(items: CommandPaletteItem[], query: string): CommandPaletteItem[] {
  const trimmed = query.trim().toLowerCase();
  if (!trimmed) return items;

  const terms = trimmed.split(/\s+/).filter(Boolean);
  const scored: Array<{ item: CommandPaletteItem; score: number }> = [];

  for (const item of items) {
    const titleLower = item.title.toLowerCase();
    const subLower = item.subtitle.toLowerCase();
    const hay = `${titleLower} ${subLower} ${item.keywords.toLowerCase()}`;

    let matchesAll = true;
    let score = 0;
    for (const term of terms) {
      if (!hay.includes(term)) {
        matchesAll = false;
        break;
      }
      if (titleLower === term) score += 120;
      else if (titleLower.startsWith(term)) score += 60;
      else if (titleLower.includes(term)) score += 30;
      else if (subLower.includes(term)) score += 15;
      else score += 8;
    }

    if (matchesAll) {
      scored.push({ item, score });
    }
  }

  scored.sort((a, b) => b.score - a.score);
  return scored.map((s) => s.item);
}

export function getShortcutLabel(def: ShortcutDefinition, language: AppLanguage): string {
  return language === 'bn' ? def.labelBn : def.labelEn;
}

export function getShortcutDescription(def: ShortcutDefinition, language: AppLanguage): string {
  return language === 'bn' ? def.descriptionBn : def.descriptionEn;
}
