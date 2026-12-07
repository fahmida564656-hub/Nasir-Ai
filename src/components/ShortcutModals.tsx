import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Command,
  CornerDownLeft,
  Keyboard,
  RotateCcw,
  Search,
  X,
} from 'lucide-react';
import type { AppLanguage } from '../shared/types';
import {
  eventToShortcutCombo,
  filterPaletteItems,
  findShortcutConflict,
  formatShortcutDisplay,
  getEffectiveCombo,
  getShortcutDescription,
  getShortcutLabel,
  isMacPlatform,
  SHORTCUT_DEFINITIONS,
  type CommandPaletteItem,
  type ShortcutActionId,
  type ShortcutCategory,
  type ShortcutDefinition,
  type ShortcutPreferences,
} from '../lib/shortcuts';

export function KeycapCombo({
  combo,
  isMac,
}: {
  combo: string;
  isMac: boolean;
}) {
  const parts = formatShortcutDisplay(combo, isMac);
  if (parts.length === 0) return null;
  return (
    <span className="inline-flex items-center gap-1 shrink-0" aria-label={parts.join(' + ')}>
      {parts.map((part, idx) => (
        <kbd
          key={`${part}_${idx}`}
          className="px-1.5 py-0.5 min-w-[22px] text-center rounded border border-slate-700 bg-slate-900 font-mono text-[11px] font-medium text-slate-200 tabular-nums"
        >
          {part}
        </kbd>
      ))}
    </span>
  );
}

