/**
 * Command panel shortcuts
 *
 * Framework-free mapping between command panel commands and the app-wide
 * keyboard shortcuts that trigger them. The command panel component itself
 * has no shortcut concept, so this library provides the data (and the
 * platform-aware label formatting) that lets the panel display a key-cap
 * hint next to commands that have one.
 *
 * Combos use the same canonical grammar as src/lib/quick-keys.js so the
 * command panel and the Quick Keys reference always agree.
 */

import { formatKeyCombo } from './quick-keys.js';

/**
 * Canonical keyboard shortcut combos for commands that have one, keyed by
 * the command's exact name as registered in the command panel.
 *
 * Commands not listed here have no shortcut and render no key caps.
 *
 * @type {Object<string, string>}
 */
export const COMMAND_SHORTCUT_COMBOS = {
  'Toggle Distraction Free Mode': 'Mod+D',
  'Toggle Full Screen': 'F11',
  'Increase Font Size': 'Mod+Plus',
  'Decrease Font Size': 'Mod+Minus',
  'Reset Font Size': 'Mod+0',
  'Quick Keys': 'Mod+?',
};

/**
 * Format the key-cap labels for a command panel command.
 *
 * @param {string} name - The command's exact name as registered in the panel
 * @param {'mac'|'pc'} platform - Target platform conventions
 * @returns {string[]|null} One label per key cap in press order, or null
 *   when the command has no shortcut
 */
export function getCommandKeyLabels(name, platform) {
  const combo = COMMAND_SHORTCUT_COMBOS[name];
  if (!combo) {
    return null;
  }
  return formatKeyCombo(combo, platform);
}
