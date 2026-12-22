/**
 * Command Panel Shortcut Hints E2E Tests
 *
 * Commands registered in the command panel that have an app-wide keyboard
 * shortcut (Ctrl/Cmd+D distraction free, F11 full screen, Ctrl/Cmd+plus/
 * minus/0 article font, Ctrl/Cmd+? quick keys) must show key-cap hints
 * next to their names. Commands without a shortcut must show none.
 */

import { test, expect } from '@playwright/test';

test.describe('command panel shortcut hints', () => {
  test.use({ bypassCSP: true });

  /**
   * Open the command panel with its key event.
   *
   * @param {import('@playwright/test').Page} page
   * @returns {Promise<import('@playwright/test').Locator>} The open panel dialog
   */
  async function openCommandPanel(page) {
    await page.keyboard.press('Control+Shift+P');
    const panel = page.locator('command-panel dialog[open]');
    await expect(panel).toBeVisible();
    return panel;
  }

  test('shows key caps on commands that have a shortcut', async ({ page }) => {
    await page.goto('/');
    const component = page.locator('rss-feed-component');
    await expect(component).toBeVisible();
    await expect(component).toHaveJSProperty('initialized', true);

    const panel = await openCommandPanel(page);

    // Distraction Free Mode: Ctrl+D on the Linux CI platform.
    const dfmRow = panel.locator('.command-item', {
      hasText: 'Toggle Distraction Free Mode',
    });
    await expect(dfmRow.locator('.command-keys kbd')).toHaveText(['Ctrl', 'D']);

    // Full Screen: bare F11, no modifiers.
    const f11Row = panel.locator('.command-item', { hasText: 'Toggle Full Screen' });
    await expect(f11Row.locator('.command-keys kbd')).toHaveText(['F11']);

    // Font size commands: Ctrl with plus, minus and zero.
    await expect(
      panel
        .locator('.command-item', { hasText: 'Increase Font Size' })
        .locator('.command-keys kbd')
    ).toHaveText(['Ctrl', '+']);
    await expect(
      panel
        .locator('.command-item', { hasText: 'Decrease Font Size' })
        .locator('.command-keys kbd')
    ).toHaveText(['Ctrl', '-']);
    await expect(
      panel
        .locator('.command-item', { hasText: 'Reset Font Size' })
        .locator('.command-keys kbd')
    ).toHaveText(['Ctrl', '0']);

    // Quick Keys reference: Ctrl+?.
    const quickKeysRow = panel.locator('.command-item', { hasText: 'Quick Keys' });
    await expect(quickKeysRow.locator('.command-keys kbd')).toHaveText([
      'Ctrl', '?',
    ]);
  });

  test('shows no key caps on commands without a shortcut', async ({ page }) => {
    await page.goto('/');
    const component = page.locator('rss-feed-component');
    await expect(component).toBeVisible();
    await expect(component).toHaveJSProperty('initialized', true);

    const panel = await openCommandPanel(page);

    for (const name of [
      'Add RSS Feed',
      'Manage Feeds',
      'Refresh All Feeds',
      'Settings',
      'Help',
    ]) {
      await expect(
        panel
          .locator('.command-item', { hasText: name })
          .locator('.command-keys')
      ).toHaveCount(0);
    }
  });

  test('key caps survive search filtering', async ({ page }) => {
    await page.goto('/');
    const component = page.locator('rss-feed-component');
    await expect(component).toBeVisible();
    await expect(component).toHaveJSProperty('initialized', true);

    const panel = await openCommandPanel(page);

    // Type a query that narrows the list; the re-render must keep the
    // shortcut hint on the filtered row.
    await page.locator('.command-search').fill('distraction');
    const dfmRow = panel.locator('.command-item', {
      hasText: 'Toggle Distraction Free Mode',
    });
    await expect(dfmRow).toHaveCount(1);
    await expect(dfmRow.locator('.command-keys kbd')).toHaveText(['Ctrl', 'D']);

    // Clearing the search restores the full list, hints intact.
    await page.locator('.command-search').fill('');
    await expect(
      panel
        .locator('.command-item', { hasText: 'Toggle Full Screen' })
        .locator('.command-keys kbd')
    ).toHaveText(['F11']);
  });
});