export function CommandPaletteModal({
  open,
  language,
  items,
  onClose,
  onOpenShortcutsHelp,
}: {
  open: boolean;
  language: AppLanguage;
  items: CommandPaletteItem[];
  onClose: () => void;
  onOpenShortcutsHelp: () => void;
}) {
  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const isMac = useMemo(() => isMacPlatform(), []);
  const isBn = language === 'bn';

  const filtered = useMemo(() => filterPaletteItems(items, query), [items, query]);

  useEffect(() => {
    if (!open) {
      setQuery('');
      setSelectedIndex(0);
      return;
    }
    const timer = window.setTimeout(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    }, 10);
    return () => window.clearTimeout(timer);
  }, [open]);

  useEffect(() => {
    setSelectedIndex(0);
  }, [query]);

  useEffect(() => {
    if (!listRef.current) return;
    const activeBtn = listRef.current.querySelector<HTMLElement>(
      `[data-palette-index="${selectedIndex}"]`,
    );
    activeBtn?.scrollIntoView({ block: 'nearest' });
  }, [selectedIndex]);

  if (!open) return null;

  function handleKeyDown(e: React.KeyboardEvent<HTMLDivElement>) {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      onClose();
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (filtered.length > 0) {
        setSelectedIndex((prev) => (prev + 1) % filtered.length);
      }
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (filtered.length > 0) {
        setSelectedIndex((prev) => (prev - 1 + filtered.length) % filtered.length);
      }
      return;
    }
    if (e.key === 'Enter') {
      const target = filtered[selectedIndex];
      if (target) {
        e.preventDefault();
        e.stopPropagation();
        target.execute();
        onClose();
      }
    }
  }

  const groupLabels: Record<CommandPaletteItem['group'], string> = {
    action: isBn ? 'কুইক অ্যাকশন' : 'Quick Actions',
    workspace: isBn ? 'ওয়ার্কস্পেস' : 'Workspaces',
    conversation: isBn ? 'সাম্প্রতিক চ্যাট' : 'Recent Conversations',
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center pt-[10vh] px-4"
      onKeyDown={handleKeyDown}
    >
      <div
        className="fixed inset-0 bg-black/75"
        onClick={onClose}
        aria-hidden="true"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={isBn ? 'কুইক সার্চ ও কমান্ড প্যালেট' : 'Quick Command and Search Palette'}
        className="relative z-10 w-full max-w-xl rounded-2xl border border-slate-700/80 bg-[#091022] shadow-2xl overflow-hidden flex flex-col max-h-[75vh]"
      >
        {/* Search Bar */}
        <div className="flex items-center gap-3 px-4 py-3 border-b border-slate-800 bg-[#070c1a]">
          <Search className="w-4 h-4 text-blue-400 shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={
              isBn
                ? 'ওয়ার্কস্পেস, চ্যাট বা কমান্ড খুঁজুন...'
                : 'Search workspaces, conversations, or commands...'
            }
            aria-label={isBn ? 'কমান্ড সার্চ ইনপুট' : 'Search commands and navigation'}
            className="flex-1 bg-transparent text-sm text-white placeholder-slate-400 focus:outline-none"
          />
          <button
            type="button"
            onClick={onClose}
            aria-label={isBn ? 'বন্ধ করুন' : 'Close command palette'}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Results */}
        <div ref={listRef} className="flex-1 overflow-y-auto p-2 space-y-1">
          {filtered.length === 0 ? (
            <div className="py-10 px-4 text-center space-y-2">
              <p className="text-sm font-medium text-slate-200">
                {isBn ? 'কোনো মিল পাওয়া যায়নি' : 'No matching commands or chats'}
              </p>
              <p className="text-xs text-slate-400">
                {isBn
                  ? 'অন্য শব্দ দিয়ে খুঁজুন অথবা সব শর্টকাট দেখুন।'
                  : 'Try another keyword like Translator, Files, Performance, or New Chat.'}
              </p>
            </div>
          ) : (
            filtered.map((item, idx) => {
              const prevGroup = idx > 0 ? filtered[idx - 1].group : null;
              const showGroupHeader = item.group !== prevGroup;
              const isSelected = idx === selectedIndex;

              return (
                <div key={item.id}>
                  {showGroupHeader && (
                    <p className="px-3 pt-2 pb-1 text-[11px] font-semibold text-slate-400">
                      {groupLabels[item.group]}
                    </p>
                  )}
                  <button
                    type="button"
                    data-palette-index={idx}
                    onMouseEnter={() => setSelectedIndex(idx)}
                    onClick={() => {
                      item.execute();
                      onClose();
                    }}
                    className={`w-full flex items-center justify-between gap-3 px-3 py-2.5 rounded-xl text-left transition-colors ${
                      isSelected
                        ? 'bg-blue-600/20 border border-blue-500/40 text-white'
                        : 'border border-transparent text-slate-200 hover:bg-slate-900/70'
                    }`}
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-semibold truncate">{item.title}</p>
                      <p className="text-[11px] text-slate-400 truncate mt-0.5">{item.subtitle}</p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {item.shortcutCombo && (
                        <KeycapCombo combo={item.shortcutCombo} isMac={isMac} />
                      )}
                      {isSelected && <CornerDownLeft className="w-3.5 h-3.5 text-blue-400" />}
                    </div>
                  </button>
                </div>
              );
            })
          )}
        </div>

        {/* Footer Hints */}
        <div className="px-4 py-2.5 border-t border-slate-800 bg-[#070c1a] flex items-center justify-between gap-3 text-[11px] text-slate-400">
          <div className="flex items-center gap-3">
            <span>↑↓ {isBn ? 'নির্বাচন' : 'Navigate'}</span>
            <span>↵ {isBn ? 'চালু করুন' : 'Open'}</span>
            <span>Esc {isBn ? 'বন্ধ' : 'Close'}</span>
          </div>
          <button
            type="button"
            onClick={() => {
              onClose();
              onOpenShortcutsHelp();
            }}
            className="text-blue-400 hover:text-blue-300 font-medium flex items-center gap-1"
          >
            <Keyboard className="w-3.5 h-3.5" />
            <span>{isBn ? 'সব শর্টকাট ম্যানেজ করুন' : 'Manage Shortcuts'}</span>
          </button>
        </div>
      </div>
    </div>
  );
}

