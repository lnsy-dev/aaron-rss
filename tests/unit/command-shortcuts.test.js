/**
 * Unit tests for the command panel shortcut library
 * (src/lib/command-shortcuts.js).
 *
 * The library is framework-free: the shortcut mapping and the platform
 * label formatting are tested directly without a DOM.
 */

import { describe, it, expect } from 'vitest';
import {
  COMMAND_SHORTCUT_COMBOS,
  getCommandKeyLabels,
} from '../../src/lib/command-shortcuts.js';
import { QUICK_KEY_GROUPS } from '../../src/lib/quick-keys.js';

describe('getCommandKeyLabels', () => {
  it('returns null for commands without a shortcut', () => {
    expect(getCommandKeyLabels('Add RSS Feed', 'pc')).toBeNull();
    expect(getCommandKeyLabels('Manage Feeds', 'mac')).toBeNull();
    expect(getCommandKeyLabels('Refresh All Feeds', 'pc')).toBeNull();
  });

  it('returns null for unknown command names', () => {
    expect(getCommandKeyLabels('Not A Real Command', 'pc')).toBeNull();
    expect(getCommandKeyLabels('', 'pc')).toBeNull();
  });

  it('formats Distraction Free Mode for pc (Ctrl+D)', () => {
    expect(getCommandKeyLabels('Toggle Distraction Free Mode', 'pc')).toEqual([
      'Ctrl', 'D',
    ]);
  });

  it('formats Distraction Free Mode for mac (Cmd+D)', () => {
    expect(getCommandKeyLabels('Toggle Distraction Free Mode', 'mac')).toEqual([
      '⌘', 'D',
    ]);
  });

  it('formats full screen as the bare F11 key on both platforms', () => {
    expect(getCommandKeyLabels('Toggle Full Screen', 'pc')).toEqual(['F11']);
    expect(getCommandKeyLabels('Toggle Full Screen', 'mac')).toEqual(['F11']);
  });

  it('formats font size shortcuts for pc (Ctrl+Plus/Minus/0)', () => {
    expect(getCommandKeyLabels('Increase Font Size', 'pc')).toEqual([
      'Ctrl', '+',
    ]);
    expect(getCommandKeyLabels('Decrease Font Size', 'pc')).toEqual([
      'Ctrl', '-',
    ]);
    expect(getCommandKeyLabels('Reset Font Size', 'pc')).toEqual([
      'Ctrl', '0',
    ]);
  });

  it('formats font size shortcuts for mac (Cmd+Plus/Minus/0)', () => {
    expect(getCommandKeyLabels('Increase Font Size', 'mac')).toEqual([
      '⌘', '+',
    ]);
    expect(getCommandKeyLabels('Decrease Font Size', 'mac')).toEqual([
      '⌘', '-',
    ]);
    expect(getCommandKeyLabels('Reset Font Size', 'mac')).toEqual([
      '⌘', '0',
    ]);
  });

  it('formats the Quick Keys reference shortcut for pc (Ctrl+?)', () => {
    expect(getCommandKeyLabels('Quick Keys', 'pc')).toEqual(['Ctrl', '?']);
  });

  it('formats the Quick Keys reference shortcut for mac (Cmd+?)', () => {
    expect(getCommandKeyLabels('Quick Keys', 'mac')).toEqual(['⌘', '?']);
  });
});

describe('COMMAND_SHORTCUT_COMBOS consistency', () => {
  it('only lists combos that the Quick Keys reference documents too', () => {
    const documented = new Set(
      QUICK_KEY_GROUPS.flatMap((group) => group.items.map((item) => item.combo))
    );
    for (const combo of Object.values(COMMAND_SHORTCUT_COMBOS)) {
      expect(documented.has(combo)).toBe(true);
    }
  });

  it('maps every listed command to a non-empty combo string', () => {
    for (const [name, combo] of Object.entries(COMMAND_SHORTCUT_COMBOS)) {
      expect(name.length).toBeGreaterThan(0);
      expect(combo.length).toBeGreaterThan(0);
    }
  });
});
