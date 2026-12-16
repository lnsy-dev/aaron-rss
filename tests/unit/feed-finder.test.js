/**
 * Feed Finder Unit Tests
 *
 * Tests RSS/Atom feed discovery from HTML pages, including decoding of
 * HTML entities in feed titles.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

describe('feed-finder', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.stubGlobal('fetch', vi.fn());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  async function importFeedFinder() {
    return await import('../../src/lib/feed-finder.js');
  }

  function mockFetchResponse(text, contentType = 'text/html') {
    return {
      ok: true,
      status: 200,
      headers: { 'content-type': contentType },
      text: async () => text,
    };
  }

  function mockNotFound() {
    return { ok: false, status: 404, text: async () => 'Not found' };
  }

  function mockJSONResponse(text, contentType = 'application/json') {
    return { ok: true, status: 200, headers: { 'content-type': contentType }, text: async () => text };
  }

  it('decodes HTML entities in discovered feed titles', async () => {
    const html = `
      <!DOCTYPE html>
      <html>
        <head>
          <link rel="alternate" type="application/rss+xml"
                title="Hackaday &raquo; Feed"
                href="/rss.xml">
        </head>
        <body></body>
      </html>
    `;
    const rss = `
      <?xml version="1.0"?>
      <rss version="2.0">
        <channel>
          <title>Hackaday</title>
          <link>https://hackaday.com</link>
        </channel>
      </rss>
    `;

    fetch.mockImplementation(async (url) => {
      if (url === 'https://hackaday.com/') return mockFetchResponse(html);
      if (url === 'https://hackaday.com/rss.xml') {
        return mockFetchResponse(rss, 'application/rss+xml');
      }
      return mockNotFound();
    });

    const { findFeeds } = await importFeedFinder();
    const feeds = await findFeeds('https://hackaday.com/');

    expect(feeds).toHaveLength(1);
    expect(feeds[0].title).toBe('Hackaday » Feed');
    expect(feeds[0].url).toBe('https://hackaday.com/rss.xml');
  });

  it('decodes multiple named entities in the feed title', async () => {
    const html = `
      <!DOCTYPE html>
      <html>
        <head>
          <link rel="alternate" type="application/rss+xml"
                title="Tom &amp; Jerry &raquo; Feed"
                href="/rss.xml">
        </head>
      </html>
    `;
    const rss = `
      <?xml version="1.0"?>
      <rss version="2.0">
        <channel>
          <title>Example</title>
          <link>https://example.com</link>
        </channel>
      </rss>
    `;

    fetch.mockImplementation(async (url) => {
      if (url === 'https://example.com/') return mockFetchResponse(html);
      if (url === 'https://example.com/rss.xml') {
        return mockFetchResponse(rss, 'application/rss+xml');
      }
      return mockNotFound();
    });

    const { findFeeds } = await importFeedFinder();
    const feeds = await findFeeds('https://example.com/');

    expect(feeds).toHaveLength(1);
    expect(feeds[0].title).toBe('Tom & Jerry » Feed');
  });

  it('discovers the feed of a Cloudflare-fronted WordPress homepage (wildhunt.org)', async () => {
    // Regression shape: the legitimate homepage carries Cloudflare's
    // JS-detection script and advertises its feed at /feed in both a
    // <link> tag and a header anchor. Discovery must return /feed.
    const html = `
      <!DOCTYPE html>
      <html>
        <head>
          <title>The Wild Hunt - Modern Pagan News &amp; Perspectives</title>
          <link rel="alternate" type="application/rss+xml" title="The Wild Hunt &raquo; Feed" href="https://wildhunt.org/feed" />
          <link rel="alternate" type="application/rss+xml" title="The Wild Hunt &raquo; Comments Feed" href="https://wildhunt.org/comments/feed" />
          <script>var u='/cdn-cgi/challenge-platform/scripts/jsd/main.js?ray=a6a95f4dab5929ab';</script>
        </head>
        <body><a href="https://wildhunt.org/feed" title="Link to RSS Feed">RSS</a></body>
      </html>
    `;
    const rss = `
      <?xml version="1.0" encoding="UTF-8"?>
      <rss version="2.0"><channel>
        <title>The Wild Hunt</title>
        <link>https://wildhunt.org/</link>
        <description>Modern Pagan News</description>
      </channel></rss>
    `;

    fetch.mockImplementation(async (url) => {
      if (url === 'https://wildhunt.org/') return mockFetchResponse(html);
      if (url === 'https://wildhunt.org/feed' || url === 'https://wildhunt.org/comments/feed') {
        return mockFetchResponse(rss, 'application/rss+xml');
      }
      return mockNotFound();
    });

    const { findFeeds } = await importFeedFinder();
    const feeds = await findFeeds('https://wildhunt.org/');

    expect(feeds.length).toBeGreaterThan(0);
    expect(feeds[0].url).toBe('https://wildhunt.org/feed');
  });

  it('discovers Bluesky profile RSS feeds', async () => {
    const profileHtml = `
      <!DOCTYPE html>
      <html>
        <head><title>Bluesky Profile</title></head>
        <body></body>
      </html>
    `;
    const rss = `
      <?xml version="1.0"?>
      <rss version="2.0">
        <channel>
          <title>@handle.bsky.social on Bluesky</title>
          <link>https://bsky.app/profile/handle.bsky.social</link>
        </channel>
      </rss>
    `;

    fetch.mockImplementation(async (url) => {
      if (url === 'https://bsky.app/profile/handle.bsky.social') {
        return mockFetchResponse(profileHtml);
      }
      if (url === 'https://bsky.app/profile/handle.bsky.social/rss') {
        return mockFetchResponse(rss, 'application/rss+xml');
      }
      return mockNotFound();
    });

    const { findFeeds } = await importFeedFinder();
    const feeds = await findFeeds('https://bsky.app/profile/handle.bsky.social');

    expect(feeds).toHaveLength(1);
    expect(feeds[0].url).toBe('https://bsky.app/profile/handle.bsky.social/rss');
    expect(feeds[0].title).toBe('@handle.bsky.social on Bluesky');
  });

  it('discovers Mastodon @handle Atom feeds', async () => {
    const profileHtml = `
      <!DOCTYPE html>
      <html>
        <head><title>Mastodon Profile</title></head>
        <body></body>
      </html>
    `;
    const atom = `
      <?xml version="1.0"?>
      <feed xmlns="http://www.w3.org/2005/Atom">
        <title>@handle on mastodon.social</title>
        <link href="https://mastodon.social/@handle"/>
      </feed>
    `;

    fetch.mockImplementation(async (url) => {
      if (url === 'https://mastodon.social/@handle') {
        return mockFetchResponse(profileHtml);
      }
      if (url === 'https://mastodon.social/@handle.atom') {
        return mockFetchResponse(atom, 'application/atom+xml');
      }
      return mockNotFound();
    });

    const { findFeeds } = await importFeedFinder();
    const feeds = await findFeeds('https://mastodon.social/@handle');

    expect(feeds).toHaveLength(1);
    expect(feeds[0].url).toBe('https://mastodon.social/@handle.atom');
    expect(feeds[0].title).toBe('@handle on mastodon.social');
  });

  it('discovers Mastodon /users/handle Atom feeds', async () => {
    const profileHtml = `
      <!DOCTYPE html>
      <html>
        <head><title>Mastodon Profile</title></head>
        <body></body>
      </html>
    `;
    const atom = `
      <?xml version="1.0"?>
      <feed xmlns="http://www.w3.org/2005/Atom">
        <title>@handle on mastodon.social</title>
        <link href="https://mastodon.social/@handle"/>
      </feed>
    `;

    fetch.mockImplementation(async (url) => {
      if (url === 'https://mastodon.social/users/handle') {
        return mockFetchResponse(profileHtml);
      }
      if (url === 'https://mastodon.social/@handle.atom') {
        return mockFetchResponse(atom, 'application/atom+xml');
      }
      return mockNotFound();
    });

    const { findFeeds } = await importFeedFinder();
    const feeds = await findFeeds('https://mastodon.social/users/handle');

    expect(feeds).toHaveLength(1);
    expect(feeds[0].url).toBe('https://mastodon.social/@handle.atom');
  });

  it('does not treat JSON error bodies as feeds, even when they mention version and items', async () => {
    const junk = JSON.stringify({
      version: 2,
      items: 'not an array',
      error: 'Not found',
    });

    fetch.mockImplementation(async () => mockJSONResponse(junk));

    const { findFeeds } = await importFeedFinder();
    const feeds = await findFeeds('https://example.com/');

    expect(feeds).toHaveLength(0);
  });

  it('does not treat HTML pages as JSON feeds', async () => {
    const junk = '{ "meta": { "version": 3 }, "data": { "items": [1, 2] } }';

    fetch.mockImplementation(async () => mockJSONResponse(junk));

    const { findFeeds } = await importFeedFinder();
    const feeds = await findFeeds('https://example.com/');

    expect(feeds).toHaveLength(0);
  });

  it('discovers JSON Feed documents served as JSON', async () => {
    const jsonFeed = JSON.stringify({
      version: 'https://jsonfeed.org/version/1.1',
      title: 'Example JSON Feed',
      home_page_url: 'https://example.com',
      items: [{ id: '1', title: 'First post', url: 'https://example.com/1' }],
    });

    fetch.mockImplementation(async (url) => {
      if (url === 'https://example.com/feed.json') {
        return mockJSONResponse(jsonFeed, 'application/feed+json');
      }
      return mockNotFound();
    });

    const { findFeeds } = await importFeedFinder();
    const feeds = await findFeeds('https://example.com/feed.json');

    expect(feeds).toHaveLength(1);
    expect(feeds[0].url).toBe('https://example.com/feed.json');
  });

  it('does not crash discovery when a feed content type carries a broken body', async () => {
    fetch.mockImplementation(async () => mockJSONResponse('{not json', 'application/feed+json'));

    const { findFeeds } = await importFeedFinder();
    const feeds = await findFeeds('https://example.com/');

    expect(Array.isArray(feeds)).toBe(true);
  });

  describe('YouTube channel feeds', () => {
    const CHANNEL_ID = 'UCfeed1111111111111111';
    const CANONICAL_FEED_URL = `https://www.youtube.com/feeds/videos.xml?channel_id=${CHANNEL_ID}`;
    const channelPageHtml = `
      <!DOCTYPE html>
      <html>
        <head>
          <title>Test Channel - YouTube</title>
          <meta property="og:title" content="Test Channel">
          <link rel="canonical" href="https://www.youtube.com/channel/${CHANNEL_ID}">
          <link rel="alternate" type="application/rss+xml" title="RSS" href="${CANONICAL_FEED_URL}">
        </head>
        <body></body>
      </html>
    `;
    const channelRss = `
      <?xml version="1.0"?>
      <feed xmlns="http://www.w3.org/2005/Atom">
        <title>Test Channel</title>
        <link href="https://www.youtube.com/channel/${CHANNEL_ID}"/>
      </feed>
    `;

    function mockYouTubeFetch({ canonical = 'ok', uu = 'ok', uulf = 'not-found' } = {}) {
      const uuUrl = `https://www.youtube.com/feeds/videos.xml?playlist_id=UU${CHANNEL_ID.slice(2)}`;
      const uulfUrl = `https://www.youtube.com/feeds/videos.xml?playlist_id=UULF${CHANNEL_ID.slice(2)}`;

      fetch.mockImplementation(async (url) => {
        if (url === CANONICAL_FEED_URL) {
          return canonical === 'ok'
            ? mockFetchResponse(channelRss, 'application/atom+xml')
            : mockNotFound();
        }
        if (url === uuUrl) {
          return uu === 'ok' ? mockFetchResponse(channelRss, 'application/atom+xml') : mockNotFound();
        }
        if (url === uulfUrl) {
          return uulf === 'ok' ? mockFetchResponse(channelRss, 'application/atom+xml') : mockNotFound();
        }
        if (url.startsWith('https://www.youtube.com/@')) {
          return mockFetchResponse(channelPageHtml);
        }
        return mockNotFound();
      });
    }

    it('discovers an @handle channel feed via the page\'s advertised RSS link', async () => {
      mockYouTubeFetch();

      const { findFeeds } = await importFeedFinder();
      const feeds = await findFeeds('https://www.youtube.com/@SomeChannel');

      expect(feeds).toHaveLength(1);
      expect(feeds[0].url).toBe(CANONICAL_FEED_URL);
      expect(feeds[0].title).toBe('Test Channel');
    });

    it('resolves an @handle page without an RSS link via the page channel id', async () => {
      fetch.mockImplementation(async (url) => {
        if (url === CANONICAL_FEED_URL) {
          return mockFetchResponse(channelRss, 'application/atom+xml');
        }
        if (url.startsWith('https://www.youtube.com/@')) {
          // No <link rel=alternate> tag; the page JSON names the channel.
          return mockFetchResponse(
            `<html><head><meta property="og:title" content="Test Channel"></head>` +
            `<body><script>{"externalId":"${CHANNEL_ID}"}</script></body></html>`
          );
        }
        return mockNotFound();
      });

      const { findFeeds } = await importFeedFinder();
      const feeds = await findFeeds('https://www.youtube.com/@SomeChannel');

      expect(feeds).toHaveLength(1);
      expect(feeds[0].url).toBe(CANONICAL_FEED_URL);
    });

    it('ignores unrelated channel ids mentioned on @handle pages', async () => {
      // @handle pages mention other channels' IDs (e.g. the featured
      // video's channel) before the page's own; the advertised RSS link
      // must win over the first channelId in the JSON.
      fetch.mockImplementation(async (url) => {
        if (url === CANONICAL_FEED_URL) {
          return mockFetchResponse(channelRss, 'application/atom+xml');
        }
        if (url.startsWith('https://www.youtube.com/@')) {
          return mockFetchResponse(
            `<html><body><script>{"channelId":"UCdecoy000000000000000","externalId":"${CHANNEL_ID}"}` +
            `</script></body></html>`
          );
        }
        return mockNotFound();
      });

      const { findFeeds } = await importFeedFinder();
      const feeds = await findFeeds('https://www.youtube.com/@SomeChannel');

      expect(feeds).toHaveLength(1);
      expect(feeds[0].url).toBe(CANONICAL_FEED_URL);
    });

    it('reports the canonical feed URL even when only the uploads twin answers', async () => {
      // While YouTube's channel_id feeds 404, the uploads playlist twin
      // keeps working — discovery must still land the canonical URL as
      // the subscription identity.
      mockYouTubeFetch({ canonical: 'not-found', uu: 'ok' });

      const { findFeeds } = await importFeedFinder();
      const feeds = await findFeeds('https://www.youtube.com/@SomeChannel');

      expect(feeds).toHaveLength(1);
      expect(feeds[0].url).toBe(CANONICAL_FEED_URL);
    });

    it('rescues a direct channel_id feed URL that is currently 404ing', async () => {
      mockYouTubeFetch({ canonical: 'not-found', uu: 'ok' });

      const { findFeeds } = await importFeedFinder();
      const feeds = await findFeeds(CANONICAL_FEED_URL);

      expect(feeds).toHaveLength(1);
      expect(feeds[0].url).toBe(CANONICAL_FEED_URL);
    });

    it('resolves /channel/UC... URLs without fetching the channel page', async () => {
      mockYouTubeFetch();

      const { findFeeds } = await importFeedFinder();
      const feeds = await findFeeds(`https://www.youtube.com/channel/${CHANNEL_ID}`);

      expect(feeds).toHaveLength(1);
      expect(feeds[0].url).toBe(CANONICAL_FEED_URL);
      // The page URL is probed once by the generic input check; channel
      // resolution itself builds the feed URL from the path without a
      // second page fetch.
      const pageFetches = fetch.mock.calls.filter(
        ([url]) => url === `https://www.youtube.com/channel/${CHANNEL_ID}`
      );
      expect(pageFetches).toHaveLength(1);
    });

    it('finds nothing when no candidate feed answers', async () => {
      mockYouTubeFetch({ canonical: 'not-found', uu: 'not-found', uulf: 'not-found' });

      const { findFeeds } = await importFeedFinder();
      const feeds = await findFeeds('https://www.youtube.com/@SomeChannel');

      expect(feeds).toHaveLength(0);
    });

    it('does not treat non-channel YouTube URLs as channel feeds', async () => {
      fetch.mockImplementation(async () => mockNotFound());

      const { findFeeds } = await importFeedFinder();
      const feeds = await findFeeds('https://www.youtube.com/watch?v=dQw4w9WgXcQ');

      expect(feeds).toHaveLength(0);
    });
  });
});