export function KeyboardShortcutsModal({
  open,
  language,
  preferences,
  onUpdatePreferences,
  onClose,
}: {
  open: boolean;
  language: AppLanguage;
  preferences: ShortcutPreferences;
  onUpdatePreferences: (next: ShortcutPreferences) => void;
  onClose: () => void;
}) {
  const [recordingId, setRecordingId] = useState<ShortcutActionId | null>(null);
  const [conflictMsg, setConflictMsg] = useState('');
  const isMac = useMemo(() => isMacPlatform(), []);
  const isBn = language === 'bn';

  useEffect(() => {
    if (!open) {
      setRecordingId(null);
      setConflictMsg('');
    }
  }, [open]);

  useEffect(() => {
    if (!open || !recordingId) return;

    function handleCaptureKeyDown(e: KeyboardEvent) {
      e.preventDefault();
      e.stopPropagation();

      if (e.key === 'Escape') {
        setRecordingId(null);
        setConflictMsg('');
        return;
      }

      const combo = eventToShortcutCombo(e);
      if (!combo) return;

      const conflict = findShortcutConflict(recordingId!, combo, preferences);
      if (conflict) {
        setConflictMsg(
          isBn
            ? `${combo} ইতিমধ্যে "${getShortcutLabel(conflict, language)}"-এ ব্যবহৃত হচ্ছে।`
            : `${combo} is already assigned to "${getShortcutLabel(conflict, language)}".`,
        );
        return;
      }

      onUpdatePreferences({
        ...preferences,
        overrides: {
          ...preferences.overrides,
          [recordingId!]: combo,
        },
      });
      setRecordingId(null);
      setConflictMsg('');
    }

    window.addEventListener('keydown', handleCaptureKeyDown, true);
    return () => window.removeEventListener('keydown', handleCaptureKeyDown, true);
  }, [open, recordingId, preferences, language, isBn, onUpdatePreferences]);

  useEffect(() => {
    if (!open || recordingId) return;
    function handleEsc(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    }
    window.addEventListener('keydown', handleEsc, true);
    return () => window.removeEventListener('keydown', handleEsc, true);
  }, [open, recordingId, onClose]);

  if (!open) return null;

  const categories: Array<{ id: ShortcutCategory; title: string }> = [
    { id: 'chat', title: isBn ? 'চ্যাট ও কুইক সার্চ' : 'Chat & Quick Search' },
    { id: 'navigation', title: isBn ? 'ওয়ার্কস্পেস নেভিগেশন' : 'Workspace Navigation' },
    { id: 'workspace', title: isBn ? 'কল, ভাষা ও টুলস' : 'Calls, Language & Tools' },
  ];

  const grouped: Record<ShortcutCategory, ShortcutDefinition[]> = {
    chat: SHORTCUT_DEFINITIONS.filter((d) => d.category === 'chat'),
    navigation: SHORTCUT_DEFINITIONS.filter((d) => d.category === 'navigation'),
    workspace: SHORTCUT_DEFINITIONS.filter((d) => d.category === 'workspace'),
  };

  const hasOverrides = Object.keys(preferences.overrides).length > 0;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="fixed inset-0 bg-black/75" onClick={onClose} aria-hidden="true" />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={isBn ? 'কিবোর্ড শর্টকাট ম্যানেজার' : 'Keyboard Shortcut Manager'}
        className="relative z-10 w-full max-w-2xl rounded-2xl border border-slate-700/80 bg-[#091022] shadow-2xl overflow-hidden flex flex-col max-h-[85vh]"
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-800 bg-[#070c1a] flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5 min-w-0">
            <Command className="w-5 h-5 text-blue-400 shrink-0" />
            <div className="min-w-0">
              <h2 className="text-base font-bold text-white truncate">
                {isBn ? 'কিবোর্ড শর্টকাট ম্যানেজার' : 'Keyboard Shortcut Manager'}
              </h2>
              <p className="text-xs text-slate-400 truncate">
                {isBn
                  ? 'দ্রুত নেভিগেশনের জন্য শর্টকাট চালু/বন্ধ বা পরিবর্তন করুন'
                  : 'Inspect, toggle, or customize global keyboard shortcuts'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label={isBn ? 'শর্টকাট ম্যানেজার বন্ধ করুন' : 'Close keyboard shortcuts manager'}
            className="p-2 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Global Enable & Reset Controls */}
        <div className="px-5 py-3 border-b border-slate-800/80 bg-[#0b1224] flex flex-wrap items-center justify-between gap-3">
          <label className="flex items-center gap-2.5 cursor-pointer text-xs font-medium text-slate-200">
            <input
              type="checkbox"
              checked={preferences.enabled}
              onChange={(e) =>
                onUpdatePreferences({
                  ...preferences,
                  enabled: e.target.checked,
                })
              }
              className="w-4 h-4 rounded border-slate-600 bg-slate-900 text-blue-600 focus:ring-blue-500"
            />
            <span>
              {isBn ? 'গ্লোবাল কিবোর্ড শর্টকাট সক্রিয় রাখুন' : 'Enable global keyboard shortcuts'}
            </span>
          </label>

          <button
            type="button"
            disabled={!hasOverrides}
            onClick={() => {
              setRecordingId(null);
              setConflictMsg('');
              onUpdatePreferences({ ...preferences, overrides: {} });
            }}
            className="px-3 py-1.5 rounded-lg border border-slate-700 bg-slate-900 hover:bg-slate-800 text-xs font-medium text-slate-200 flex items-center gap-1.5 disabled:opacity-45"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>{isBn ? 'ডিফল্ট রিসেট' : 'Reset Defaults'}</span>
          </button>
        </div>

        {conflictMsg && (
          <div className="mx-5 mt-3 px-3.5 py-2 rounded-lg border border-amber-700/70 bg-amber-950/40 text-xs text-amber-200">
            {conflictMsg}
          </div>
        )}

        {/* Shortcut List */}
        <div className="flex-1 overflow-y-auto p-5 space-y-6">
          {categories.map((cat) => (
            <section key={cat.id} className="space-y-2">
              <h3 className="text-xs font-semibold text-slate-300 border-b border-slate-800 pb-1.5">
                {cat.title}
              </h3>
              <div className="divide-y divide-slate-800/70">
                {grouped[cat.id].map((def) => {
                  const effective = getEffectiveCombo(def, preferences);
                  const isRecording = recordingId === def.id;
                  const isCustom = Boolean(preferences.overrides[def.id]);

                  return (
                    <div
                      key={def.id}
                      className="py-2.5 flex items-center justify-between gap-4"
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-white">
                          {getShortcutLabel(def, language)}
                          {isCustom && (
                            <span className="ml-2 text-[11px] font-normal text-blue-400">
                              {isBn ? '· কাস্টম' : '· Custom'}
                            </span>
                          )}
                        </p>
                        <p className="text-[11px] text-slate-400 mt-0.5">
                          {getShortcutDescription(def, language)}
                        </p>
                      </div>

                      <div className="flex items-center gap-2.5 shrink-0">
                        {isRecording ? (
                          <span className="px-2.5 py-1 rounded-md border border-blue-500 bg-blue-950/50 text-[11px] font-medium text-blue-200">
                            {isBn ? 'নতুন কী চাপুন...' : 'Press keys...'}
                          </span>
                        ) : (
                          <KeycapCombo combo={effective} isMac={isMac} />
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            setConflictMsg('');
                            setRecordingId((prev) => (prev === def.id ? null : def.id));
                          }}
                          className="px-2.5 py-1 rounded-lg border border-slate-700 bg-slate-900 hover:bg-slate-800 text-[11px] font-medium text-slate-200"
                        >
                          {isRecording
                            ? isBn
                              ? 'বাতিল'
                              : 'Cancel'
                            : isBn
                              ? 'পরিবর্তন'
                              : 'Rebind'}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}
