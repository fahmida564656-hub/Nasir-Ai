import test from 'node:test';
import assert from 'node:assert/strict';
import {
  eventToShortcutCombo,
  filterPaletteItems,
  findShortcutConflict,
  formatShortcutDisplay,
  isEditableTarget,
  normalizeShortcutCombo,
  resolveMatchedShortcut,
  type CommandPaletteItem,
  type ShortcutPreferences,
} from './shortcuts';

const DEFAULT_PREFS: ShortcutPreferences = { enabled: true, overrides: {} };

test('eventToShortcutCombo normalizes Ctrl, Cmd, Alt, Shift, and Digit codes cleanly', () => {
  assert.equal(eventToShortcutCombo({ key: 'k', ctrlKey: true }), 'Mod+K');
  assert.equal(eventToShortcutCombo({ key: 'n', metaKey: true }), 'Mod+N');
  assert.equal(
    eventToShortcutCombo({ key: 'f', ctrlKey: true, shiftKey: true }),
    'Mod+Shift+F',
  );
  // macOS Option+1 produces '¡' in e.key while e.code stays 'Digit1'
  assert.equal(
    eventToShortcutCombo({ key: '¡', code: 'Digit1', altKey: true }),
    'Alt+1',
  );
  // Bare modifier keys are ignored
  assert.equal(eventToShortcutCombo({ key: 'Control', ctrlKey: true }), null);
});

test('resolveMatchedShortcut respects enabled flag and input editability rules', () => {
  const inputTarget = { tagName: 'TEXTAREA', isContentEditable: false };
  const divTarget = { tagName: 'DIV', isContentEditable: false };

  // Global Mod+K & Mod+N work even inside message textarea
  const palMatch = resolveMatchedShortcut(
    { key: 'k', ctrlKey: true },
    inputTarget,
    DEFAULT_PREFS,
  );
  assert.equal(palMatch?.id, 'open-command-palette');

  const newChatMatch = resolveMatchedShortcut(
    { key: 'n', ctrlKey: true },
    inputTarget,
    DEFAULT_PREFS,
  );
  assert.equal(newChatMatch?.id, 'new-chat');

  // Unmodified '/' focuses chat input ONLY when not already typing inside an input
  assert.equal(
    resolveMatchedShortcut({ key: '/' }, inputTarget, DEFAULT_PREFS),
    null,
  );
  assert.equal(
    resolveMatchedShortcut({ key: '/' }, divTarget, DEFAULT_PREFS)?.id,
    'focus-chat-input',
  );

  // Disabled preferences suppress all shortcuts
  assert.equal(
    resolveMatchedShortcut(
      { key: 'k', ctrlKey: true },
      divTarget,
      { enabled: false, overrides: {} },
    ),
    null,
  );
});

test('custom shortcut overrides and conflict detection work accurately', () => {
  const prefs: ShortcutPreferences = {
    enabled: true,
    overrides: {
      'new-chat': 'Mod+Shift+N',
    },
  };

  // Old combo no longer triggers new-chat
  assert.equal(
    resolveMatchedShortcut({ key: 'n', ctrlKey: true }, { tagName: 'DIV' }, prefs),
    null,
  );
  // New combo triggers new-chat
  assert.equal(
    resolveMatchedShortcut(
      { key: 'N', ctrlKey: true, shiftKey: true },
      { tagName: 'DIV' },
      prefs,
    )?.id,
    'new-chat',
  );

  // Conflict check catches duplicate binding against another shortcut
  const conflict = findShortcutConflict('focus-chat-search', 'Mod+Shift+N', prefs);
  assert.equal(conflict?.id, 'new-chat');

  // Same shortcut rebinding to its own existing combo is not a conflict
  assert.equal(findShortcutConflict('new-chat', 'Mod+Shift+N', prefs), null);
});

test('formatShortcutDisplay adapts Mod/Alt labels cleanly for non-Mac and Mac', () => {
  assert.deepEqual(formatShortcutDisplay('Mod+K', false), ['Ctrl', 'K']);
  assert.deepEqual(formatShortcutDisplay('Mod+K', true), ['⌘', 'K']);
  assert.deepEqual(formatShortcutDisplay('Alt+9', true), ['⌥', '9']);
  assert.equal(normalizeShortcutCombo('ctrl+shift+f'), 'Mod+Shift+F');
  assert.equal(isEditableTarget({ tagName: 'INPUT' }), true);
  assert.equal(isEditableTarget({ tagName: 'BUTTON' }), false);
});

test('filterPaletteItems ranks exact and prefix title matches first', () => {
  const items: CommandPaletteItem[] = [
    {
      id: 'chat',
      group: 'workspace',
      title: 'AI Chat',
      subtitle: 'Main conversation',
      keywords: 'message',
      execute: () => {},
    },
    {
      id: 'perf',
      group: 'workspace',
      title: 'Performance',
      subtitle: 'Live telemetry & latency',
      keywords: 'speed metrics benchmark',
      execute: () => {},
    },
    {
      id: 'trans',
      group: 'workspace',
      title: 'Translator',
      subtitle: 'Bengali and English translation',
      keywords: 'bangla language',
      execute: () => {},
    },
  ];

  const byPerf = filterPaletteItems(items, 'perf');
  assert.equal(byPerf.length, 1);
  assert.equal(byPerf[0].id, 'perf');

  const bySpeed = filterPaletteItems(items, 'speed');
  assert.equal(bySpeed.length, 1);
  assert.equal(bySpeed[0].id, 'perf');
});
