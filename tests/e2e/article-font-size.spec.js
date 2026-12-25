/**
 * Article Font Size E2E Tests
 *
 * Cmd/Ctrl+Plus and Cmd/Ctrl+Minus adjust article text size in steps;
 * Cmd/Ctrl+0 resets it. The chosen step persists in the settings table
 * and is re-applied (via the data-article-font-step attribute) when the
 * app reloads. The command panel offers the same adjustments as the
 * "Increase Font Size" / "Decrease Font Size" / "Reset Font Size"
 * commands.
 */

import { test, expect } from '@playwright/test';

/**
 * Open the command panel with its key event and run the named command.
 *
 * @param {import('@playwright/test').Page} page
 * @param {string} name - Command name shown in the panel.
 */
async function runCommand(page, name) {
  await page.keyboard.press('Control+Shift+P');
  const panel = page.locator('command-panel dialog[open]');
  await expect(panel).toBeVisible();
  await panel.locator('.command-item', { hasText: name }).first().click();
  await expect(panel).toBeHidden();
}

test.describe('Article font size', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
    const component = page.locator('rss-feed-component');
    await expect(component).toBeVisible();
    await expect(component).toHaveJSProperty('initialized', true);
  });

  test('ctrl+= increases and ctrl+- decreases the step with persistence', async ({ page }) => {
    const component = page.locator('rss-feed-component');

    // Start from the default step.
    await component.evaluate((el) => {
      el.settings.articleFontStep = 0;
      el._applyArticleFontStep();
    });
    await expect(component).toHaveAttribute('data-article-font-step', 'step0');

    await page.keyboard.press('Control+=');
    await expect(component).toHaveAttribute('data-article-font-step', 'step1');

    await page.keyboard.press('Control+=');
    await expect(component).toHaveAttribute('data-article-font-step', 'step2');

    await page.keyboard.press('Control+-');
    await expect(component).toHaveAttribute('data-article-font-step', 'step1');

    // The plain "-" key must also work (the same physical key unshifted).
    await page.keyboard.press('Control+Minus');
    await expect(component).toHaveAttribute('data-article-font-step', 'step0');
  });

  test('ctrl+0 resets the step to the default', async ({ page }) => {
    const component = page.locator('rss-feed-component');

    await component.evaluate((el) => {
      el.settings.articleFontStep = 3;
      el._applyArticleFontStep();
    });
    await expect(component).toHaveAttribute('data-article-font-step', 'step3');

    await page.keyboard.press('Control+0');
    await expect(component).toHaveAttribute('data-article-font-step', 'step0');
  });

  test('the step persists across a reload', async ({ page }) => {
    const component = page.locator('rss-feed-component');

    await page.keyboard.press('Control+=');
    await page.keyboard.press('Control+=');
    await expect(component).toHaveAttribute('data-article-font-step', 'step2');

    await page.reload();
    const reloaded = page.locator('rss-feed-component');
    await expect(reloaded).toBeVisible();
    await expect(reloaded).toHaveJSProperty('initialized', true);
    await expect(reloaded).toHaveAttribute('data-article-font-step', 'step2');
  });

  test('clamps at the limits instead of growing forever', async ({ page }) => {
    const component = page.locator('rss-feed-component');

    await component.evaluate((el) => {
      el.settings.articleFontStep = 5;
      el._applyArticleFontStep();
    });
    await expect(component).toHaveAttribute('data-article-font-step', 'step5');

    await page.keyboard.press('Control+=');
    await expect(component).toHaveAttribute('data-article-font-step', 'step5');

    await component.evaluate((el) => {
      el.settings.articleFontStep = -3;
      el._applyArticleFontStep();
    });
    await page.keyboard.press('Control+-');
    await expect(component).toHaveAttribute('data-article-font-step', 'step-3');
  });

  test('the command panel increases, decreases, and resets the step', async ({ page }) => {
    const component = page.locator('rss-feed-component');

    await component.evaluate((el) => {
      el.settings.articleFontStep = 0;
      el._applyArticleFontStep();
    });
    await expect(component).toHaveAttribute('data-article-font-step', 'step0');

    await runCommand(page, 'Increase Font Size');
    await expect(component).toHaveAttribute('data-article-font-step', 'step1');

    await runCommand(page, 'Decrease Font Size');
    await expect(component).toHaveAttribute('data-article-font-step', 'step0');

    await runCommand(page, 'Increase Font Size');
    await runCommand(page, 'Increase Font Size');
    await expect(component).toHaveAttribute('data-article-font-step', 'step2');

    await runCommand(page, 'Reset Font Size');
    await expect(component).toHaveAttribute('data-article-font-step', 'step0');
  });

  test('a non-zero step scales the reader body font from CSS', async ({ page }) => {
    const component = page.locator('rss-feed-component');

    // Build the article viewer DOM directly (createArticleViewer +
    // renderArticleViewerContent): openArticleViewer would try to fetch
    // and extract the article URL, which needs the network.
    await component.evaluate((el) => {
      const article = {
        articleID: 'a1',
        title: 'A readable post',
        url: 'https://example.com/post-1',
        read: false,
      };
      const feed = { feedID: 'feed-1', url: 'https://example.com/feed.xml', name: 'Example Feed' };
      const { body } = el.createArticleViewer(article, feed);
      el.renderArticleViewerContent(body, article, feed, {
        markdown: '# Heading\n\nSome body text to read.',
      });
    });

    const body = page.locator('.rss-article-viewer-body .rss-markdown-content');
    await expect(body).toBeVisible({ timeout: 15000 });

    const defaultSize = await body.evaluate((el) => getComputedStyle(el).fontSize);

    await component.evaluate((el) => {
      el.settings.articleFontStep = 2;
      el._applyArticleFontStep();
    });

    const scaledSize = await body.evaluate((el) => getComputedStyle(el).fontSize);
    expect(parseFloat(scaledSize)).toBeGreaterThan(parseFloat(defaultSize));

    // Back to default: the size returns to the unscaled value.
    await component.evaluate((el) => {
      el.settings.articleFontStep = 0;
      el._applyArticleFontStep();
    });
    const resetSize = await body.evaluate((el) => getComputedStyle(el).fontSize);
    expect(parseFloat(resetSize)).toBe(parseFloat(defaultSize));
  });

  test('a non-zero step widens and narrows the reading column', async ({ page }) => {
    const component = page.locator('rss-feed-component');

    // Build the article viewer DOM directly (see the font-size test
    // above for why the real open path is skipped).
    await component.evaluate((el) => {
      const article = {
        articleID: 'a1',
        title: 'A readable post',
        url: 'https://example.com/post-1',
        read: false,
      };
      const feed = { feedID: 'feed-1', url: 'https://example.com/feed.xml', name: 'Example Feed' };
      const { body } = el.createArticleViewer(article, feed);
      el.renderArticleViewerContent(body, article, feed, {
        markdown: '# Heading\n\nSome body text to read.',
      });
    });

    const column = page.locator('.rss-article-viewer-body .rss-markdown-content');
    await expect(column).toBeVisible({ timeout: 15000 });

    /**
     * Read the reading column's rendered width.
     *
     * @returns {Promise<number>} The column's border-box width in px.
     */
    const columnWidth = () => column.evaluate((el) => el.getBoundingClientRect().width);

    await component.evaluate((el) => {
      el.settings.articleFontStep = 0;
      el._applyArticleFontStep();
    });
    const defaultWidth = await columnWidth();

    // Zooming in must widen the column: the 66ch cap is measured
    // against the element's own (scaled) font, so it grows with the
    // ctrl+plus steps instead of pinning the text in a narrow column.
    await component.evaluate((el) => {
      el.settings.articleFontStep = 2;
      el._applyArticleFontStep();
    });
    const step2Width = await columnWidth();
    expect(step2Width).toBeGreaterThan(defaultWidth);

    // Zooming out must narrow it again, and the reset restores the
    // default measure exactly.
    await component.evaluate((el) => {
      el.settings.articleFontStep = -2;
      el._applyArticleFontStep();
    });
    const stepMinus2Width = await columnWidth();
    expect(stepMinus2Width).toBeLessThan(defaultWidth);

    await component.evaluate((el) => {
      el.settings.articleFontStep = 0;
      el._applyArticleFontStep();
    });
    expect(await columnWidth()).toBe(defaultWidth);
  });

  test('a non-zero step also scales the app chrome (main header)', async ({ page }) => {
    const component = page.locator('rss-feed-component');

    // The main header is always visible; its hamburger and unread badge
    // are the chrome the shortcuts used to leave untouched.
    const chrome = page.locator('.rss-header');
    const measure = () =>
      chrome.evaluate((header) => ({
        hamburger: getComputedStyle(header.querySelector('.rss-hamburger')).fontSize,
        unread: getComputedStyle(header.querySelector('.rss-unread-count')).fontSize,
      }));

    await component.evaluate((el) => {
      el.settings.articleFontStep = 0;
      el._applyArticleFontStep();
    });
    const defaults = await measure();

    await component.evaluate((el) => {
      el.settings.articleFontStep = 2;
      el._applyArticleFontStep();
    });
    const scaled = await measure();
    expect(parseFloat(scaled.hamburger)).toBeGreaterThan(parseFloat(defaults.hamburger));
    expect(parseFloat(scaled.unread)).toBeGreaterThan(parseFloat(defaults.unread));

    // Reset restores the unscaled chrome.
    await component.evaluate((el) => {
      el.settings.articleFontStep = 0;
      el._applyArticleFontStep();
    });
    const reset = await measure();
    expect(parseFloat(reset.hamburger)).toBe(parseFloat(defaults.hamburger));
    expect(parseFloat(reset.unread)).toBe(parseFloat(defaults.unread));
  });
});
