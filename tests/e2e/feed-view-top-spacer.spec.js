/**
 * Feed View Top Spacer E2E Tests
 *
 * The windowed timeline keeps a top spacer (`rss-window-spacer`) that
 * stands in for the rows above the rendered window. When the window is
 * re-centered around a selected article far down the list, that spacer
 * can grow to tens of thousands of pixels. If the page stays scrolled to
 * the top at that moment, the feed appears to start below a huge blank
 * band. These tests pin the two guarantees that keep the feed starting
 * immediately:
 *
 * 1. Re-centering the window around a selection scrolls that article
 *    into view, so the estimated spacer is never left visible.
 * 2. The go-to-top flow drops the selection before re-rendering, so the
 *    fresh window starts at item 0 with an empty spacer.
 */

import { test, expect } from '@playwright/test';

/**
 * Seed one feed with 600 uniquely dated articles and render the
 * Timeline view. Descending date order puts `a<i>` at flat index
 * `599 - i`, so selecting `a99` centers the window on index 500 —
 * well beyond the 120-row initial window.
 *
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<void>}
 */
async function seedLongTimeline(page) {
  const component = page.locator('rss-feed-component');
  await expect(component).toHaveJSProperty('initialized', true);
  await component.evaluate((el) => {
    const articles = [];
    for (let i = 0; i < 600; i++) {
      articles.push({
        articleID: `a${i}`,
        title: `Article ${i}`,
        datePublished: new Date(Date.UTC(2025, 0, 1) + i * 3600e3),
        read: false,
        authors: [],
        tags: [],
      });
    }
    el.feeds = [{ feedID: 'feed-1', name: 'Alpha Blog', articles }];
    el.settings = { maxArticlesPerFeed: 1000 };
    el.viewMode = 'timeline';
    el._syncViewToggle();
  });
}

/**
 * Re-render the timeline with an optional selection set first, then
 * collect the layout facts these tests assert on.
 *
 * @param {import('@playwright/test').Page} page
 * @param {{feedID: string, articleID: string}|null} selection
 * @returns {Promise<{scrollTop: number, spacerHeight: number, firstArticleTop: number|null, selectedTop: number|null, selectedId: string|null}>}
 */
async function rerenderTimeline(page, selection) {
  await page.locator('rss-feed-component').evaluate((el, sel) => {
    el._selectedArticle = sel;
    el.renderFeeds();
  }, selection);

  return page.evaluate(() => {
    const first = document.querySelector('.rss-timeline .rss-article');
    const spacer = document.querySelector('.rss-window-spacer');
    const selected = document.querySelector('.rss-article-selected');
    return {
      scrollTop: document.scrollingElement.scrollTop,
      spacerHeight: spacer ? spacer.getBoundingClientRect().height : 0,
      firstArticleTop: first ? first.getBoundingClientRect().top : null,
      selectedTop: selected ? selected.getBoundingClientRect().top : null,
      selectedId: selected ? selected.getAttribute('data-article-id') : null,
    };
  });
}

test.describe('feed view top spacer', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
    await seedLongTimeline(page);
  });

  test('initial timeline render starts the feed at the top of the page', async ({ page }) => {
    const state = await rerenderTimeline(page, null);

    expect(state.scrollTop).toBe(0);
    expect(state.spacerHeight).toBe(0);
    // The first article sits just under the sticky header, not below
    // the fold.
    expect(state.firstArticleTop).toBeLessThan(400);
  });

  test('re-centering the window on a far selection scrolls the selection into view', async ({ page }) => {
    const state = await rerenderTimeline(page, { feedID: 'feed-1', articleID: 'a99' });

    expect(state.selectedId).toBe('a99');
    // The spacer is only ever above the viewport: the user is looking
    // at the selected article, not a blank band.
    expect(state.scrollTop).toBeGreaterThan(0);
    expect(state.selectedTop).toBeGreaterThanOrEqual(0);
    expect(state.selectedTop).toBeLessThan(800);
  });

  test('go-to-top after a far selection leaves no blank band above the feed', async ({ page }) => {
    // Build the offending state first: a window centered far down the
    // list, as after a refresh or a view switch.
    await rerenderTimeline(page, { feedID: 'feed-1', articleID: 'a99' });

    await page.locator('rss-feed-component').evaluate((el) => {
      el._goToTopOfFeed();
    });
    // The flow ends in a smooth scroll; wait for it to settle at the top.
    await page.waitForFunction(() => document.scrollingElement.scrollTop === 0, null, {
      timeout: 5000,
    });

    const state = await page.evaluate(() => {
      const first = document.querySelector('.rss-timeline .rss-article');
      const spacer = document.querySelector('.rss-window-spacer');
      const selected = document.querySelector('.rss-article-selected');
      return {
        scrollTop: document.scrollingElement.scrollTop,
        spacerHeight: spacer ? spacer.getBoundingClientRect().height : 0,
        firstArticleTop: first ? first.getBoundingClientRect().top : null,
        selectedId: selected ? selected.getAttribute('data-article-id') : null,
      };
    });

    // The feed starts immediately: no spacer, page at the top, and the
    // first (newest) article is the one selected.
    expect(state.scrollTop).toBe(0);
    expect(state.spacerHeight).toBe(0);
    expect(state.firstArticleTop).toBeLessThan(400);
    expect(state.selectedId).toBe('a599');
  });

  test('a selection inside the initial window does not scroll or add a spacer', async ({ page }) => {
    const state = await rerenderTimeline(page, { feedID: 'feed-1', articleID: 'a599' });

    expect(state.scrollTop).toBe(0);
    expect(state.spacerHeight).toBe(0);
    expect(state.selectedTop).toBeLessThan(400);
  });
});
