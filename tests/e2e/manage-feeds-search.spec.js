/**
 * Manage Feeds search E2E Tests
 *
 * The Manage Feeds modal has a fuzzy search box that filters subscribed
 * feeds by title as the user types (out-of-order characters allowed).
 * These specs seed the real (OPFS-backed) database through feed
 * discovery (network stubbed with routes), open the modal, and drive
 * the search input.
 */

import { test, expect } from '@playwright/test';

const FEEDS = [
  {
    site: 'https://alpha.example/',
    title: 'Alpha News',
    feedUrl: 'https://alpha.example/feed.xml',
  },
  {
    site: 'https://beta.example/',
    title: 'Beta Reviews',
    feedUrl: 'https://beta.example/feed.xml',
  },
  {
    site: 'https://gamma.example/',
    title: 'Gamma Café',
    feedUrl: 'https://gamma.example/feed.xml',
  },
];

const SITE_HTML = (feedUrl, title) => `<!DOCTYPE html>
<html><head>
<title>${title}</title>
<link rel="alternate" type="application/rss+xml" title="${title}" href="${feedUrl}">
</head><body>Placeholder page for ${title}</body></html>`;

const FEED_XML = (title) => `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"><channel>
<title>${title}</title>
<link>https://example.com</link>
<description>Stub feed for manage-feeds search tests</description>
</channel></rss>`;

test.describe('Manage Feeds fuzzy search', () => {
  // Feed discovery fetches external URLs; the app's strict connect-src
  // CSP would block them in the test browser.
  test.use({ bypassCSP: true });

  test.beforeEach(async ({ page }) => {
    for (const feed of FEEDS) {
      await page.route(feed.site, (route) =>
        route.fulfill({
          contentType: 'text/html',
          body: SITE_HTML(feed.feedUrl, feed.title),
        })
      );
      await page.route(feed.feedUrl, (route) =>
        route.fulfill({
          contentType: 'application/rss+xml',
          body: FEED_XML(feed.title),
        })
      );
    }

    await page.goto('/');
    const component = page.locator('rss-feed-component');
    await expect(component).toBeVisible();
    await expect(component).toHaveJSProperty('initialized', true);

    // Seed the database through the app's own add-feed flow.
    await component.evaluate((el, feedSpecs) => {
      return Promise.all(feedSpecs.map((spec) => el.addFeedInBackground(spec.site)));
    }, FEEDS);

    // Open Manage Feeds via the same method the hamburger menu uses.
    await component.evaluate((el) => el.openManageFeedsModal());
  });

  test('shows a search input and all feeds initially', async ({ page }) => {
    const search = page.locator('.rss-manage-feed-search');
    await expect(search).toBeVisible();
    await expect(search).toHaveAttribute('aria-label', 'Filter feeds by title');

    const items = page.locator('.rss-manage-feed-item');
    await expect(items).toHaveCount(3);
    await expect(items.filter({ hasText: 'Alpha News' })).toHaveCount(1);
    await expect(items.filter({ hasText: 'Beta Reviews' })).toHaveCount(1);
    await expect(items.filter({ hasText: 'Gamma Café' })).toHaveCount(1);
  });

  test('filters the list to matching feeds as the user types', async ({ page }) => {
    const search = page.locator('.rss-manage-feed-search');
    await search.fill('reviews');

    const items = page.locator('.rss-manage-feed-item');
    await expect(items).toHaveCount(1);
    await expect(items.filter({ hasText: 'Beta Reviews' })).toHaveCount(1);
  });

  test('fuzzy matches out-of-order characters', async ({ page }) => {
    const search = page.locator('.rss-manage-feed-search');
    // "anw" is a subsequence of "Alpha News" but of no other title.
    await search.fill('anw');

    const items = page.locator('.rss-manage-feed-item');
    await expect(items).toHaveCount(1);
    await expect(items.filter({ hasText: 'Alpha News' })).toHaveCount(1);
  });

  test('ignores case and diacritics', async ({ page }) => {
    const search = page.locator('.rss-manage-feed-search');
    await search.fill('CAFE');

    const items = page.locator('.rss-manage-feed-item');
    await expect(items).toHaveCount(1);
    await expect(items.filter({ hasText: 'Gamma Café' })).toHaveCount(1);
  });

  test('shows an empty state when nothing matches', async ({ page }) => {
    const search = page.locator('.rss-manage-feed-search');
    await search.fill('zzz');

    await expect(page.locator('.rss-manage-feed-item')).toHaveCount(0);
    await expect(page.locator('.rss-manage-feed-list .rss-empty-state')).toHaveText(
      'No feeds match "zzz".'
    );
  });

  test('shows every feed again when the query is cleared', async ({ page }) => {
    const search = page.locator('.rss-manage-feed-search');
    await search.fill('anw');
    await expect(page.locator('.rss-manage-feed-item')).toHaveCount(1);

    await search.fill('');
    await expect(page.locator('.rss-manage-feed-item')).toHaveCount(3);
  });

  test('keeps the query applied after a feed refresh', async ({ page }) => {
    const search = page.locator('.rss-manage-feed-search');
    await search.fill('anw');
    await expect(page.locator('.rss-manage-feed-item')).toHaveCount(1);

    const refreshButton = page
      .locator('.rss-manage-feed-item')
      .filter({ hasText: 'Alpha News' })
      .getByRole('button', { name: 'Refresh' });
    await refreshButton.click();

    // The list re-renders from fresh database data, still filtered.
    await expect(page.locator('.rss-manage-feed-item')).toHaveCount(1);
    await expect(search).toHaveValue('anw');
  });
});
