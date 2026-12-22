/**
 * RSS Feed Component
 *
 * Main application UI for the Aaron RSS Electron app. Provides a
 * hamburger menu (Manage Feeds, Mark All Read, Settings, Export/Import
 * OPML), primary action buttons in a fixed footer (Add Feed, Refresh All),
 * and a collapsible feed/article list.
 *
 * Persistence goes through src/lib/database.js and src/lib/feed-manager.js.
 */

import DataroomElement from 'dataroom-js';
import {
  getStatus,
  initRSSSchema,
  loadSettings,
  saveSettings,
  updateFeedOpenOriginalByDefault,
  updateFeedAutoDownloadYouTube,
  loadArticleContent,
  countUnseenDownloadedVideos,
  markDownloadedVideoSeen,
  saveDownloadedVideoPosition,
  getDownloadedVideoPlaybackPosition,
  getDownloadedVideoForArticle,
  getDownloadedVideoForURL,
  createResearchTopic,
  deleteResearchTopic,
  updateResearchTopic,
  listResearchTopics,
  listResearchTopicArticles,
  addFeedToResearchTopic,
  removeFeedFromResearchTopic,
  countUnreadReadLaterArticles,
  deleteArticle as dbDeleteArticle,
  getReadLaterScrollPosition,
} from './lib/database.js';
import {
  discoverAndAddFeed,
  addFeed,
  addSnapshotFeed,
  refreshAllFeeds,
  refreshFeed,
  deleteFeed,
  loadAllFeeds,
  loadFeedsForDisplay,
  markArticleAsRead,
  markArticleAsUnread,
  toggleArticleStarred,
  markAllArticlesAsRead,
  downloadArticleYouTubeVideo,
  downloadYouTubeVideoFromURL,
  deleteArticleYouTubeVideo,
  onVideoLibraryChanged,
  isYouTubeChannelFeedSubscribed,
  subscribeToYouTubeChannelFeed,
  downloadArticlePodcast,
  deleteArticlePodcast,
  loadDownloadedArticles,
  loadReadLaterArticles,
  setArticleReadLater,
  setArticleReadLaterScroll,
  saveOfflineArticleCopy,
  loadOfflineArticleCopy,
  deleteOfflineArticleCopy,
  deleteArticle,
  loadDownloadedPodcastArticles,
  ensureFeedSubscribed,
  clearResearchTopicArticles,
} from './lib/feed-manager.js';
import { fuzzyFilterByTitle } from './lib/fuzzy-match.js';
import { showVideoDownloadToast } from './lib/video-download-toast.js';
import { stopMediaElement, stopMediaPlayback } from './lib/media-cleanup.js';
import { FFMPEG_INSTALL_URL } from './lib/ffmpeg-notice.js';
import { showToast as showAppToast, showProgressToast } from './lib/toast.js';
import { isFullScreen, toggleFullScreen as toggleDocumentFullScreen } from './lib/fullscreen.js';
import { shouldCaptureEscape, syncEscapeCapture } from './lib/escape-capture.js';
import {
  isFileSystemAccessSupported,
  isUserCancellation,
  saveBytesToDisk,
  saveTextToDisk,
  saveCSSToDisk,
  saveOPMLToDisk,
  pickCSSTextFileFromDisk,
  pickOPMLFileFromDisk,
} from './lib/file-storage.js';
import { exportOPML, parseOPML } from './lib/opml.js';
import { stripHTML, repairBrokenEntitiesInHTML } from './lib/html-utils.js';
import { extractArticle, CLOUDFLARE_CHALLENGE_CODE } from './lib/article-extractor.js';
import {
  ARTICLE_FONT_DEFAULT_STEP,
  articleFontStepAttrValue,
  clampArticleFontStep,
  getArticleFontAction,
  parseArticleFontStep,
} from './lib/article-font.js';
import { renderMarkdown } from './lib/markdown-renderer.js';
import { generateFrontMatter } from './lib/yaml-front-matter.js';
import { sortFeedsByUnreadCount, buildTimelineItems } from './lib/feed-sorting.js';
import {
  identifySocialURL,
  fetchSocialPost,
  renderBlueskyText,
} from './lib/social-post.js';
import { highlightMatches, clearHighlights } from './lib/find-highlights.js';
import {
  detectKeyboardPlatform,
  getQuickKeyGroups,
  isQuickKeysEvent,
  isDistractionFreeShortcutEvent,
} from './lib/quick-keys.js';
import { getCommandKeyLabels } from './lib/command-shortcuts.js';
import { isYouTubeURL, isYouTubeStream, isYouTubeHostURL, extractYouTubeVideoID, getYouTubeEmbedURL } from './lib/youtube.js';
import {
  createOriginalSiteEmbed,
  navigateOriginalSiteEmbed,
  isOriginalEmbedEscapeMessage,
  ORIGINAL_EMBED_BLOCKED_EVENT,
} from './lib/original-embed.js';
import { isElectronAvailable, buildVideoMediaUrl } from './lib/youtube-bridge.js';
import { isPodcastEpisode } from './lib/podcast.js';
import { isPodcastDownloadAvailable } from './lib/podcast-bridge.js';
import { registerResearchApiBridge } from './lib/research-api-bridge.js';
import {
  getUsableImageURL,
  deriveImageFilename,
  buildImageAcceptTypes,
} from './lib/image-utils.js';
import { fetchBytes } from './lib/rss-network.js';
import {
  WINDOWED_RENDER_DEFAULTS,
  MAX_CHUNKS_PER_TICK,
  ESTIMATED_ITEM_HEIGHT_PX,
  rollingAverage,
  appendCount,
  trimStartCount,
  trimEndCount,
  buildGroupedRenderPlan,
  findItemIndex,
} from './lib/windowed-list.js';
import DOMPurify from 'dompurify';
import { createRefreshRenderScheduler } from './lib/refresh-render-scheduler.js';

const DEFAULT_SETTINGS = {
  sourcesFolder: 'sources',
  refreshInterval: 5,
  maxArticlesPerFeed: 50,
  refreshConcurrency: 4,
  showUnreadOnly: false,
  viewMode: 'timeline',
  theme: '',
  articleFontStep: ARTICLE_FONT_DEFAULT_STEP,
};

/** Minimum/maximum refresh interval allowed in the settings UI (minutes). */
const REFRESH_INTERVAL_BOUNDS = { min: 0, max: 1440 };

/** Minimum/maximum concurrent feed fetches allowed in the settings UI. */
const REFRESH_CONCURRENCY_BOUNDS = { min: 1, max: 16 };

/** Per-refresh timeout so a hung feed/network call cannot lock the UI forever. */
const REFRESH_TIMEOUT_MS = 120000;

/**
 * Minimum delay between incremental list re-renders while a refresh is
 * fetching. Each completed feed updates this.feeds; re-rendering the whole
 * content area per animation frame for those updates would monopolize the
 * main thread and swallow the user's clicks. One render per interval keeps
 * the list visibly filling in while interactions stay responsive.
 */
const REFRESH_MERGE_RENDER_INTERVAL_MS = 1000;

/** How long the floating video chrome stays visible without mouse movement. */
const VIDEO_CHROME_HIDE_DELAY_MS = 10000;

/** How often a Read Later article's scroll offset is written while scrolling. */
const READ_LATER_SCROLL_SAVE_INTERVAL_MS = 2000;

/** @type {string} */
const THEME_STYLE_ID = 'user-theme-style';

class RSSFeedComponent extends DataroomElement {
  /**
   * Initialize the component, schema, settings, and feeds.
   *
   * @async
   * @returns {Promise<void>}
   */
  async initialize() {
    // If the element is reconnected to the DOM after a successful setup,
    // do not rebuild the chrome; just refresh the view and restart the
    // background timer. This also protects against any scenario that would
    // create duplicate content areas, which can leave stale rendered content
    // visible.
    if (this._rssSetupStarted) {
      if (this.initialized) {
        this.refreshFeeds();
        this._startAutoRefresh();
      }
      return;
    }
    this._rssSetupStarted = true;

    this.settings = { ...DEFAULT_SETTINGS };
    // Timeline is the default view; a saved setting can switch to feeds.
    // 'videos' is an overlay state driven by the footer Videos button.
    this.viewMode = this.settings.viewMode === 'feeds' ? 'feeds' : 'timeline';
    this._videosReturnMode = this.viewMode === 'feeds' ? 'feeds' : 'timeline';
    // Radio group of view-mode icons in the footer (timeline / feeds / videos).
    this.viewModeInputs = {};
    this.videosButton = null;
    // Read Later view state: cached {feed, article} pairs, a render
    // generation guard, and the unread count for the footer badge.
    this._readLaterEntries = null;
    this._readLaterRenderGeneration = 0;
    this._readLaterUnreadCount = 0;
    this._readLaterBadgeEl = null;
    this._pendingOfflineSave = null;
    this.podcastsButton = null;
    // Research Topic view state: which topic is open in the topic view.
    this._topicView = null;
    // Cached {feed, article} pairs for the topic view (see renderTopicView).
    this._topicEntries = null;
    this._topicRenderGeneration = 0;
    this.feeds = [];
    this.isRefreshing = false;
    this.activeModal = null;
    // Distraction Free Mode: hides the app chrome (header, footer, and
    // article action buttons) and, inside an open article viewer,
    // everything except the reading body. Toggled by the command-panel
    // command; keyboard controls keep working.
    this.distractionFree = false;
    // Shown at most once per session: the FFmpeg install dialog appears
    // the first time a download runs without FFmpeg (see
    // _maybeShowFFmpegInstallNotice).
    this._ffmpegInstallNoticeShown = false;
    this._articleViewerOverlay = null;
  // Cached {feed, article} pairs for the Videos view (see renderVideosView).
  this._videosEntries = null;
  // Monotonic guard so superseded async Videos-view renders never draw
  // (see renderVideosView).
  this._videosRenderGeneration = 0;
  // Ready (downloaded, unwatched) video count for the footer badge.
  this._videosReadyCount = 0;
  this._videosReadyBadgeEl = null;
  // A finished download records the video in the library (see
  // onVideoLibraryChanged in feed-manager); re-render the Videos view in
  // place when it is open so the new video shows up without switching
  // views (see _handleVideoLibraryChanged).
  this._videoLibraryUnsubscribe = onVideoLibraryChanged(() =>
    this._handleVideoLibraryChanged()
  );
  // Cached {feed, article} pairs for the Podcasts view (see
  // renderPodcastsView).
  this._podcastsEntries = null;
  // Monotonic guard so superseded async Podcasts-view renders never
  // draw (see renderPodcastsView).
  this._podcastsRenderGeneration = 0;
  // "Play All" chain state (see _startPlayAll): the entries still to
  // open, whether the chain is currently running, and which media kind
  // ('videos' or 'podcasts') it is playing. Podcasts open in the podcast
  // viewer; the chain advances when their audio 'ended' event fires.
  this._playAllQueue = [];
  this._playAllActive = false;
  this._playAllKind = 'videos';
  // Video players created for embedded downloaded-video playback (see
  // _embeddedDownloadedVideo). Tracked so closing a viewer can stop
  // them deterministically and a re-open cannot end up with two
  // overlapping playbacks.
  this._videoPlayers = new Set();
    this._scrollLockCount = 0;
    this._previousBodyOverflow = '';
    this._previousHtmlOverflow = '';
    this._refreshTimer = null;
    this._lastRefreshAt = 0;
    this._visibilityHandler = null;
    this._renderFrame = null;
    this._keyboardHandler = null;
    this._fullScreenChangeHandler = null;
    this._originalEmbedMessageHandler = null;
    this._escapeCaptured = false;
    this._selectedArticle = null;
    this._lastViewedArticle = null;
    this._nextArticleAfterViewed = null;
    // Most recent "mark as read" that can be undone with Ctrl/Cmd+Z
    // (see undoMarkAsRead). Only the last action is undoable.
    this._lastMarkRead = null;
    // Windowed rendering state (see src/lib/windowed-list.js). The flat
    // session drives the timeline/topic views; the grouped session tracks
    // which feeds have rendered article rows in the grouped feeds view.
    this._flatWindow = null;
    this._groupedRender = null;
    this._windowedScrollTicking = false;
    // True while a grouped view render is assigning details.open; the
    // toggle events those assignments queue must not be mistaken for
    // user-initiated feed expansions.
    this._suppressToggleRender = false;

    this.classList.add('rss-feed-component');

    this.renderHeader();
    this.renderFooter();
    this.initializeCommandPanel();
    this.statusLine = this.create('p', { class: 'rss-status' }, this.footer);
    this.statusFadeTimeout = null;
    this.contentArea = this.create('div', { class: 'rss-content-area' });
    // Toasts are owned by the central toast system (src/lib/toast.js).
    this._refreshToast = null;
    this._refreshProgress = null;
    // Bounds incremental re-renders while a refresh is fetching so the
    // fetch pipeline cannot monopolize the main thread with full list
    // rebuilds (see _mergeUpdatedFeed).
    this._refreshMergeRender = createRefreshRenderScheduler(
      () => this.scheduleRenderFeeds(),
      REFRESH_MERGE_RENDER_INTERVAL_MS
    );

    try {
      const status = await getStatus();
      await initRSSSchema();
      // In Electron, answer the main process's external watch API
      // queries (research topics, articles, scraped markdown). No-op in
      // the browser, where there is no API server.
      registerResearchApiBridge();
      this.settings = { ...DEFAULT_SETTINGS, ...(await loadSettings()) };
      // Saved values are strings; normalize and clamp the persisted font step.
      this.settings.articleFontStep = parseArticleFontStep(this.settings.articleFontStep);
      this._applyArticleFontStep();
      const savedMode = this.settings.viewMode;
      if (savedMode === 'videos' || savedMode === 'read-later' || savedMode === 'topic') {
        // Videos, Read Later, and the Research Topic view are transient
        // overlays; land on the return mode instead.
        this.viewMode = this._videosReturnMode;
        this.settings.viewMode = this.viewMode;
      } else {
        this.viewMode = savedMode === 'feeds' ? 'feeds' : 'timeline';
        this._videosReturnMode = this.viewMode;
      }
      this._syncViewToggle();

      this.setStatus(
        status.persistent
          ? 'Persistent storage (OPFS) active'
          : 'Transient in-memory database — export subscriptions as OPML to keep your list'
      );

      this.applyTheme();
      await this.refreshFeeds();
      await this._refreshVideosReadyBadge();
      this._lastRefreshAt = Date.now();
      this._startAutoRefresh();
      this.initialized = true;
    } catch (error) {
      console.error('RSS initialization failed:', error);
      this.setStatus(`Database error: ${error.message}`);
      this.initialized = true;
    }

    this._setupKeyboardNavigation();
    this._setupFind();

    // Close menus/modals when clicking outside.
    this._documentClickHandler = (e) => this.handleDocumentClick(e);
    document.addEventListener('click', this._documentClickHandler);

    // Single delegated handler for the whole article list avoids creating
    // hundreds of per-article listeners that leak data across refreshes.
    this._contentClickHandler = (e) => this._handleContentClick(e);
    this.contentArea.addEventListener('click', this._contentClickHandler);

    // Windowed rendering: grow/trim the rendered article window as the
    // page scrolls, and lazily render a collapsed feed's rows when the
    // user expands it. The toggle event does not bubble, so the listener
    // runs in the capture phase to see every feed's details element.
    this._windowedScrollHandler = () => this._handleWindowedScroll();
    window.addEventListener('scroll', this._windowedScrollHandler, { passive: true });
    this._detailsToggleHandler = (event) => this._handleDetailsToggle(event);
    this.contentArea.addEventListener('toggle', this._detailsToggleHandler, true);

    this._setupImageContextMenu();

    // Thank-you dialog on startup. Skipped for automated browsers (e2e
    // tests) so the modal overlay does not block scripted interactions.
    if (!navigator.webdriver) {
      this.showThanksModal();
    }
  }

  /**
   * Show a thank-you modal with a link to the project's Ko-fi page.
   *
   * @returns {void}
   */
  showThanksModal() {
    const modal = this.createModal('Welcome to Aaron RSS');

    const message = document.createElement('p');
    message.className = 'rss-thanks-message';
    message.textContent = 'Thank you for using Aaron RSS! If you find it useful and would like to support its development, consider buying me a coffee.';
    modal.body.appendChild(message);

    const buttonContainer = document.createElement('div');
    buttonContainer.className = 'rss-modal-buttons';

    const kofiButton = document.createElement('button');
    kofiButton.className = 'rss-button-primary rss-thanks-kofi-button';
    kofiButton.textContent = '☕ Support on Ko-fi';
    kofiButton.setAttribute('aria-label', 'Support Aaron RSS on Ko-fi');
    kofiButton.addEventListener('click', () => {
      this.openExternalURL('https://ko-fi.com/lnsy47369');
      this.closeModal();
    });
    buttonContainer.appendChild(kofiButton);

    const closeButton = document.createElement('button');
    closeButton.textContent = 'Close';
    closeButton.addEventListener('click', () => this.closeModal());
    buttonContainer.appendChild(closeButton);

    modal.body.appendChild(buttonContainer);
  }

  /**
   * Show the Quick Keys reference dialog.
   *
   * Lists every keyboard shortcut the app supports, grouped by concern,
   * with key caps rendered for the current platform. Opened from the
   * command panel, the native Help menu (Electron), or directly with
   * Cmd+? / Ctrl+? (see _handleKeyDown and electron/main.js).
   *
   * @returns {void}
   */
  showQuickKeysModal() {
    const platform = detectKeyboardPlatform();
    const modal = this.createModal('Quick Keys');

    const container = document.createElement('div');
    container.className = 'rss-quick-keys';

    for (const group of getQuickKeyGroups(platform)) {
      const section = document.createElement('section');
      section.className = 'rss-quick-keys-group';

      const heading = document.createElement('h3');
      heading.textContent = group.title;
      section.appendChild(heading);

      const list = document.createElement('ul');
      list.className = 'rss-quick-keys-list';

      for (const item of group.items) {
        const row = document.createElement('li');
        row.className = 'rss-quick-keys-row';

        const description = document.createElement('span');
        description.className = 'rss-quick-keys-description';
        description.textContent = item.description;
        row.appendChild(description);

        const keys = document.createElement('span');
        keys.className = 'rss-quick-keys-keys';
        for (const label of item.labels) {
          const key = document.createElement('kbd');
          key.className = 'rss-quick-keys-key';
          key.textContent = label;
          keys.appendChild(key);
        }
        row.appendChild(keys);

        list.appendChild(row);
      }

      section.appendChild(list);
      container.appendChild(section);
    }

    modal.body.appendChild(container);
  }

  /**
   * Render the app header with the hamburger menu.
   *
   * @returns {void}
   */
  renderHeader() {
    const header = this.create('header', { class: 'rss-header' });
    this.headerEl = header;
    this._syncHeaderHeight();
    // The header is sticky, so the view headers below it (Videos, Podcasts,
    // Read Later) must know how far down to stick. Font size changes and
    // window resizes both move that line, so track it instead of guessing
    // a hard-coded offset in CSS.
    if (typeof ResizeObserver !== 'undefined') {
      this._headerResizeObserver = new ResizeObserver(() => this._syncHeaderHeight());
      this._headerResizeObserver.observe(header);
    }
    window.addEventListener('resize', this._headerResizeHandler = () => this._syncHeaderHeight());

    const menuButton = document.createElement('button');
    menuButton.className = 'rss-hamburger';
    menuButton.setAttribute('aria-label', 'Commands');
    menuButton.textContent = '☰';
    menuButton.addEventListener('click', (e) => {
      e.stopPropagation();
      if (this.commandPanel) {
        this.commandPanel.openPanel();
      }
    });
    header.appendChild(menuButton);

    this.unreadCountBadge = document.createElement('span');
    this.unreadCountBadge.className = 'rss-unread-count';
    this.unreadCountBadge.setAttribute('aria-live', 'polite');
    this.unreadCountBadge.title = 'Unread articles';
    header.appendChild(this.unreadCountBadge);
  }

  /**
   * Publish the sticky header's height as the --rss-header-height custom
   * property, which the view headers (Videos, Podcasts, Read Later) use as
   * their sticky offset so their Play All buttons stop sliding underneath
   * the hamburger menu.
   *
   * @returns {void}
   */
  _syncHeaderHeight() {
    if (!this.headerEl) {
      return;
    }
    const height = Math.round(this.headerEl.getBoundingClientRect().height);
    if (height > 0) {
      this.style.setProperty('--rss-header-height', `${height}px`);
    }
  }

  /**
   * Render a fixed footer with the view radio menu and primary action buttons.
   *
   * @returns {void}
   */
  renderFooter() {
    this.footer = this.create('footer', { class: 'rss-footer' });
    const footer = this.footer;

    // The view switcher is a radio menu: one icon per view mode, with the
    // active option highlighted. Icons come from assets/solid and are
    // colored through CSS masks (fill follows --foreground-color).
    const viewToggle = document.createElement('div');
    viewToggle.className = 'rss-view-toggle';
    viewToggle.setAttribute('role', 'radiogroup');
    viewToggle.setAttribute('aria-label', 'View');
    viewToggle.title = 'Switch between the Timeline, Feeds, Videos, Podcasts, and Read Later views';

    const options = [
      { mode: 'timeline', label: 'Timeline view' },
      { mode: 'feeds', label: 'Feeds view' },
      { mode: 'videos', label: 'Videos view' },
      { mode: 'podcasts', label: 'Podcasts view' },
      { mode: 'read-later', label: 'Read Later view' },
    ];

    this.viewModeInputs = {};
    this.videosButton = null;
    this.podcastsButton = null;

    for (const option of options) {
      const optionWrap = document.createElement('span');
      // Keep the rss-videos-view-button / rss-podcasts-view-button
      // classes so the videos and podcasts options can be targeted
      // programmatically (command panel, tests) like before.
      optionWrap.className = `rss-view-toggle-option rss-view-toggle-option--${option.mode}`
        + (option.mode === 'videos' ? ' rss-videos-view-button' : '')
        + (option.mode === 'podcasts' ? ' rss-podcasts-view-button' : '');

      const input = document.createElement('input');
      input.type = 'radio';
      input.name = 'rss-view-mode';
      input.value = option.mode;
      input.className = 'rss-view-toggle-input';
      input.id = `rss-view-mode-${option.mode}`;
      input.checked = this.viewMode === option.mode;
      input.addEventListener('change', () => this._handleViewModeSelect(option.mode));

      const label = document.createElement('label');
      label.className = 'rss-view-toggle-option-label';
      label.htmlFor = input.id;
      label.title = option.label;
      label.setAttribute('aria-label', option.label);

      const icon = document.createElement('span');
      icon.className = `rss-view-toggle-icon rss-view-toggle-icon--${option.mode}`;
      label.appendChild(icon);

      optionWrap.appendChild(input);
      optionWrap.appendChild(label);
      viewToggle.appendChild(optionWrap);

      this.viewModeInputs[option.mode] = input;
      if (option.mode === 'videos') {
        this.videosButton = optionWrap;
        // Ready badge: a count bubble shown while downloaded videos are
        // waiting to be watched (see _refreshVideosReadyBadge).
        const readyBadge = document.createElement('span');
        readyBadge.className = 'rss-videos-ready-badge';
        readyBadge.hidden = true;
        optionWrap.appendChild(readyBadge);
        this._videosReadyBadgeEl = readyBadge;
      }
      if (option.mode === 'podcasts') {
        this.podcastsButton = optionWrap;
      }

      if (option.mode === 'read-later') {
        // Unread badge: a count bubble shown while read-later articles
        // are still waiting to be read (see _refreshReadLaterBadge).
        const unreadBadge = document.createElement('span');
        unreadBadge.className = 'rss-read-later-badge';
        unreadBadge.hidden = true;
        optionWrap.appendChild(unreadBadge);
        this._readLaterBadgeEl = unreadBadge;
      }
    }

    footer.appendChild(viewToggle);
    this._syncViewToggle();

    const refreshButton = document.createElement('button');
    refreshButton.className = 'rss-refresh-all-button';
    refreshButton.textContent = '↻';
    refreshButton.title = 'Refresh all feeds';
    refreshButton.setAttribute('aria-label', 'Refresh all feeds');
    refreshButton.addEventListener('click', () => this.handleRefreshAll());
    footer.appendChild(refreshButton);

    const addFeedButton = document.createElement('button');
    addFeedButton.className = 'rss-add-feed-button';
    addFeedButton.textContent = '⊕';
    addFeedButton.title = 'Add RSS feed';
    addFeedButton.setAttribute('aria-label', 'Add RSS feed');
    addFeedButton.addEventListener('click', () => this.openAddFeedModal());
    footer.appendChild(addFeedButton);
  }

  /**
   * Handle a view-mode radio being selected in the footer.
   *
   * Persists timeline/feeds modes to the settings table and re-renders;
   * videos and podcasts remain transient overlays (see _videosReturnMode).
   *
   * @param {string} mode - One of 'timeline', 'feeds', 'videos', 'podcasts', 'read-later', 'delete-read-later'
   * @returns {Promise<void>}
   */
  async _handleViewModeSelect(mode) {
    if (mode === this.viewMode) {
      return;
    }

    // Entering an overlay view (Videos/Podcasts/Read Later) records the
    // mode to return to.
    if ((mode === 'videos' || mode === 'podcasts' || mode === 'read-later' || mode === 'delete-read-later') && this.viewMode !== mode) {
      this._videosReturnMode = this.viewMode;
    }

    this.viewMode = mode;
    this.settings.viewMode = mode;
    this._syncViewToggle();

    // Leaving the Research Topic view drops its state; entering Videos
    // from it preserves it so returning from Videos reopens the topic.
    if (mode === 'timeline' || mode === 'feeds') {
      this._topicView = null;
    }

    if (mode !== 'videos' && mode !== 'podcasts' && mode !== 'read-later' && mode !== 'delete-read-later') {
      try {
        await saveSettings({ viewMode: mode });
      } catch (error) {
        console.error('Failed to save view mode:', error);
        this.showToast(`Could not save view preference: ${error.message}`, 'error');
      }
    }

    this.renderFeeds();
  }

  /**
   * Sync the footer view radio menu to the current view state.
   *
   * Checks the radio for the active mode (rendering happens before
   * settings load, so the menu may need a sync) and highlights it.
   *
   * @returns {void}
   */
  _syncViewToggle() {
    if (!this.viewModeInputs) {
      return;
    }
    const labels = {
      timeline: 'Timeline view',
      feeds: 'Feeds view',
      videos: 'Videos view',
      podcasts: 'Podcasts view',
      'read-later': 'Read Later view',
      'delete-read-later': 'Delete Article view',
    };
    for (const [mode, input] of Object.entries(this.viewModeInputs)) {
      input.checked = this.viewMode === mode;
      input.setAttribute('aria-label', labels[mode]);
    }
    if (this.videosButton) {
      const isVideos = this.viewMode === 'videos';
      this.videosButton.classList.toggle('rss-videos-view-button--active', isVideos);
    }
    if (this.podcastsButton) {
      const isPodcasts = this.viewMode === 'podcasts';
      this.podcastsButton.classList.toggle('rss-podcasts-view-button--active', isPodcasts);
    }
  }

  /**
   * Enter or leave the Videos view programmatically.
   *
   * Enters the Videos view from the current mode; calling again returns
   * to the prior timeline/feeds mode. Used by the command panel; the
   * footer radio menu itself switches views directly. The Videos mode
   * is transient (not persisted) so a restart lands the user on their
   * regular view.
   *
   * @returns {Promise<void>}
   */
  async _handleVideosViewButton() {
    if (this.viewMode === 'videos') {
      const mode = this._videosReturnMode || 'timeline';
      this.viewMode = mode;
      this.settings.viewMode = mode;
      this._syncViewToggle();
      try {
        await saveSettings({ viewMode: mode });
      } catch (error) {
        console.error('Failed to save view mode:', error);
      }
      this.renderFeeds();
      return;
    }

    this.viewMode = 'videos';
    this._syncViewToggle();
    this.renderFeeds();
  }

  /**
   * Enter or leave the Read Later view programmatically.
   *
   * Mirrors _handleVideosViewButton: enters the Read Later view from
   * the current mode; calling again returns to the prior timeline/feeds
   * mode. Used by the command panel; the footer radio menu itself
   * switches views directly. The Read Later mode is transient (not
   * persisted) so a restart lands the user on their regular view.
   *
   * @returns {Promise<void>}
   */
  async _handleReadLaterViewButton() {
    if (this.viewMode === 'read-later') {
      const mode = this._videosReturnMode || 'timeline';
      this.viewMode = mode;
      this.settings.viewMode = mode;
      this._syncViewToggle();
      try {
        await saveSettings({ viewMode: mode });
      } catch (error) {
        console.error('Failed to save view mode:', error);
      }
      this.renderFeeds();
      return;
    }

    this.viewMode = 'read-later';
    this._syncViewToggle();
    this.renderFeeds();
  }

  /**
   * Enter or leave the Podcasts view programmatically.
   *
   * Mirrors _handleVideosViewButton: enters the Podcasts view from the
   * current mode; calling again returns to the prior timeline/feeds
   * mode. Used by the command panel; the footer radio menu itself
   * switches views directly. The Podcasts mode is transient (not
   * persisted) so a restart lands the user on their regular view.
   *
   * @returns {Promise<void>}
   */
  async _handlePodcastsViewButton() {
    if (this.viewMode === 'podcasts') {
      const mode = this._videosReturnMode || 'timeline';
      this.viewMode = mode;
      this.settings.viewMode = mode;
      this._syncViewToggle();
      try {
        await saveSettings({ viewMode: mode });
      } catch (error) {
        console.error('Failed to save view mode:', error);
      }
      this.renderFeeds();
      return;
    }

    this.viewMode = 'podcasts';
    this._syncViewToggle();
    this.renderFeeds();
  }

  /**
   * Switch to the grouped Feeds view and scroll to one feed's block.
   *
   * Backs the clickable feed name in the Timeline view: clicking a blog
   * name leaves the flat list, opens the grouped view, makes sure the
   * target feed's rows are rendered (windowed grouped views keep
   * off-screen feeds collapsed), and scrolls the block into view with
   * the feed's summary as close to the top as the sticky header allows.
   *
   * @param {string} feedID
   * @returns {Promise<void>}
   */
  async openFeedsViewAtFeed(feedID) {
    if (!feedID) {
      return;
    }
    if (!this.feeds.some((feed) => feed.feedID === feedID)) {
      return;
    }

    if (this.viewMode !== 'feeds') {
      if (this.viewMode === 'videos' || this.viewMode === 'read-later' || this.viewMode === 'delete-read-later' || this.viewMode === 'podcasts' || this.viewMode === 'topic') {
        this._videosReturnMode = 'feeds';
      }
      this.viewMode = 'feeds';
      this.settings.viewMode = 'feeds';
      this._syncViewToggle();
      try {
        await saveSettings({ viewMode: 'feeds' });
      } catch (error) {
        console.error('Failed to save view mode:', error);
      }
      this.renderFeeds();
    }

    // Deferred feeds in the windowed grouped render have no rows yet;
    // render them and open the details so the block is visible.
    if (this._windowedEnsureFeedRendered(feedID)) {
      this._refreshFindAfterWindowChange();
    }
    const details = this._groupedDetails(feedID);
    if (details) {
      details.open = true;
    }

    // One frame later: details.open toggles fire before this task, and
    // on-demand row rendering may still be pending, so scroll only once
    // the block has its final size. One instant scroll (never smooth):
    // the selection restore issues its own scroll, and concurrent smooth
    // animations cancel each other in Chromium, leaving the page stuck
    // half way. Compensate for the sticky header so the feed's name is
    // not hidden underneath it.
    requestAnimationFrame(() => {
      const block = this.querySelector(`.rss-feed[data-feed-id="${CSS.escape(feedID)}"]`);
      if (!block) {
        return;
      }
      const header = this.querySelector('.rss-header');
      const headerHeight = header ? header.offsetHeight : 0;
      const targetTop = headerHeight + 4;

      const align = () => {
        const top = block.getBoundingClientRect().top + window.scrollY - targetTop;
        window.scrollTo({ top, behavior: 'auto' });
      };
      align();

      // Windowed rendering keeps extending feeds ABOVE the target after
      // the jump (viewport-proximity chunks), pushing the block back down
      // the page. Hold the position briefly, re-aligning whenever the
      // block drifts, until the layout settles. Any manual input cancels
      // the hold so the user always wins.
      const cancelHold = () => {
        window.removeEventListener('wheel', cancelHold);
        window.removeEventListener('touchstart', cancelHold);
        window.removeEventListener('keydown', cancelHold);
        if (frame !== null) {
          cancelAnimationFrame(frame);
          frame = null;
        }
        if (deadline !== null) {
          clearTimeout(deadline);
          deadline = null;
        }
      };
      let frame = null;
      let deadline = setTimeout(() => {
        deadline = null;
        cancelHold();
      }, 1500);
      window.addEventListener('wheel', cancelHold, { passive: true });
      window.addEventListener('touchstart', cancelHold, { passive: true });
      window.addEventListener('keydown', cancelHold);

      const hold = () => {
        frame = null;
        const drift = block.getBoundingClientRect().top - targetTop;
        if (Math.abs(drift) > 2) {
          align();
        }
        frame = requestAnimationFrame(hold);
      };
      frame = requestAnimationFrame(hold);
    });
  }

  /**
   * Open a Research Topic as its own view.
   *
   * The topic's articles are presented like a standard feed (the same
   * article rows and interactions as the Timeline view), merged across
   * the topic's member feeds and ordered newest first. Opened from the
   * Research Topics view; the footer radio menu returns to the regular
   * timeline/feeds view.
   *
   * @param {string} topicID
   * @returns {Promise<void>}
   */
  async openResearchTopicView(topicID) {
    let name = 'Research Topic';
    let summary = '';
    try {
      const topics = await listResearchTopics();
      const topic = topics.find((entry) => entry.topicID === topicID);
      name = topic?.name || name;
      summary = topic?.summary || '';
    } catch (error) {
      console.error('Failed to resolve research topic name:', error);
    }

    this._topicView = { topicID, name, summary };
    this.closeModal();
    this.viewMode = 'topic';
    this._syncViewToggle();
    this.renderTopicView();
  }

  /**
   * Render the Research Topic view: every article of the open topic,
   * newest first, reusing the standard timeline article rendering.
   *
   * Like the Videos view, the entries are cached (`_topicEntries`) so
   * the delegated click handler can act on articles that are not in
   * `this.feeds` (read or cleared ones). A generation guard keeps stale
   * async renders from overwriting a newer view.
   *
   * @returns {Promise<void>}
   */
  async renderTopicView() {
    const view = this._topicView;
    if (!view) {
      this.viewMode = this._videosReturnMode || 'timeline';
      this.renderFeeds();
      return;
    }

    const generation = (this._topicRenderGeneration += 1);

    let rows = [];
    try {
      rows = (await listResearchTopicArticles(view.topicID)) || [];
    } catch (error) {
      if (generation !== this._topicRenderGeneration) {
        return;
      }
      console.error('Failed to load research topic articles:', error);
      this.contentArea.innerHTML = '';
      const errorState = document.createElement('div');
      errorState.className = 'rss-no-articles';
      errorState.textContent = 'Could not load research topic articles';
      this.contentArea.appendChild(errorState);
      return;
    }

    if (generation !== this._topicRenderGeneration) {
      return;
    }

    this._topicEntries = rows.map((row) => ({
      feed: { feedID: row.feedID, name: row.feedName || row.feedURL || 'Unknown Feed', url: row.feedURL },
      article: row,
    }));

    const container = document.createElement('div');
    container.className = 'rss-timeline rss-topic-view';
    container.setAttribute('data-topic-id', view.topicID);

    const header = document.createElement('div');
    header.className = 'rss-topic-view-header';
    const readyCount = rows.filter((row) => row.markdownReady).length;
    const statsText = `${view.name} — ${rows.length} article${rows.length === 1 ? '' : 's'} (${readyCount} scraped)`;
    if (view.summary) {
      header.textContent = `${statsText} — ${view.summary}`;
    } else {
      header.textContent = statsText;
    }
    container.appendChild(header);

    if (rows.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'rss-no-articles';
      empty.textContent = 'No articles in this topic yet';
      container.appendChild(empty);
    }

    this.contentArea.innerHTML = '';
    this.contentArea.appendChild(container);

    if (rows.length > 0) {
      // Windowed render (same as the Timeline view): only the first slice
      // of topic articles becomes DOM rows.
      this._beginFlatWindow(container, this._topicEntries, (item) => {
        // The wrapper carries the member feed's data-feed-id so the
        // delegated click handler and article actions resolve the real
        // feed for read/star updates and the article viewer.
        const entry = document.createElement('div');
        entry.className = 'rss-timeline-item';
        entry.setAttribute('data-feed-id', item.feed.feedID);

        this.renderArticle(entry, item.article, item.feed, { showFeedName: true });
        return entry;
      });
    }

    this._restoreSelection();
    this._ensureFirstArticleSelected();

    if (this._findBar?.classList.contains('rss-find-bar--visible')) {
      this._runFind({ selectFirst: true });
    }
  }

  /**
   * Refresh the ready badge on the footer Videos button.
   *
   * The badge shows how many downloaded videos are ready (downloaded but
   * not yet watched). A count of zero hides it. Called after downloads
   * finish, videos are watched or deleted, and whenever feeds reload.
   *
   * @returns {Promise<void>}
   */
  async _refreshVideosReadyBadge() {
    if (!this.videosButton || !this._videosReadyBadgeEl) {
      return;
    }
    let count = 0;
    try {
      count = await countUnseenDownloadedVideos();
    } catch (error) {
      console.error('Failed to count ready videos:', error);
      return;
    }
    this._videosReadyCount = count;
    const badge = this._videosReadyBadgeEl;
    if (count > 0) {
      badge.textContent = count > 99 ? '99+' : String(count);
      badge.setAttribute(
        'aria-label',
        `${count} downloaded video${count === 1 ? '' : 's'} ready to watch`
      );
      badge.hidden = false;
    } else {
      badge.textContent = '';
      badge.removeAttribute('aria-label');
      badge.hidden = true;
    }
  }

  /**
   * React to a downloaded video landing in the library (feed-manager's
   * onVideoLibraryChanged fires after the record is written — every
   * download path funnels through it). Re-renders the Videos view in
   * place when it is open so the freshly finished download appears
   * immediately, no view switch needed, and refreshes the footer ready
   * badge.
   *
   * Fire-and-forget: failures are logged, never thrown, so the download
   * flow is never interrupted by view bookkeeping.
   *
   * @returns {void}
   */
  _handleVideoLibraryChanged() {
    void this._refreshVideosReadyBadge();
    if (this.viewMode === 'videos') {
      void this.renderVideosView();
    }
  }

  /**
   * Mark a downloaded video as seen (watched) and refresh the ready badge.
   *
   * Fire-and-forget: failures are logged, never thrown, so playback is
   * never interrupted by bookkeeping.
   *
   * @param {string} feedID
   * @param {string} articleID
   * @returns {void}
   */
  _markDownloadedVideoSeen(feedID, articleID) {
    if (!feedID || !articleID) {
      return;
    }
    markDownloadedVideoSeen(feedID, articleID, true)
      .then(() => this._refreshVideosReadyBadge())
      .catch((error) => console.error('Failed to mark downloaded video as seen:', error));
  }

  /**
   * Create the command panel and register the available app commands.
   *
   * @returns {void}
   */
  initializeCommandPanel() {
    const platform = detectKeyboardPlatform();
    this.commandPanel = document.createElement('command-panel');
    this.commandPanel.setAttribute('open-keys', 'ctrl+shift+p');

    const commands = [
      { name: 'Add RSS Feed', action: () => this.openAddFeedModal() },
      { name: 'Manage Feeds', action: () => this.openManageFeedsModal() },
      { name: 'Research Topics', action: () => this.openResearchTopicsModal() },
      { name: 'New Research Topic', action: () => this.openResearchTopicsModal({ focusCreate: true }) },
      { name: 'Refresh All Feeds', action: () => this.handleRefreshAll() },
      { name: 'Mark All Read', action: () => this.handleMarkAllRead() },
      { name: 'Videos', action: () => this._handleVideosViewButton() },
      { name: 'Play All Videos', action: () => this._startPlayAll() },
      { name: 'Read Later', action: () => this._handleReadLaterViewButton() },
      { name: 'Podcasts', action: () => this._handlePodcastsViewButton() },
      { name: 'Play All Podcasts', action: () => this._startPlayAllPodcasts() },
      { name: 'Download Youtube Video', action: () => this.openDownloadYouTubeModal() },
      { name: 'Settings', action: () => this.openSettingsModal() },
      { name: 'Export OPML', action: () => this.handleExportOPML() },
      { name: 'Import OPML', action: () => this.handleImportOPML() },
      { name: 'Quick Keys', action: () => this.showQuickKeysModal() },
      { name: 'Toggle Distraction Free Mode', action: () => this.toggleDistractionFreeMode() },
      { name: 'Toggle Full Screen', action: () => this.toggleFullScreen() },
      { name: 'Increase Font Size', action: () => this._handleArticleFontAction('increase') },
      { name: 'Decrease Font Size', action: () => this._handleArticleFontAction('decrease') },
      { name: 'Reset Font Size', action: () => this._handleArticleFontAction('reset') },
      { name: 'Help', action: () => window.open('/help.html', '_blank') },
    ];

    for (const command of commands) {
      // Commands with an app-wide keyboard shortcut (see
      // src/lib/command-shortcuts.js) carry key-cap labels the panel
      // renders next to the name; the rest show no hint.
      this.commandPanel.addCommand(
        command.name,
        command.icon,
        command.action,
        getCommandKeyLabels(command.name, platform)
      );
    }

    this.appendChild(this.commandPanel);
  }

  /**
   * Flip Distraction Free Mode on or off.
   *
   * @returns {void}
   */
  toggleDistractionFreeMode() {
    this.setDistractionFreeMode(!this.distractionFree);
  }

  /**
   * Toggle full screen for the app window.
   *
   * In Electron this goes through the main process and the native
   * window full screen (see the toggle-full-screen IPC handler in
   * electron/main.js): Chromium reserves Escape for leaving *document*
   * full screen and never delivers that keydown to the page, which
   * made Escape unable to close an article in full screen. Native
   * window full screen keeps Escape in the page. In plain browsers the
   * document Fullscreen API is the only mechanism (see
   * src/lib/fullscreen.js) and Escape capture bridges the gap while
   * Distraction Free Mode is on. A toast confirms the state; a refusal
   * is surfaced as an error toast instead of an unhandled rejection.
   *
   * @returns {void}
   */
  toggleFullScreen() {
    if (window.electron?.toggleWindowFullScreen) {
      window.electron.toggleWindowFullScreen()
        .then((entered) => {
          this.showToast(entered ? 'Full screen on' : 'Full screen off');
        })
        .catch((error) => {
          console.error('Failed to toggle full screen:', error);
          this.showToast('Full screen is not available here', 'error');
        });
      return;
    }
    toggleDocumentFullScreen()
      .then((entered) => {
        this.showToast(entered ? 'Full screen on' : 'Full screen off');
        // Entering full screen changes whether Escape must be captured.
        this._updateEscapeCapture();
      })
      .catch((error) => {
        console.error('Failed to toggle full screen:', error);
        this.showToast('Full screen is not available here', 'error');
      });
  }

  /**
   * Whether the document is currently full screen.
   *
   * @returns {boolean}
   */
  isFullScreen() {
    return isFullScreen();
  }

  /**
   * Turn Distraction Free Mode on or off.
   *
   * The mode hides the app chrome — header with the hamburger menu,
   * footer, and article action buttons — and, while an article viewer
   * is open, everything except the reading body (see the
   * body.distraction-free CSS rules). Keyboard controls and the command
   * panel (Ctrl+Shift+P) keep working; a toast confirms the state since
   * the chrome that would show it is hidden.
   *
   * @param {boolean} enabled
   * @returns {void}
   */
  setDistractionFreeMode(enabled) {
    this.distractionFree = Boolean(enabled);
    document.body.classList.toggle('distraction-free', this.distractionFree);
    // While full screen, turning the mode on must keep Escape working as
    // "navigate backwards" instead of the browser's "leave full screen".
    this._updateEscapeCapture();
    this.showToast(
      this.distractionFree
        ? 'Distraction Free Mode on — Ctrl+Shift+P for commands'
        : 'Distraction Free Mode off'
    );
  }

  /**
   * Handle clicks outside the menu and modals.
   *
   * @param {MouseEvent} event
   * @returns {void}
   */
  handleDocumentClick(event) {
    const existingKebabMenu = this.querySelector('.rss-kebab-menu');
    if (existingKebabMenu && !existingKebabMenu.contains(event.target)) {
      existingKebabMenu.remove();
    }

    if (this.activeModal && !this.activeModal.contains(event.target)) {
      // Only close if clicking the overlay background
      if (event.target.classList.contains('rss-modal-overlay')) {
        this.closeModal();
      }
    }
  }

  /**
   * Handle clicks inside the article list via event delegation.
   *
   * This replaces the per-article addEventListener calls in renderArticle()
   * so refreshing the list does not leave behind detached DOM trees that
   * retain article/feed objects through closures.
   *
   * @param {MouseEvent} event
   * @returns {void}
   */
  _handleContentClick(event) {
    // Links inside rendered social post content (link facets and external
    // link cards in the feed list) open in the user's default browser.
    // DOMPurify strips target="_blank", so without this the anchor would
    // navigate the app window itself.
    const contentLink = event.target.closest('.rss-article-content a[href]');
    // Ctrl/Cmd+clicking an image inside a link should open the image menu,
    // not navigate the link, so defer to the image context menu handler.
    const clickedImage = event.target.closest('img');
    if (contentLink && clickedImage && (event.ctrlKey || event.metaKey)) {
      return;
    }
    if (contentLink) {
      const href = contentLink.getAttribute('href');
      if (href && !href.startsWith('#')) {
        event.preventDefault();
        event.stopPropagation();
        // Resolve relative links against the containing article's own URL,
        // since the app origin is meaningless for feed content. Bluesky
        // facet/card URIs are always absolute, so this is just a safety net.
        const articleEl = event.target.closest('[data-article-id]');
        const feedID = event.target.closest('[data-feed-id]')?.getAttribute('data-feed-id');
        const article = articleEl && feedID
          ? this.findArticle(feedID, articleEl.getAttribute('data-article-id'))
          : null;
        let resolved;
        try {
          resolved = new URL(href, article?.url || window.location.href);
        } catch {
          resolved = null;
        }
        if (resolved && (resolved.protocol === 'http:' || resolved.protocol === 'https:')) {
          this.openExternalURL(resolved.href);
        }
      }
      return;
    }

    // Matches both the grouped view's .rss-feed blocks and the timeline
    // view's .rss-timeline-item wrappers; both carry data-feed-id.
    const feedEl = event.target.closest('[data-feed-id]');
    if (!feedEl) {
      return;
    }

    // Keep feed action buttons from toggling the surrounding <details>.
    if (event.target.closest('.rss-feed-actions')) {
      event.stopPropagation();
    }

    const feedID = feedEl.getAttribute('data-feed-id');
    const articleEl = event.target.closest('.rss-article');
    const articleID = articleEl?.getAttribute('data-article-id') || null;

    // The Videos view renders straight from the downloaded_videos queue,
    // so its entries are often NOT in this.feeds (which only carries
    // unread articles): read articles, pruned articles, and entries whose
    // feed was deleted all live only in the queue. Resolve those clicks
    // from the cached view data instead of this.feeds, otherwise "Read"
    // and "Delete Video" silently do nothing for exactly those videos.
    // The Research Topic view renders straight from the topic's article
    // query, so its entries may not be in this.feeds either (read or
    // cleared articles). Resolve those clicks from the cached view data.
    let feed;
    let article;
    if (event.target.closest('.rss-topic-view')) {
      const entry = (this._topicEntries || []).find((candidate) => {
        if (candidate.article?.articleID !== articleID) {
          return false;
        }
        return !feedID || candidate.feed?.feedID === feedID;
      });
      feed = entry?.feed || null;
      article = entry?.article;
      if (!article) {
        return;
      }
    } else if (event.target.closest('.rss-videos-view')) {
      const entry = (this._videosEntries || []).find((candidate) => {
        if (candidate.article?.articleID !== articleID) {
          return false;
        }
        // Empty data-feed-id marks a dangling entry whose feed is gone.
        return !feedID || candidate.feed?.feedID === feedID;
      });
      feed = entry?.feed || null;
      article = entry?.article;
      if (!article) {
        return;
      }
    } else if (event.target.closest('.rss-podcasts-view')) {
      // The Podcasts view renders straight from the downloaded-episode
      // query, so its entries may not be in this.feeds either (read
      // episodes, deleted feeds). Resolve those clicks from the cached
      // view data.
      const entry = (this._podcastsEntries || []).find((candidate) => {
        if (candidate.article?.articleID !== articleID) {
          return false;
        }
        // Empty data-feed-id marks a dangling entry whose feed is gone.
        return !feedID || candidate.feed?.feedID === feedID;
      });
      feed = entry?.feed || null;
      article = entry?.article;
      if (!article) {
        return;
      }
    } else if (event.target.closest('.rss-read-later-view')) {
      // The Read Later view renders straight from its archive query, so
      // its entries may not be in this.feeds either (read articles).
      // Resolve those clicks from the cached view data.
      const entry = (this._readLaterEntries || []).find((candidate) => {
        if (candidate.article?.articleID !== articleID) {
          return false;
        }
        return !feedID || candidate.feed?.feedID === feedID;
      });
      feed = entry?.feed || null;
      article = entry?.article;
      if (!article) {
        return;
      }
    } else {
      feed = this.feeds.find((f) => f.feedID === feedID);
      if (!feed) {
        return;
      }
      article = articleID ? this.findArticle(feedID, articleID) : undefined;
    }

    const actionEl = event.target.closest('[data-action]');
    const action = actionEl?.getAttribute('data-action');

    // Action buttons and clickable article elements swallow their clicks so
    // they never bubble out of the article (e.g. to the feed <details>
    // toggle or document-level handlers).
    if (actionEl) {
      event.stopPropagation();
    }

    if (action === 'feed-menu') {
      // Feed menus only exist in the grouped feeds view, where feed is
      // always resolved from this.feeds. They live outside any article.
      if (feed) {
        this.showFeedMenu(feedID, actionEl);
      }
      return;
    }

    if (action === 'open-feed') {
      // Timeline feed-name click: switch to the grouped Feeds view and
      // scroll straight to this feed's block.
      if (feed) {
        this.openFeedsViewAtFeed(feed.feedID);
      }
      return;
    }

    if (!article) {
      return;
    }

    switch (action) {
      case 'open-article':
        this.openArticleViewer(article, feed);
        break;
      case 'mark-read':
        if (article.read) {
          this.markAsUnread(feedID, articleID);
        } else {
          this._selectSurvivingArticle(feedID, articleID);
          this.markAsRead(feedID, articleID);
        }
        break;
      case 'toggle-star':
        this.toggleStar(feedID, articleID);
        break;
      case 'toggle-read-later':
        this._toggleReadLater(article, feed, actionEl);
        break;
      case 'export-markdown':
        this.exportArticleMarkdown(article, feed);
        break;
      case 'save-file':
        this.saveArticleToFile(article, feed);
        break;
      case 'download-youtube':
        this._downloadYouTubeVideo(article, feed, actionEl);
        break;
      case 'delete-youtube':
        this._deleteYouTubeVideoFromList(article, feed, actionEl);
        break;
      case 'download-podcast':
        this._downloadPodcastEpisode(article, feed, actionEl);
        break;
      case 'delete-podcast':
        this._deletePodcastFromList(article, feed, actionEl);
        break;
      case 'delete-article':
        this._confirmDeleteArticle(article, feed);
        break;
      default:
        // Clicks on non-action parts of the article do nothing.
        break;
    }
  }

  /**
   * Register delegated listeners for the image context menu.
   *
   * Right-clicking (or ctrl-clicking, for trackpad users) any image inside
   * feed content — article bodies, markdown exports, social posts — opens
   * a small menu offering "Copy Image" and "Save Image…". Electron does
   * not ship a default context menu, so this fills that gap.
   *
   * @returns {void}
   */
  _setupImageContextMenu() {
    this._imageContextMenuHandler = (e) => {
      const image = e.target.closest('img');
      if (!image) {
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      this._showImageMenu(image, e.clientX, e.clientY);
    };
    this.addEventListener('contextmenu', this._imageContextMenuHandler);

    // Ctrl+click fires a native contextmenu on macOS but not everywhere;
    // handle it explicitly so ctrl-click works as promised.
    this._imageCtrlClickHandler = (e) => {
      // Ctrl+click (macOS) and Cmd+click both act as a secondary click for
      // trackpad users; don't require a specific button value, since some
      // platforms report the click with button !== 0.
      if (!e.ctrlKey && !e.metaKey) {
        return;
      }
      const image = e.target.closest('img');
      if (!image) {
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      this._showImageMenu(image, e.clientX, e.clientY);
    };
    this.addEventListener('click', this._imageCtrlClickHandler);
  }

  /**
   * Show the image action menu anchored at the pointer position.
   *
   * Replaces any previously open menu. The menu reuses .rss-kebab-menu
   * styling and is closed by the existing document click handler.
   *
   * @param {HTMLImageElement} image - The clicked image element
   * @param {number} clientX - Pointer X position in viewport coordinates
   * @param {number} clientY - Pointer Y position in viewport coordinates
   * @returns {void}
   */
  _showImageMenu(image, clientX, clientY) {
    const existingMenu = this.querySelector('.rss-image-context-menu');
    if (existingMenu) {
      existingMenu.remove();
    }

    const menu = document.createElement('div');
    menu.className = 'rss-kebab-menu rss-image-context-menu';

    const componentRect = this.getBoundingClientRect();
    menu.style.left = `${clientX - componentRect.left}px`;
    menu.style.top = `${clientY - componentRect.top}px`;

    const items = [
      {
        label: 'Copy Image',
        disabled: typeof ClipboardItem === 'undefined' || !navigator.clipboard?.write,
        action: () => this.copyImageToClipboard(image),
      },
      {
        label: 'Save Image…',
        disabled: !isFileSystemAccessSupported(),
        action: () => this.saveImageToFile(image),
      },
    ];

    for (const item of items) {
      const menuItem = document.createElement('div');
      menuItem.className = 'rss-menu-item';
      menuItem.textContent = item.label;
      if (item.disabled) {
        menuItem.classList.add('rss-menu-item-disabled');
        menuItem.setAttribute('aria-disabled', 'true');
      } else {
        menuItem.addEventListener('click', () => {
          menu.remove();
          item.action();
        });
      }
      menu.appendChild(menuItem);
    }

    this.appendChild(menu);
  }

  /**
   * Fetch an image's bytes through the network helper.
   *
   * In Electron the main-process bridge avoids CORS problems with remote
   * feed images; elsewhere it falls back to renderer fetch().
   *
   * @param {HTMLImageElement} image - The image element to fetch
   * @returns {Promise<{buffer: Uint8Array, mimeType: string}>}
   * @throws {Error} When the fetch fails or the response is not OK
   */
  async _fetchImageBytes(image) {
    const url = getUsableImageURL(image);
    if (!url) {
      throw new Error('Image has no URL.');
    }

    const response = await fetchBytes(url);
    if (!response.ok || !response.buffer) {
      throw new Error(`Failed to download image (HTTP ${response.status}).`);
    }

    return {
      buffer: response.buffer,
      mimeType: response.contentType || '',
    };
  }

  /**
   * Copy an image to the system clipboard.
   *
   * @param {HTMLImageElement} image - The image element to copy
   * @returns {Promise<void>}
   */
  async copyImageToClipboard(image) {
    try {
      const { buffer, mimeType } = await this._fetchImageBytes(image);
      const type = mimeType.startsWith('image/') ? mimeType : 'image/png';
      const blob = new Blob([buffer], { type });
      await navigator.clipboard.write([new ClipboardItem({ [type]: blob })]);
      this.showToast('Image copied to clipboard');
    } catch (error) {
      console.error('Failed to copy image:', error);
      this.showToast(`Could not copy image: ${error.message}`, 'error');
    }
  }

  /**
   * Save an image to disk via the native save dialog.
   *
   * @param {HTMLImageElement} image - The image element to save
   * @returns {Promise<void>}
   */
  async saveImageToFile(image) {
    try {
      const { buffer, mimeType } = await this._fetchImageBytes(image);
      const filename = deriveImageFilename(getUsableImageURL(image), mimeType);
      const name = await saveBytesToDisk(filename, buffer, buildImageAcceptTypes(mimeType));
      this.showToast(`Saved ${name}`);
    } catch (error) {
      if (isUserCancellation(error)) return;
      console.error('Failed to save image:', error);
      this.showToast(`Could not save image: ${error.message}`, 'error');
    }
  }

  /**
   * Handle clicks on links inside an article viewer body.
   *
   * Every http(s) link is opened in the user's default browser so the
   * application window is never navigated away from the feed. Relative
   * links are resolved against the article's own URL, since the app origin
   * is meaningless for feed content.
   *
   * @param {MouseEvent} event
   * @param {string} [baseUrl] - Article URL used to resolve relative links
   * @returns {void}
   */
  _handleArticleBodyClick(event, baseUrl) {
    const link = event.target.closest('a[href]');
    if (!link) {
      return;
    }

    const href = link.getAttribute('href');
    // Pure fragment links keep their in-page jump; empty hrefs do nothing.
    if (!href || href.startsWith('#')) {
      return;
    }

    // Resolve every link against the article's own URL. The app origin is
    // meaningless for feed content, so relative links would otherwise try
    // to navigate the whole app window to app://<site-path>.
    let resolved;
    try {
      resolved = new URL(href, baseUrl || window.location.href);
    } catch {
      return;
    }

    // Non-http(s) schemes (mailto:, tel:) fall through to default handling,
    // which Electron routes to the OS handler via will-navigate.
    if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') {
      return;
    }

    event.preventDefault();
    event.stopPropagation();
    this.openExternalURL(resolved.href);
  }

  /**
   * Load feeds from the database and re-render.
   *
   * @async
   * @returns {Promise<void>}
   */
  async refreshFeeds() {
    try {
      // In the Videos view the list comes straight from downloaded_videos;
      // refresh it in place instead of switching back to the main list.
      if (this.viewMode === 'videos') {
        await this.renderVideosView();
        await this._refreshVideosReadyBadge();
        return;
      }

      // The Podcasts view likewise re-queries downloaded podcast episodes
      // in place (see renderPodcastsView).
      if (this.viewMode === 'podcasts') {
        await this.renderPodcastsView();
        return;
      }

      // The Read Later view (and its Delete Article variant) likewise
      // re-queries the archive in place (see renderReadLaterView).
      if (this.viewMode === 'read-later' || this.viewMode === 'delete-read-later') {
        await this.renderReadLaterView();
        await this._refreshReadLaterBadge();
        return;
      }

      // Only unread articles are needed for the main list, so avoid loading
      // potentially large read-article bodies into the renderer.
      this.feeds = sortFeedsByUnreadCount(await loadFeedsForDisplay());
      this.renderFeeds();
      await this._refreshVideosReadyBadge();
      this._refreshReadLaterBadge();
    } catch (error) {
      console.error('Failed to load feeds:', error);
      this.showToast(`Failed to load feeds: ${error.message}`, 'error');
    }
  }

  /**
   * Update the header badge that shows the total number of unread articles.
   *
   * @returns {void}
   */
  _updateUnreadCount() {
    if (!this.unreadCountBadge) {
      return;
    }

    const feeds = this.feeds || [];
    const count = feeds.reduce((total, feed) => {
      return total + (feed.articles || []).filter((article) => !article.read).length;
    }, 0);

    this.unreadCountBadge.textContent = String(count);
    this.unreadCountBadge.setAttribute('aria-label', `${count} unread articles`);
  }

  /**
   * Render the feed list into the content area.
   *
   * `this.feeds` is expected to already be in the desired order.
   *
   * @returns {void}
   */
  renderFeeds() {
    this._updateUnreadCount();

    // Leaving the Videos/Podcasts views invalidates their cached entries.
    if (this.viewMode !== 'videos') {
      this._videosEntries = null;
    }
    if (this.viewMode !== 'podcasts') {
      this._podcastsEntries = null;
    }
    if (this.viewMode !== 'read-later') {
      this._readLaterEntries = null;
    }

    // Windowed-render sessions are rebuilt per view render; drop the
    // stale ones so scroll/toggle handlers never touch removed DOM. The
    // grouped session's rendered-feed set is kept aside first so the next
    // grouped render can prioritize feeds the user is already reading.
    this._flatWindow = null;
    const previousGroupedRender = this._groupedRender;
    this._groupedRender = null;

    // Cancel any pending animation-frame render so direct renders always
    // win and never get overwritten by a stale scheduled render.
    this._cancelScheduledRender();

    // The timeline view flattens all articles into one chronological list.
    if (this.viewMode === 'timeline') {
      this.renderTimeline();
      return;
    }

    // The Videos view lists every article with a downloaded video.
    if (this.viewMode === 'videos') {
      this.renderVideosView();
      return;
    }

    // The Podcasts view lists every podcast episode with downloaded audio.
    if (this.viewMode === 'podcasts') {
      this.renderPodcastsView();
      return;
    }

    // The Read Later view lists every article flagged for the archive.
    if (this.viewMode === 'read-later' || this.viewMode === 'delete-read-later') {
      this.renderReadLaterView();
      return;
    }

    // The Research Topic view lists a topic's articles as a standard feed.
    if (this.viewMode === 'topic') {
      this.renderTopicView();
      return;
    }

    // Remember which feeds the user has collapsed so incremental refreshes
    // do not force every feed back open.
    this._suppressToggleRender = true;
    try {
      this._renderGroupedFeeds(previousGroupedRender);
    } finally {
      // Assignments to details.open inside the render queue toggle events
      // that fire before this timeout task; they must not trigger the
      // on-demand renderer (see _handleDetailsToggle) — the render plan
      // alone decides which rows exist up front.
      setTimeout(() => {
        this._suppressToggleRender = false;
      }, 0);
    }
  }

  /**
   * Render the grouped feeds view: capture open state, plan the windowed
   * render, and build one block per feed.
   *
   * @param {object|null} previousGroupedRender - The previous render's grouped session, if any.
   * @returns {void}
   */
  _renderGroupedFeeds(previousGroupedRender) {
    const openState = new Map();
    for (const details of this.contentArea.querySelectorAll('.rss-feed-details')) {
      const feedDiv = details.closest('.rss-feed');
      if (feedDiv) {
        openState.set(feedDiv.getAttribute('data-feed-id'), details.open);
      }
    }

    this.contentArea.innerHTML = '';

    if (this.feeds.length === 0) {
      this.contentArea.appendChild(this._createEmptyStateElement());
      return;
    }

    // Plan the grouped view's windowed render: which feeds render article
    // rows up front and which stay deferred until opened or scrolled in.
    const config = this._windowedConfig();
    const cappedCounts = new Map(
      this.feeds.map((feed) => [
        feed.feedID,
        Math.min(
          feed.articles.filter((article) => !article.read).length,
          this.settings.maxArticlesPerFeed
        ),
      ])
    );
    this._groupedRender = buildGroupedRenderPlan({
      feeds: this.feeds.map((feed) => ({
        feedID: feed.feedID,
        articleCount: cappedCounts.get(feed.feedID),
      })),
      budget: config.groupedArticleBudget,
      perFeedChunk: config.groupedPerFeedChunk,
      openState,
      previouslyRendered: previousGroupedRender?.renderedFeedIDs ?? new Set(),
    });
    this._groupedRender.feedSessions = new Map();
    for (const feed of this.feeds) {
      this._groupedRender.feedSessions.set(feed.feedID, {
        feedID: feed.feedID,
        availableCount: cappedCounts.get(feed.feedID),
        renderedCount: this._groupedRender.renderCounts.get(feed.feedID) ?? 0,
      });
    }

    for (const feed of this.feeds) {
      this.renderFeed(this.contentArea, feed, openState);
    }

    this._restoreSelection();
    this._ensureFirstArticleSelected();

    if (this._findBar?.classList.contains('rss-find-bar--visible')) {
      this._runFind({ selectFirst: true });
    }
  }

  /**
   * Build the shared "no feeds yet" placeholder.
   *
   * @returns {HTMLElement}
   */
  _createEmptyStateElement() {
    const empty = document.createElement('div');
    empty.className = 'rss-empty-state';

    const message = document.createElement('p');
    message.textContent = 'No RSS feeds added yet.';
    empty.appendChild(message);

    const hint = document.createElement('p');
    hint.textContent = 'Open the menu and select "Add RSS Feed" to get started.';
    empty.appendChild(hint);

    return empty;
  }



  /**
   * Build a centered loading spinner for empty states during refresh.
   *
   * @returns {HTMLElement}
   */
  _createSpinnerElement() {
    const spinner = document.createElement('div');
    spinner.className = 'rss-spinner';
    spinner.setAttribute('role', 'status');
    spinner.setAttribute('aria-label', 'Loading feeds');
    return spinner;
  }

  /**
   * Render the Timeline view: every feed's unread articles in one flat,
   * chronologically ordered list regardless of which feed they came from.
   *
   * @returns {void}
   */
  renderTimeline() {
    this.contentArea.innerHTML = '';

    const hasFeeds = this.feeds.length > 0;
    const items = hasFeeds
      ? buildTimelineItems(this.feeds, this.settings.maxArticlesPerFeed)
      : [];

    // While a refresh is running and nothing is visible yet, show a spinner
    // instead of a static "empty" message so the user knows work is in progress.
    if (items.length === 0 && this.isRefreshing) {
      this.contentArea.appendChild(this._createSpinnerElement());
      return;
    }

    if (!hasFeeds) {
      this.contentArea.appendChild(this._createEmptyStateElement());
      return;
    }

    const container = document.createElement('div');
    container.className = 'rss-timeline';

    if (items.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'rss-no-articles';
      empty.textContent = 'No unread articles';
      container.appendChild(empty);
    }

    this.contentArea.appendChild(container);

    if (items.length > 0) {
      // Windowed render: only the first slice of items becomes DOM rows;
      // scrolling extends (and trims) the window.
      this._beginFlatWindow(container, items, (item) => {
        // The wrapper carries data-feed-id so selection, click delegation,
        // and article actions keep working exactly as in the feeds view.
        const entry = document.createElement('div');
        entry.className = 'rss-timeline-item';
        entry.setAttribute('data-feed-id', item.feed.feedID);

        this.renderArticle(entry, item.article, item.feed, {
          showFeedName: true,
          clickableFeedName: true,
        });
        return entry;
      });
    }

    this._restoreSelection();
    this._ensureFirstArticleSelected();

    if (this._findBar?.classList.contains('rss-find-bar--visible')) {
      this._runFind({ selectFirst: true });
    }
  }

  /**
   * Render the Videos view: every article with a downloaded video, newest
   * download first, regardless of read state (watch-later semantics).
   *
   * Data comes straight from the downloaded_videos queue joined with the
   * feeds and articles tables, so the list is independent of the unread
   * filtering that drives the timeline and feeds views.
   *
   * Rendering is incremental so the view never flickers: the database is
   * queried before the DOM is touched, and existing entry nodes whose key
   * and display signature are unchanged are kept in place. A refresh only
   * adds/removes what actually changed, and deleting a video removes
   * exactly its own row instead of rebuilding the whole list.
   *
   * @returns {Promise<void>}
   */
  async renderVideosView() {
    // Monotonic generation guard: concurrent calls (bursty incremental
    // refresh renders are fire-and-forget) must not interleave DOM writes
    // or let stale data overwrite a newer render. Only the latest call
    // survives its database await and draws.
    const generation = (this._videosRenderGeneration += 1);

    let items = [];
    try {
      items = (await loadDownloadedArticles()) || [];
    } catch (error) {
      if (generation !== this._videosRenderGeneration) {
        return;
      }
      console.error('Failed to load downloaded videos:', error);
      this._videosEntries = [];
      this.contentArea.innerHTML = '';
      const errorState = document.createElement('div');
      errorState.className = 'rss-no-articles';
      errorState.textContent = 'Could not load downloaded videos';
      this.contentArea.appendChild(errorState);
      return;
    }

    // A newer render was started while this one waited on the database;
    // abandon this one so the fresh data always wins.
    if (generation !== this._videosRenderGeneration) {
      return;
    }

    // Cache the resolved {feed, article} pairs so the delegated click
    // handler can act on entries that are not in this.feeds (read or
    // pruned articles, deleted feeds).
    this._videosEntries = items;

    // Reuse the container rendered by the previous videos pass so the
    // entries below can keep their DOM nodes. Any other content in the
    // content area means the view is being (re)entered, which starts
    // from a clean slate.
    let container = this.contentArea.querySelector(':scope > .rss-videos-view');
    if (!container || this.contentArea.children.length > 1) {
      this.contentArea.innerHTML = '';
      container = document.createElement('div');
      container.className = 'rss-videos-view';
      this.contentArea.appendChild(container);
    }

    if (items.length === 0) {
      container.innerHTML = '';
      const empty = document.createElement('div');
      empty.className = 'rss-no-articles';
      empty.textContent = 'No downloaded videos';
      container.appendChild(empty);
      return;
    }

    // Keyed reconciliation. Entries are identified by feed+article and a
    // signature of the fields the row displays; unchanged nodes survive
    // untouched (no image reloads, no hover/scroll loss), changed entries
    // are rebuilt, and entries that vanished are dropped.
    const reusable = new Map();
    let header = null;
    for (const node of Array.from(container.children)) {
      if (node.classList.contains('rss-videos-view-item')) {
        reusable.set(node.getAttribute('data-entry-key'), node);
      } else if (node.classList.contains('rss-videos-view-header')) {
        // The header (count + Play All button) survives entry-only
        // updates; only its count label is refreshed below.
        header = node;
      } else {
        // Stale status message from an earlier empty/error state.
        node.remove();
      }
    }
    if (!header) {
      header = this._createVideosViewHeader(items.length);
    } else {
      const countLabel = header.querySelector('.rss-videos-view-count');
      if (countLabel) {
        countLabel.textContent = this._videosViewCountLabel(items.length);
      }
    }

    const fragment = document.createDocumentFragment();
    for (const { feed, article } of items) {
      const key = `${feed ? feed.feedID : ''}\u0000${article.articleID}`;
      const signature = JSON.stringify([
        article.read,
        article.starred,
        article.downloadPath || null,
        article.title,
        article.summary,
        feed ? feed.name : null,
      ]);

      let entry = reusable.get(key);
      if (entry && entry.getAttribute('data-entry-signature') !== signature) {
        // The entry is still listed but what it shows changed.
        entry.remove();
        entry = null;
      }

      if (!entry) {
        entry = document.createElement('div');
        entry.className = 'rss-videos-view-item';
        // The wrapper carries data-feed-id so selection, click delegation,
        // and article actions keep working exactly as in the feeds view.
        // A null feed means the article row is gone (dangling video entry).
        entry.setAttribute('data-feed-id', feed ? feed.feedID : '');
        entry.setAttribute('data-entry-key', key);
        entry.setAttribute('data-entry-signature', signature);
        this.renderArticle(entry, article, feed, {
          showFeedName: true,
          showDownloadedBadge: true,
        });
      }

      // appendChild moves reused nodes too, so the newest-first order is
      // restored without recreating anything.
      fragment.appendChild(entry);
    }

    // Swap the reconciled children in one pass; nodes that disappeared
    // (e.g. a deleted video) are dropped here. The header (count +
    // Play All button) always leads the list.
    container.innerHTML = '';
    container.appendChild(header);
    container.appendChild(fragment);
  }

  /**
   * Build the header row shown above the Videos view entries: the total
   * video count and the "Play All" button, which plays every downloaded
   * video one after the other (see _startPlayAll).
   *
   * @param {number} count - Number of downloaded videos in the view
   * @returns {HTMLElement} The .rss-videos-view-header element
   */
  _createVideosViewHeader(count) {
    const header = document.createElement('div');
    header.className = 'rss-videos-view-header';

    const countLabel = document.createElement('span');
    countLabel.className = 'rss-videos-view-count';
    countLabel.textContent = this._videosViewCountLabel(count);
    header.appendChild(countLabel);

    const playAllButton = document.createElement('button');
    playAllButton.className = 'rss-action-button rss-videos-play-all-button';
    playAllButton.textContent = '▶ Play All';
    playAllButton.title = 'Play every downloaded video one after the other';
    playAllButton.addEventListener('click', () => this._startPlayAll());
    header.appendChild(playAllButton);

    return header;
  }

  /**
   * Human-readable count label for the Videos view header.
   *
   * @param {number} count - Number of downloaded videos
   * @returns {string} Label like "3 videos"
   */
  _videosViewCountLabel(count) {
    return count === 1 ? '1 video' : `${count} videos`;
  }

  /**
   * Refresh the unread badge on the footer Read Later button.
   *
   * The archive includes read articles, so the badge highlights only
   * the ones still waiting to be read. A count of zero hides it.
   *
   * @returns {Promise<void>}
   */
  async _refreshReadLaterBadge() {
    if (!this._readLaterBadgeEl) {
      return;
    }
    let count = 0;
    try {
      count = await countUnreadReadLaterArticles();
    } catch (error) {
      console.error('Failed to count read-later articles:', error);
      return;
    }
    this._readLaterUnreadCount = count;
    const badge = this._readLaterBadgeEl;
    if (count > 0) {
      badge.textContent = count > 99 ? '99+' : String(count);
      badge.setAttribute(
        'aria-label',
        `${count} read-later article${count === 1 ? '' : 's'} left to read`
      );
      badge.hidden = false;
    } else {
      badge.textContent = '';
      badge.removeAttribute('aria-label');
      badge.hidden = true;
    }
  }

  /**
   * Render the Read Later view: every article the user flagged for the
   * archive, newest first, regardless of read state (get-back-to-it
   * semantics).
   *
   * Data comes straight from the read-later query joined with the feeds
   * table, so the list is independent of the unread filtering that
   * drives the timeline and feeds views. Opening an entry reads it like
   * anywhere else; the Remove from Read Later action pulls it from the
   * archive without touching its read state.
   *
   * @returns {Promise<void>}
   */
  async renderReadLaterView() {
    // Monotonic generation guard: concurrent calls must not interleave
    // DOM writes or let stale data overwrite a newer render.
    const generation = (this._readLaterRenderGeneration += 1);

    let items = [];
    try {
      items = (await loadReadLaterArticles()) || [];
    } catch (error) {
      if (generation !== this._readLaterRenderGeneration) {
        return;
      }
      console.error('Failed to load read-later articles:', error);
      this._readLaterEntries = [];
      this.contentArea.innerHTML = '';
      const errorState = document.createElement('div');
      errorState.className = 'rss-no-articles';
      errorState.textContent = 'Could not load the Read Later archive';
      this.contentArea.appendChild(errorState);
      return;
    }

    if (generation !== this._readLaterRenderGeneration) {
      return;
    }

    // Cache the resolved {feed, article} pairs so the delegated click
    // handler can act on entries that are not in this.feeds (read
    // articles live only in the archive).
    this._readLaterEntries = items;

    this.contentArea.innerHTML = '';
    const container = document.createElement('div');
    container.className = 'rss-read-later-view';
    this.contentArea.appendChild(container);

    // The header always renders — including over the empty state — so
    // the "Delete Article" entry point exists whether or not the
    // archive currently holds anything.
    const header = document.createElement('div');
    header.className = 'rss-read-later-view-header';
    const countLabel = document.createElement('span');
    countLabel.className = 'rss-read-later-view-count';
    countLabel.textContent = this._readLaterViewCountLabel(items.length);
    header.appendChild(countLabel);

    // The "Delete Article" view: the same archive rendered with a
    // destructive action on every row, for pruning the archive. The
    // regular view offers the switch; the delete view offers "Done" to
    // go back.
    if (this.viewMode === 'delete-read-later') {
      const deleteViewButton = document.createElement('button');
      deleteViewButton.className = 'rss-action-button rss-read-later-delete-view-button';
      deleteViewButton.textContent = 'Done';
      deleteViewButton.title = 'Back to the Read Later view';
      deleteViewButton.addEventListener('click', () => this._handleViewModeSelect('read-later'));
      header.appendChild(deleteViewButton);
    } else {
      const deleteModeButton = document.createElement('button');
      deleteModeButton.className = 'rss-action-button rss-read-later-delete-mode-button';
      deleteModeButton.textContent = 'Delete Article';
      deleteModeButton.title = 'Remove archived articles for good';
      deleteModeButton.addEventListener('click', () => this._handleViewModeSelect('delete-read-later'));
      header.appendChild(deleteModeButton);
    }
    container.appendChild(header);

    if (items.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'rss-no-articles';
      empty.textContent = 'Nothing saved for later';
      container.appendChild(empty);
      return;
    }

    for (const { feed, article } of items) {
      const entry = document.createElement('div');
      entry.className = 'rss-read-later-view-item';
      // The wrapper carries data-feed-id so selection, click delegation,
      // and article actions keep working exactly as in the feeds view.
      entry.setAttribute('data-feed-id', feed ? feed.feedID : '');
      this.renderArticle(entry, article, feed, {
        showFeedName: true,
        showDeleteArticle: this.viewMode === 'delete-read-later',
      });
      container.appendChild(entry);
    }
  }

  /**
   * Human-readable count label for the Read Later view header.
   *
   * @param {number} count - Number of archived articles
   * @returns {string} Label like "3 articles"
   */
  _readLaterViewCountLabel(count) {
    return count === 1 ? '1 article' : `${count} articles`;
  }


  /**
   * Render the Podcasts view: every podcast episode with downloaded
   * audio, newest first, regardless of read state (listening-library
   * semantics).
   *
   * Data comes straight from the downloaded-episode query joined with
   * the feeds table, so the list is independent of the unread filtering
   * that drives the timeline and feeds views. Opening an entry plays it
   * in the podcast viewer (inline from the downloaded copy in Electron).
   *
   * @returns {Promise<void>}
   */
  async renderPodcastsView() {
    // Monotonic generation guard: concurrent calls (bursty incremental
    // refresh renders are fire-and-forget) must not interleave DOM writes
    // or let stale data overwrite a newer render. Only the latest call
    // survives its database await and draws.
    const generation = (this._podcastsRenderGeneration += 1);

    let items = [];
    try {
      items = (await loadDownloadedPodcastArticles()) || [];
    } catch (error) {
      if (generation !== this._podcastsRenderGeneration) {
        return;
      }
      console.error('Failed to load downloaded podcasts:', error);
      this._podcastsEntries = [];
      this.contentArea.innerHTML = '';
      const errorState = document.createElement('div');
      errorState.className = 'rss-no-articles';
      errorState.textContent = 'Could not load downloaded podcasts';
      this.contentArea.appendChild(errorState);
      return;
    }

    // A newer render was started while this one waited on the database;
    // abandon this one so the fresh data always wins.
    if (generation !== this._podcastsRenderGeneration) {
      return;
    }

    // Cache the resolved {feed, article} pairs so the delegated click
    // handler can act on entries that are not in this.feeds (read
    // episodes, deleted feeds).
    this._podcastsEntries = items;

    this.contentArea.innerHTML = '';
    const container = document.createElement('div');
    container.className = 'rss-podcasts-view';
    this.contentArea.appendChild(container);

    if (items.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'rss-no-articles';
      empty.textContent = 'No downloaded podcasts';
      container.appendChild(empty);
      return;
    }

    container.appendChild(this._createPodcastsViewHeader(items.length));

    for (const { feed, article } of items) {
      const entry = document.createElement('div');
      entry.className = 'rss-podcasts-view-item';
      // The wrapper carries data-feed-id so selection, click delegation,
      // and article actions keep working exactly as in the feeds view.
      // An empty id marks a dangling entry whose feed row is gone.
      entry.setAttribute('data-feed-id', feed ? feed.feedID : '');
      this.renderArticle(entry, article, feed, {
        showFeedName: true,
      });
      container.appendChild(entry);
    }
  }

  /**
   * Build the header row shown above the Podcasts view entries: the
   * total episode count and the "Play All" button, which plays every
   * downloaded episode one after the other (see _startPlayAllPodcasts).
   *
   * @param {number} count - Number of downloaded episodes in the view
   * @returns {HTMLElement} The .rss-podcasts-view-header element
   */
  _createPodcastsViewHeader(count) {
    const header = document.createElement('div');
    header.className = 'rss-podcasts-view-header';

    const countLabel = document.createElement('span');
    countLabel.className = 'rss-podcasts-view-count';
    countLabel.textContent = this._podcastsViewCountLabel(count);
    header.appendChild(countLabel);

    const playAllButton = document.createElement('button');
    playAllButton.className = 'rss-action-button rss-podcasts-play-all-button';
    playAllButton.textContent = '▶ Play All';
    playAllButton.title = 'Play every downloaded podcast episode one after the other';
    playAllButton.addEventListener('click', () => this._startPlayAllPodcasts());
    header.appendChild(playAllButton);

    return header;
  }

  /**
   * Human-readable count label for the Podcasts view header.
   *
   * @param {number} count - Number of downloaded podcast episodes
   * @returns {string} Label like "3 episodes"
   */
  _podcastsViewCountLabel(count) {
    return count === 1 ? '1 episode' : `${count} episodes`;
  }

  /**
   * Play every downloaded video one after the other ("Play All").
   *
   * The queue is the Videos view's list — newest download first, the
   * order the user sees. Videos open in the normal article viewer (the
   * embedded downloaded copy in Electron), and when a video ends the
   * next one opens automatically (see _armPlayAllChain). Closing the
   * viewer stops the chain; finishing the queue closes the viewer.
   *
   * Outside the Videos view (e.g. from the command panel) the list is
   * loaded fresh from the database. Entries that cannot play inline —
   * no downloaded file, or no Electron media:// protocol — are skipped.
   *
   * @returns {Promise<void>}
   */
  async _startPlayAll() {
    return this._startPlayAllKind('videos');
  }

  /**
   * Play every downloaded podcast episode one after the other.
   *
   * Same chain as the videos' "Play All" but over the Podcasts view's
   * list: episodes open in the podcast viewer (inline from the
   * downloaded copy in Electron), and the chain advances when each
   * episode's audio ends. The Podcasts view is required for inline
   * playback (the browser fallback cannot address the downloaded file),
   * so unplayable entries are skipped exactly like videos.
   *
   * @returns {Promise<void>}
   */
  async _startPlayAllPodcasts() {
    return this._startPlayAllKind('podcasts');
  }

  /**
   * Shared Play All chain for both media kinds.
   *
   * @param {'videos'|'podcasts'} kind - Which library to play through
   * @returns {Promise<void>}
   */
  async _startPlayAllKind(kind) {
    let entries;
    if (kind === 'podcasts') {
      entries = this._podcastsEntries;
      if (!entries || entries.length === 0) {
        try {
          entries = (await loadDownloadedPodcastArticles()) || [];
        } catch (error) {
          console.error('Failed to load downloaded podcasts:', error);
          this.showToast('Could not load downloaded podcasts', 'error');
          return;
        }
      }
    } else {
      entries = this._videosEntries;
      if (!entries || entries.length === 0) {
        try {
          entries = (await loadDownloadedArticles()) || [];
        } catch (error) {
          console.error('Failed to load downloaded videos:', error);
          this.showToast('Could not load downloaded videos', 'error');
          return;
        }
      }
    }

    const playable = entries.filter((entry) => {
      if (!entry.article?.downloadPath || !isElectronAvailable()) {
        return false;
      }
      // Podcasts additionally need their audio enclosure; videos are
      // already restricted to the downloaded_videos queue.
      return kind !== 'podcasts' || isPodcastEpisode(entry.article);
    });
    if (playable.length === 0) {
      this.showToast(
        kind === 'podcasts'
          ? 'No playable downloaded podcasts'
          : 'No playable downloaded videos',
        'error'
      );
      return;
    }

    // Start from a clean slate; this also stops any running chain.
    this.closeModal();
    this._playAllKind = kind;
    this._playAllQueue = playable.slice(1);
    this._playAllActive = true;
    await this._openPlayAllEntry(playable[0]);
  }

  /**
   * Open one Play All entry and arm the ended-advances chain on its
   * embedded player. Entries that fail to produce an embedded player
   * are skipped and the next queued entry is tried instead.
   *
   * @param {object} entry - A {feed, article} pair from the queue
   * @returns {Promise<void>}
   */
  async _openPlayAllEntry(entry) {
    let opened = false;
    try {
      if (this._playAllKind === 'podcasts') {
        await this.openPodcastViewer(entry.article, entry.feed);
        opened = Boolean(this.activeModal?.querySelector('.rss-podcast-audio'));
      } else {
        await this.openArticleViewer(entry.article, entry.feed);
        opened = Boolean(this.activeModal?.querySelector('.rss-youtube-external-video'));
      }
    } catch (error) {
      console.error('Play All: failed to open entry:', error);
    }

    if (!opened) {
      // Unplayable entry: drop it and move on to the next one, or give
      // up when the queue is exhausted.
      this.closeModal();
      const [next, ...rest] = this._playAllQueue;
      if (!next) {
        this._stopPlayAll();
        return;
      }
      this._playAllQueue = rest;
      await this._openPlayAllEntry(next);
      return;
    }

    this._armPlayAllChain();
  }

  /**
   * Arm the Play All chain on the currently open embedded video: when
   * the video ends, the next queued video opens automatically.
   *
   * @returns {void}
   */
  _armPlayAllChain() {
    const selector = this._playAllKind === 'podcasts'
      ? '.rss-podcast-audio'
      : '.rss-youtube-external-video';
    const media = this.activeModal?.querySelector(selector);
    if (!media || !this._playAllActive) {
      return;
    }

    media.addEventListener('ended', () => {
      // The chain may have been stopped (viewer closed) between arming
      // and the event firing; only advance while it is still active.
      if (this._playAllActive) {
        this._advancePlayAll();
      }
    });

    // The viewer only arms the chain — actually start playback here.
    // Autoplay is intentionally attempted: a Play All click is a user
    // gesture, but the chain must also keep going across viewer
    // re-opens, where Chromium still allows .play() for media the user
    // has interacted with (and a refusal simply leaves the episode
    // paused at the head of the chain).
    const playAttempt = media.play?.();
    if (playAttempt && typeof playAttempt.catch === 'function') {
      playAttempt.catch(() => {});
    }
  }

  /**
   * Advance the Play All chain to the next downloaded video.
   *
   * Reads and reserves the next entry before closing the current
   * viewer, because closing a video viewer stops the chain state; the
   * remaining queue is restored right after for the next video. An
   * exhausted queue closes the viewer and returns to the list.
   *
   * @returns {Promise<void>}
   */
  async _advancePlayAll() {
    const [next, ...rest] = this._playAllQueue;
    if (!next) {
      // Queue finished: return to the list.
      this._stopPlayAll();
      this.closeModal();
      return;
    }
    this.closeModal();
    this._playAllQueue = rest;
    this._playAllActive = true;
    await this._openPlayAllEntry(next);
  }

  /**
   * Stop an active Play All chain and drop its remaining queue.
   *
   * @returns {void}
   */
  _stopPlayAll() {
    this._playAllActive = false;
    this._playAllQueue = [];
  }

  /**
   * Cancel a pending scheduled render, if any. Also drops a pending
   * refresh-merge render so a direct render always wins and no stale
   * coalesced render fires afterwards.
   *
   * @returns {void}
   */
  _cancelScheduledRender() {
    if (this._renderFrame) {
      cancelAnimationFrame(this._renderFrame);
      this._renderFrame = null;
    }
    if (this._refreshMergeRender) {
      this._refreshMergeRender.cancel();
    }
  }

  /**
   * Schedule a render of the feed list on the next animation frame.
   *
   * Multiple calls in the same frame are coalesced into a single render,
   * which prevents incremental refresh updates from thrashing the DOM and
   * blocking user interactions such as marking articles as read.
   *
   * @returns {void}
   */
  scheduleRenderFeeds() {
    if (this._renderFrame) {
      return;
    }
    this._renderFrame = requestAnimationFrame(() => {
      this._renderFrame = null;
      this.renderFeeds();
    });
  }

  /**
   * Tuning values for the windowed renderers.
   *
   * @returns {typeof WINDOWED_RENDER_DEFAULTS}
   */
  _windowedConfig() {
    return WINDOWED_RENDER_DEFAULTS;
  }

  /**
   * Handle a page scroll for the windowed renderers.
   *
   * Work is coalesced to one run per animation frame so a burst of
   * scroll events cannot pile up render passes.
   *
   * @returns {void}
   */
  _handleWindowedScroll() {
    if (this._windowedScrollTicking) {
      return;
    }
    this._windowedScrollTicking = true;
    requestAnimationFrame(() => {
      this._windowedScrollTicking = false;
      this._processWindowedScroll();
    });
  }

  /**
   * Extend and trim the rendered windows based on the current scroll
   * position: append chunks while the end of the rendered content is
   * within the edge distance of the viewport, drop rows that scrolled
   * far out of view, and extend partially rendered feeds in the grouped
   * view.
   *
   * @returns {void}
   */
  _processWindowedScroll() {
    const config = this._windowedConfig();
    let domChanged = false;

    const flat = this._flatWindow;
    if (flat) {
      const scroller = document.scrollingElement || document.documentElement;
      const distanceToEnd = () =>
        scroller.scrollHeight - scroller.scrollTop - window.innerHeight;

      // Extend near the bottom, bounded per tick to keep scrolling smooth.
      let chunks = 0;
      while (
        flat.end < flat.items.length &&
        distanceToEnd() < config.edgeDistancePx &&
        chunks < MAX_CHUNKS_PER_TICK
      ) {
        if (this._flatAppendItems(config.flatChunkCount) === 0) {
          break;
        }
        chunks += 1;
        domChanged = true;
      }

      if (this._flatTrimEdges()) {
        domChanged = true;
      }
    }

    if (this._groupedRender && this._extendGroupedFeedsNearViewport(config)) {
      domChanged = true;
    }

    if (domChanged) {
      this._refreshFindAfterWindowChange();
    }
  }

  /**
   * Begin a windowed render session over a flat list view (timeline or
   * research topic): add the top spacer, render the first slice of
   * items, and keep the session on the component so scrolling extends
   * and trims the window.
   *
   * When the current selection already points beyond the initial window,
   * the window is centered on that item instead so a re-render (for
   * example after marking an article read) keeps the reading position.
   *
   * @param {HTMLElement} container - The list container; rows are appended after existing children.
   * @param {Array<{feed: object, article: object}>} items - Full item list.
   * @param {function(object): HTMLElement} makeWrapper - Builds the wrapper element for one item.
   * @returns {void}
   */
  _beginFlatWindow(container, items, makeWrapper) {
    const config = this._windowedConfig();

    const topSpacer = document.createElement('div');
    topSpacer.className = 'rss-window-spacer';
    container.appendChild(topSpacer);

    this._flatWindow = {
      items,
      container,
      makeWrapper,
      topSpacer,
      topSpacerHeight: 0,
      wrappers: [],
      start: 0,
      end: 0,
      avgItemHeight: ESTIMATED_ITEM_HEIGHT_PX,
    };

    const selected = this._selectedArticle;
    if (selected) {
      const index = findItemIndex(items, selected.feedID, selected.articleID);
      if (index >= config.flatInitialCount) {
        this._flatResetWindow(index);
        return;
      }
    }

    this._flatAppendItems(Math.min(config.flatInitialCount, items.length));
  }

  /**
   * Append the next chunk of flat items at the end of the window.
   *
   * @param {number} count - Requested items; clamped to what remains.
   * @returns {number} Items actually rendered.
   */
  _flatAppendItems(count) {
    const flat = this._flatWindow;
    if (!flat) {
      return 0;
    }
    const added = appendCount({ end: flat.end, total: flat.items.length }, count);
    if (added === 0) {
      return 0;
    }

    const heightBefore = flat.container.offsetHeight;
    for (let i = flat.end; i < flat.end + added; i++) {
      const wrapper = flat.makeWrapper(flat.items[i]);
      flat.container.appendChild(wrapper);
      flat.wrappers.push(wrapper);
    }
    const delta = flat.container.offsetHeight - heightBefore;
    if (delta > 0) {
      flat.avgItemHeight = rollingAverage(flat.avgItemHeight, delta / added);
    }
    flat.end += added;
    return added;
  }

  /**
   * Prepend a chunk of flat items above the window, growing the top
   * spacer by their measured height so the visible content does not
   * shift. Everything runs synchronously, so the browser only paints the
   * final layout.
   *
   * @param {number} count - Requested items; clamped to what is available.
   * @returns {number} Items actually rendered.
   */
  _flatPrependItems(count) {
    const flat = this._flatWindow;
    if (!flat) {
      return 0;
    }
    const added = Math.min(count, flat.start);
    if (added === 0) {
      return 0;
    }

    const created = [];
    for (let i = flat.start - added; i < flat.start; i++) {
      created.push(flat.makeWrapper(flat.items[i]));
    }

    const heightBefore = flat.container.offsetHeight;
    // Insert each row before the current first row, keeping their order.
    const anchor = flat.wrappers[0] || null;
    for (const wrapper of created) {
      flat.container.insertBefore(wrapper, anchor);
    }
    flat.wrappers.unshift(...created);

    const delta = flat.container.offsetHeight - heightBefore;
    flat.start -= added;
    if (delta > 0) {
      // The spacer absorbs the inserted height so the document keeps its
      // total height and the viewport stays put.
      flat.topSpacerHeight += delta;
      flat.avgItemHeight = rollingAverage(flat.avgItemHeight, delta / added);
      this._syncFlatTopSpacer();
    }
    return added;
  }

  /**
   * Drop rendered rows that sit far outside the viewport. Rows above the
   * viewport transfer their height into the top spacer so the page does
   * not shift; rows below the viewport are simply removed, since nothing
   * above them depends on their height.
   *
   * @returns {boolean} Whether any rows were removed.
   */
  _flatTrimEdges() {
    const flat = this._flatWindow;
    if (!flat) {
      return false;
    }
    const config = this._windowedConfig();
    if (flat.wrappers.length <= config.flatKeepRendered) {
      return false;
    }

    // Batch all the reads before the writes to avoid layout thrash.
    const rects = flat.wrappers.map((wrapper) => wrapper.getBoundingClientRect());
    const trimDistancePx = window.innerHeight * config.trimViewportFactor;
    const cutStart = trimStartCount(rects, config.flatKeepRendered, trimDistancePx);
    const cutEnd = trimEndCount(rects, config.flatKeepRendered, trimDistancePx);
    let changed = false;

    if (cutStart > 0) {
      const heightBefore = flat.container.offsetHeight;
      const removed = flat.wrappers.splice(0, cutStart);
      for (const wrapper of removed) {
        wrapper.remove();
      }
      flat.start += cutStart;
      const delta = heightBefore - flat.container.offsetHeight;
      if (delta > 0) {
        flat.topSpacerHeight += delta;
        this._syncFlatTopSpacer();
      }
      changed = true;
    }

    if (cutEnd > 0) {
      const removed = flat.wrappers.splice(flat.wrappers.length - cutEnd, cutEnd);
      for (const wrapper of removed) {
        wrapper.remove();
      }
      flat.end -= cutEnd;
      changed = true;
    }

    return changed;
  }

  /**
   * Rewrite the flat window around a target item index: drop everything
   * currently rendered and render a window centered on the target. Used
   * for programmatic jumps to items outside the current window. The top
   * spacer uses the measured average row height, so the jump lands close
   * to the target; the target row is scrolled into view here so a
   * re-render never leaves the estimated spacer visible as a blank band
   * above the feed.
   *
   * @param {number} centerIndex - Item index to center the window on.
   * @returns {void}
   */
  _flatResetWindow(centerIndex) {
    const flat = this._flatWindow;
    if (!flat) {
      return;
    }
    const config = this._windowedConfig();

    for (const wrapper of flat.wrappers) {
      wrapper.remove();
    }
    flat.wrappers = [];

    const half = Math.ceil(config.flatInitialCount / 2);
    const maxStart = Math.max(0, flat.items.length - config.flatInitialCount);
    const start = Math.max(0, Math.min(centerIndex - half, maxStart));

    flat.topSpacerHeight = Math.round(start * flat.avgItemHeight);
    this._syncFlatTopSpacer();
    flat.start = start;
    flat.end = start;
    this._flatAppendItems(
      Math.min(config.flatInitialCount, flat.items.length - start)
    );

    // The spacer height is an estimate, so without an explicit scroll the
    // page keeps its old position — often the very top after a re-render —
    // and the feed appears to start behind a huge blank band. Scrolling
    // the target row into view lands the user on the item the window was
    // re-centered around.
    const target = flat.wrappers[centerIndex - flat.start];
    if (target) {
      target.scrollIntoView({ block: 'center', behavior: 'auto' });
    }
  }

  /**
   * Write the flat session's top spacer height to the DOM.
   *
   * @returns {void}
   */
  _syncFlatTopSpacer() {
    const flat = this._flatWindow;
    if (flat) {
      flat.topSpacer.style.height = `${flat.topSpacerHeight}px`;
    }
  }

  /**
   * Re-run the find bar against the mutated rendered window so its
   * highlights, rail markers, and counter stay consistent with the DOM.
   *
   * @returns {void}
   */
  _refreshFindAfterWindowChange() {
    if (this._findBar?.classList.contains('rss-find-bar--visible')) {
      this._runFind({ selectFirst: false });
    }
  }

  /**
   * Handle a feed's details element being expanded in the grouped view:
   * render the feed's first rows if they were deferred.
   *
   * @param {Event} event
   * @returns {void}
   */
  _handleDetailsToggle(event) {
    const details = event.target;
    if (!(details instanceof HTMLDetailsElement) || !details.open) {
      return;
    }
    if (this._suppressToggleRender || !this._groupedRender) {
      return;
    }
    const feedDiv = details.closest('.rss-feed');
    const feedID = feedDiv?.getAttribute('data-feed-id');
    const session = feedID
      ? this._groupedRender.feedSessions.get(feedID)
      : null;
    if (!session || session.renderedCount >= session.availableCount) {
      return;
    }
    const config = this._windowedConfig();
    if (this._renderFeedRowsInto(session, config.groupedPerFeedChunk) > 0) {
      this._refreshFindAfterWindowChange();
    }
  }

  /**
   * Look up a feed's details element in the grouped view.
   *
   * @param {string} feedID
   * @returns {HTMLDetailsElement|null}
   */
  _groupedDetails(feedID) {
    return this.querySelector(
      `.rss-feed[data-feed-id="${CSS.escape(feedID)}"] .rss-feed-details`
    );
  }

  /**
   * Render more rows for a grouped-view feed session into that feed's
   * article container.
   *
   * @param {object} session - The feed's {feedID, availableCount, renderedCount} session entry.
   * @param {number} count - Requested rows.
   * @returns {number} Rows actually rendered.
   */
  _renderFeedRowsInto(session, count) {
    const feed = this.feeds.find((f) => f.feedID === session.feedID);
    if (!feed) {
      return 0;
    }
    const details = this._groupedDetails(session.feedID);
    const container = details?.querySelector('.rss-articles-container');
    if (!container) {
      return 0;
    }
    const articles = feed.articles
      .filter((article) => !article.read)
      .slice(0, this.settings.maxArticlesPerFeed);
    const from = session.renderedCount;
    const to = Math.min(
      session.availableCount,
      articles.length,
      from + Math.max(0, count)
    );
    for (let i = from; i < to; i++) {
      this.renderArticle(container, articles[i], feed);
    }
    session.renderedCount = to;
    if (to > from) {
      this._groupedRender.renderedFeedIDs.add(session.feedID);
    }
    return to - from;
  }

  /**
   * Extend partially rendered feeds in the grouped view whose last row
   * is near the viewport, bounded per tick.
   *
   * @param {object} config - Windowed render config.
   * @returns {boolean} Whether any feed gained rows.
   */
  _extendGroupedFeedsNearViewport(config) {
    let budget = MAX_CHUNKS_PER_TICK;
    let changed = false;
    for (const block of this.contentArea.querySelectorAll('.rss-feed')) {
      if (budget <= 0) {
        break;
      }
      const feedID = block.getAttribute('data-feed-id');
      const session = this._groupedRender?.feedSessions.get(feedID);
      if (
        !session ||
        session.renderedCount === 0 ||
        session.renderedCount >= session.availableCount
      ) {
        continue;
      }
      const details = block.querySelector('.rss-feed-details');
      if (!details?.open) {
        continue;
      }
      const container = details.querySelector('.rss-articles-container');
      if (!container) {
        continue;
      }
      const rect = container.getBoundingClientRect();
      if (rect.bottom > window.innerHeight + config.edgeDistancePx) {
        continue;
      }
      if (this._renderFeedRowsInto(session, config.groupedPerFeedChunk) > 0) {
        changed = true;
        budget -= 1;
      }
    }
    return changed;
  }

  /**
   * Make the next/previous article exist in the DOM before keyboard
   * navigation steps onto it. Flat views append/prepend a chunk; the
   * grouped view extends the feed at the rendered edge or reveals the
   * adjacent deferred feed.
   *
   * @param {'next'|'prev'} direction
   * @returns {boolean} Whether the DOM changed (article lists should be re-queried).
   */
  _windowedEnsureNavRoom(direction) {
    const config = this._windowedConfig();
    const flat = this._flatWindow;
    let changed = false;
    if (flat) {
      changed =
        direction === 'next'
          ? this._flatAppendItems(config.flatChunkCount) > 0
          : this._flatPrependItems(config.flatChunkCount) > 0;
    } else if (this._groupedRender) {
      changed = this._ensureGroupedNavRoom(direction, config);
    }
    if (changed) {
      this._refreshFindAfterWindowChange();
    }
    return changed;
  }

  /**
   * Grouped-view companion to _windowedEnsureNavRoom: extend the feed
   * at the rendered edge, or open and render the adjacent deferred feed
   * so navigation can move into it.
   *
   * @param {'next'|'prev'} direction
   * @param {object} config - Windowed render config.
   * @returns {boolean} Whether the DOM changed.
   */
  _ensureGroupedNavRoom(direction, config) {
    const articles = this._getVisibleArticles();
    if (articles.length === 0) {
      return false;
    }
    const edge =
      direction === 'next'
        ? articles[articles.length - 1]
        : articles[0];

    // Room within the edge article's own feed comes first.
    const session = this._groupedRender.feedSessions.get(edge.feedID);
    if (
      session &&
      session.renderedCount > 0 &&
      session.renderedCount < session.availableCount
    ) {
      if (this._renderFeedRowsInto(session, config.groupedPerFeedChunk) > 0) {
        return true;
      }
    }

    // Otherwise reveal the adjacent feed that has no rows yet.
    const order = this.feeds.map((feed) => feed.feedID);
    const currentIdx = order.indexOf(edge.feedID);
    const step = direction === 'next' ? 1 : -1;
    for (let i = currentIdx + step; i >= 0 && i < order.length; i += step) {
      const candidate = this._groupedRender.feedSessions.get(order[i]);
      if (
        !candidate ||
        candidate.availableCount === 0 ||
        candidate.renderedCount > 0
      ) {
        continue;
      }
      const details = this._groupedDetails(order[i]);
      if (!details) {
        continue;
      }
      details.open = true;
      if (this._renderFeedRowsInto(candidate, config.groupedPerFeedChunk) > 0) {
        return true;
      }
    }
    return false;
  }

  /**
   * Make sure an article row exists in the DOM in a windowed view. Used
   * when restoring a selection that points outside the current window.
   *
   * @param {string} feedID
   * @param {string} articleID
   * @returns {boolean} Whether the article is rendered now.
   */
  _windowedEnsureArticleRendered(feedID, articleID) {
    const config = this._windowedConfig();
    const flat = this._flatWindow;
    if (flat) {
      const index = findItemIndex(flat.items, feedID, articleID);
      if (index < 0) {
        return false;
      }
      if (index < flat.start || index >= flat.end) {
        this._flatResetWindow(index);
        this._refreshFindAfterWindowChange();
      }
      return true;
    }

    if (this._groupedRender) {
      const session = this._groupedRender.feedSessions.get(feedID);
      if (!session || session.availableCount === 0) {
        return false;
      }
      if (session.renderedCount > 0) {
        // Rows render top-down per feed, so any rendered feed that
        // contains the article already has it in the DOM.
        return true;
      }
      const feed = this.feeds.find((f) => f.feedID === feedID);
      const articles = feed
        ? feed.articles
            .filter((article) => !article.read)
            .slice(0, this.settings.maxArticlesPerFeed)
        : [];
      const articleIndex = articles.findIndex((a) => a.articleID === articleID);
      if (articleIndex < 0) {
        return false;
      }
      const details = this._groupedDetails(feedID);
      if (!details) {
        return false;
      }
      if (!details.open) {
        details.open = true;
      }
      while (session.renderedCount <= articleIndex) {
        const before = session.renderedCount;
        this._renderFeedRowsInto(session, config.groupedPerFeedChunk);
        if (session.renderedCount === before) {
          return false;
        }
      }
      this._refreshFindAfterWindowChange();
      return true;
    }

    return false;
  }

  /**
   * Make sure a grouped feed's first rows exist, opening its details
   * element. Used by feed-level keyboard navigation when it lands on a
   * feed whose rows are still deferred.
   *
   * @param {string} feedID
   * @returns {boolean} Whether rows were rendered (or already existed).
   */
  _windowedEnsureFeedRendered(feedID) {
    if (!this._groupedRender || !feedID) {
      return false;
    }
    const session = this._groupedRender.feedSessions.get(feedID);
    if (!session || session.availableCount === 0) {
      return false;
    }
    if (session.renderedCount > 0) {
      return true;
    }
    const details = this._groupedDetails(feedID);
    if (!details) {
      return false;
    }
    details.open = true;
    const changed =
      this._renderFeedRowsInto(
        session,
        this._windowedConfig().groupedPerFeedChunk
      ) > 0;
    if (changed) {
      this._refreshFindAfterWindowChange();
    }
    return changed;
  }

  /**
   * Render a single feed block.
   *
   * @param {HTMLElement} container
   * @param {object} feed
   * @param {Map<string, boolean>} [openState] - Existing open/closed state for feeds.
   * @returns {void}
   */
  renderFeed(container, feed, openState = new Map()) {
    const feedDiv = document.createElement('div');
    feedDiv.className = 'rss-feed';
    feedDiv.setAttribute('data-feed-id', feed.feedID);

    const details = document.createElement('details');
    details.className = 'rss-feed-details';
    details.open = openState.has(feed.feedID) ? openState.get(feed.feedID) : true;

    const summary = document.createElement('summary');
    summary.className = 'rss-feed-summary';

    const titleEl = document.createElement('span');
    titleEl.className = 'rss-feed-title';
    titleEl.textContent = feed.name || 'Untitled Feed';
    summary.appendChild(titleEl);

    if (feed.synthetic) {
      const syntheticIndicator = document.createElement('span');
      syntheticIndicator.className = 'rss-synthetic-indicator';
      syntheticIndicator.textContent = '🔄';
      syntheticIndicator.title = 'Generated RSS feed from HTML';
      summary.appendChild(syntheticIndicator);
    }

    const unreadCount = feed.articles.filter((article) => !article.read).length;
    if (unreadCount > 0) {
      const badge = document.createElement('span');
      badge.className = 'rss-unread-badge';
      badge.textContent = String(unreadCount);
      summary.appendChild(badge);
    }

    const actionsDiv = document.createElement('div');
    actionsDiv.className = 'rss-feed-actions';

    const kebabButton = document.createElement('button');
    kebabButton.className = 'rss-kebab-button';
    kebabButton.textContent = '⋯';
    kebabButton.setAttribute('data-action', 'feed-menu');
    actionsDiv.appendChild(kebabButton);
    summary.appendChild(actionsDiv);

    details.appendChild(summary);

    const articlesContainer = document.createElement('div');
    articlesContainer.className = 'rss-articles-container';

    const articles = feed.articles
      .filter((article) => !article.read)
      .slice(0, this.settings.maxArticlesPerFeed);

    // Windowed render: the grouped plan decides how many of this feed's
    // rows exist up front. Deferred feeds collapse until the user opens
    // them (or keyboard navigation does), at which point their rows are
    // rendered on demand (see _handleDetailsToggle).
    let renderCount = articles.length;
    if (this._groupedRender) {
      const session = this._groupedRender.feedSessions.get(feed.feedID);
      renderCount = session ? session.renderedCount : 0;
      if (renderCount === 0 && articles.length > 0) {
        details.open = false;
      }
    }

    if (articles.length === 0) {
      const emptyArticles = document.createElement('div');
      emptyArticles.className = 'rss-no-articles';
      emptyArticles.textContent = 'No unread articles';
      articlesContainer.appendChild(emptyArticles);
    } else {
      for (let i = 0; i < renderCount; i++) {
        this.renderArticle(articlesContainer, articles[i], feed);
      }
    }

    details.appendChild(articlesContainer);
    feedDiv.appendChild(details);
    container.appendChild(feedDiv);
  }

  /**
   * Render a single article.
   *
   * @param {HTMLElement} container
   * @param {object} article
   * @param {object} feed   * @param {object} [options]    * @param {boolean} [options.showFeedName=false] - Prefix the meta line with the feed name (used by the timeline view).
    * @param {boolean} [options.clickableFeedName=false] - Make the feed name clickable to jump to that feed in the Feeds view (timeline only).
    * @param {boolean} [options.showDeleteArticle=false] - Add the destructive "Delete Article" action (Read Later Delete Article view).
    * @returns {void}
    */
   renderArticle(container, article, feed, options = {}) {
    const articleDiv = document.createElement('div');
    articleDiv.className = 'rss-article';
    articleDiv.setAttribute('data-article-id', article.articleID);
    articleDiv.tabIndex = -1;

    if (!article.read) {
      articleDiv.classList.add('rss-article-unread');
    }

    const titleDiv = document.createElement('div');
    titleDiv.className = 'rss-article-title';

    const titleEl = document.createElement(article.read ? 'span' : 'strong');
    titleEl.textContent = article.title || 'Untitled';

    if (article.url) {
      titleEl.classList.add('rss-article-link');
      titleEl.setAttribute('data-action', 'open-article');
    }
    titleDiv.appendChild(titleEl);

    if (isYouTubeHostURL(article.url)) {
      const youtubeBadge = document.createElement('span');
      youtubeBadge.className = 'rss-youtube-badge';
      youtubeBadge.textContent = '▶ YouTube';
      youtubeBadge.title = 'YouTube video';
      titleDiv.appendChild(youtubeBadge);
    }

    if (isPodcastEpisode(article)) {
      const podcastBadge = document.createElement('span');
      podcastBadge.className = 'rss-podcast-badge';
      podcastBadge.textContent = '🎙 Podcast';
      podcastBadge.title = `Podcast episode (${article.enclosureType || 'audio'})`;
      titleDiv.appendChild(podcastBadge);
    }

    articleDiv.appendChild(titleDiv);

    const metaDiv = document.createElement('div');
    metaDiv.className = 'rss-article-meta';

    if (options.showFeedName && feed?.name) {
      const feedSpan = document.createElement('span');
      feedSpan.className = 'rss-article-feed-name';
      feedSpan.textContent = feed.name;
      if (options.clickableFeedName) {
        // Timeline affordance: the blog name jumps to that feed's block
        // in the grouped Feeds view (see openFeedsViewAtFeed).
        feedSpan.classList.add('rss-feed-name-link');
        feedSpan.setAttribute('data-action', 'open-feed');
        feedSpan.title = `Show ${feed.name} in Feeds view`;
      }
      metaDiv.appendChild(feedSpan);
    }

    if (article.datePublished) {
      const dateSpan = document.createElement('span');
      dateSpan.className = 'rss-article-date';
      dateSpan.textContent =
        (metaDiv.children.length > 0 ? ' • ' : '') + this.formatDate(article.datePublished);
      metaDiv.appendChild(dateSpan);
    }

    if (article.authors && article.authors.length > 0) {
      const authorSpan = document.createElement('span');
      authorSpan.className = 'rss-article-author';
      authorSpan.textContent = ` • ${article.authors[0].name}`;
      metaDiv.appendChild(authorSpan);
    }

    if (metaDiv.children.length > 0) {
      articleDiv.appendChild(metaDiv);
    }

    if (options.showDownloadedBadge && article.downloadPath) {
      const badgeDiv = document.createElement('div');
      badgeDiv.className = 'rss-article-downloaded-badge';
      badgeDiv.textContent = '⬇ Downloaded';
      badgeDiv.title = 'Downloaded video available';
      articleDiv.appendChild(badgeDiv);
    }

    if (this.isSocialArticle(article) && (article.contentHTML || article.contentText)) {
      const contentDiv = document.createElement('div');
      contentDiv.className = 'rss-article-content';
      const rawHtml = article.contentHTML || this.escapeHTML(article.contentText).replace(/\n/g, '<br>');
      contentDiv.innerHTML = this.sanitizeHTML(rawHtml);
      articleDiv.appendChild(contentDiv);
    } else if (article.summary) {
      const summaryDiv = document.createElement('div');
      summaryDiv.className = 'rss-article-summary';
      summaryDiv.textContent = article.summary;
      // Clicking the summary opens the article viewer, same as the title.
      if (article.url) {
        summaryDiv.setAttribute('data-action', 'open-article');
      }
      articleDiv.appendChild(summaryDiv);
    }

    const actionsDiv = document.createElement('div');
    actionsDiv.className = 'rss-article-actions';

    // Podcast episodes, YouTube videos, and other articles each put their
    // primary action first; "Mark Read" is always rendered last.
    if (isPodcastEpisode(article)) {
      const podcastButton = document.createElement('button');
      podcastButton.className = 'rss-action-button rss-podcast-download-button';
      podcastButton.textContent = article.downloadPath ? 'Downloaded ✓' : 'Download Podcast';
      podcastButton.setAttribute('data-action', 'download-podcast');
      actionsDiv.appendChild(podcastButton);
    }

    // YouTube videos put "Download Video" first; all other articles put
    // "Read" first. "Mark Read" is always rendered last.
    if (article.url && isYouTubeURL(article.url)) {
      const downloadButton = document.createElement('button');
      downloadButton.className = 'rss-action-button rss-youtube-download-button';
      downloadButton.textContent = article.downloadPath ? 'Downloaded ✓' : 'Download Video';
      downloadButton.setAttribute('data-action', 'download-youtube');
      actionsDiv.appendChild(downloadButton);
    }

    if (article.url) {
      const openButton = document.createElement('button');
      openButton.className = 'rss-action-button';
      openButton.textContent = 'Read';
      openButton.setAttribute('data-action', 'open-article');
      actionsDiv.appendChild(openButton);
    }

    const starButton = document.createElement('button');
    starButton.className = 'rss-action-button';
    starButton.textContent = article.starred ? 'Unstar' : 'Star';
    starButton.setAttribute('data-action', 'toggle-star');
    actionsDiv.appendChild(starButton);

    // The Read Later archive button: visible on every article, labeled
    // by the article's current flag state.
    const readLaterButton = document.createElement('button');
    readLaterButton.className = 'rss-action-button rss-read-later-button';
    readLaterButton.textContent = article.readLater ? 'Saved ✓' : 'Read Later';
    readLaterButton.setAttribute('data-action', 'toggle-read-later');
    actionsDiv.appendChild(readLaterButton);

    const exportButton = document.createElement('button');
    exportButton.className = 'rss-action-button';
    exportButton.textContent = 'Export Markdown';
    exportButton.setAttribute('data-action', 'export-markdown');
    actionsDiv.appendChild(exportButton);

    const saveButton = document.createElement('button');
    saveButton.className = 'rss-action-button';
    saveButton.textContent = 'Save to File';
    saveButton.setAttribute('data-action', 'save-file');
    actionsDiv.appendChild(saveButton);

    // A downloaded video is watch-later state: while it exists its last
    // action is "Delete Video" (removes the file and marks the article
    // read); once deleted the usual Mark Read/Unread toggle returns.
    // Downloaded podcasts keep the normal read toggle — downloading an
    // episode is not a "later" bucket — and get a "Delete Audio" action
    // to remove the file again.
    if (article.downloadPath && isPodcastEpisode(article)) {
      const deleteAudioButton = document.createElement('button');
      deleteAudioButton.className = 'rss-action-button rss-button-danger';
      deleteAudioButton.textContent = 'Delete Audio';
      deleteAudioButton.setAttribute('data-action', 'delete-podcast');
      actionsDiv.appendChild(deleteAudioButton);
    }

    if (!isPodcastEpisode(article) && article.downloadPath) {
      const deleteButton = document.createElement('button');
      deleteButton.className = 'rss-action-button rss-button-danger';
      deleteButton.textContent = 'Delete Video';
      deleteButton.setAttribute('data-action', 'delete-youtube');
      actionsDiv.appendChild(deleteButton);
    } else {
      const readButton = document.createElement('button');
      readButton.className = 'rss-action-button';
      readButton.textContent = article.read ? 'Mark Unread' : 'Mark Read';
      readButton.setAttribute('data-action', 'mark-read');
      actionsDiv.appendChild(readButton);
    }

    // The Read Later "Delete Article" view offers the destructive
    // pruning action on every archived row. The row-level Mark Read
    // toggle stays out of the way while pruning.
    if (options.showDeleteArticle) {
      const deleteArticleButton = document.createElement('button');
      deleteArticleButton.className = 'rss-action-button rss-button-danger rss-delete-article-button';
      deleteArticleButton.textContent = 'Delete Article';
      deleteArticleButton.setAttribute('data-action', 'delete-article');
      actionsDiv.appendChild(deleteArticleButton);
    }

    articleDiv.appendChild(actionsDiv);
    container.appendChild(articleDiv);
  }

  /**
   * Show the kebab menu for a feed.
   *
   * @param {string} feedID
   * @param {HTMLElement} buttonElement
   * @returns {void}
   */
  showFeedMenu(feedID, buttonElement) {
    const existingMenu = this.querySelector('.rss-kebab-menu');
    if (existingMenu) {
      existingMenu.remove();
    }

    const menu = document.createElement('div');
    menu.className = 'rss-kebab-menu';

    const rect = buttonElement.getBoundingClientRect();
    const componentRect = this.getBoundingClientRect();
    menu.style.top = `${rect.bottom - componentRect.top + 5}px`;
    menu.style.right = `${componentRect.right - rect.right}px`;

    const feed = this.feeds.find((f) => f.feedID === feedID);

    const items = [
      {
        label: 'Mark All Read',
        action: () => this.markAllFeedAsRead(feedID),
      },
      {
        label: 'Refresh',
        action: () => this.refreshSingleFeed(feedID),
      },
      {
        label: 'Mark All Unread',
        action: () => this.markAllFeedAsUnread(feedID),
      },
    ];

    for (const item of items) {
      const menuItem = document.createElement('div');
      menuItem.className = 'rss-menu-item';
      if (item.className) menuItem.classList.add(item.className);
      menuItem.textContent = item.label;
      menuItem.addEventListener('click', () => {
        menu.remove();
        item.action();
      });
      menu.appendChild(menuItem);
    }

    if (feed) {
      const openOriginalItem = document.createElement('div');
      openOriginalItem.className = 'rss-menu-item rss-menu-item-checkbox';

      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.checked = Boolean(feed.openOriginalByDefault);
      checkbox.tabIndex = -1;

      const label = document.createElement('span');
      label.textContent = 'Open Original by Default';

      openOriginalItem.appendChild(checkbox);
      openOriginalItem.appendChild(label);
      openOriginalItem.addEventListener('click', async () => {
        const newValue = !checkbox.checked;
        try {
          await this.setFeedOpenOriginalByDefault(feedID, newValue);
          checkbox.checked = newValue;
        } catch (error) {
          console.error('Failed to update feed setting:', error);
          this.showToast('Failed to update feed setting', 'error');
        }
      });
      menu.appendChild(openOriginalItem);
    }

    if (feed) {
      const autoDownloadItem = document.createElement('div');
      autoDownloadItem.className = 'rss-menu-item rss-menu-item-checkbox';

      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.checked = Boolean(feed.autoDownloadYouTube);
      checkbox.tabIndex = -1;

      const label = document.createElement('span');
      label.textContent = 'Download Videos Automatically';

      autoDownloadItem.appendChild(checkbox);
      autoDownloadItem.appendChild(label);
      autoDownloadItem.addEventListener('click', async () => {
        const newValue = !checkbox.checked;
        try {
          await this.setFeedAutoDownloadYouTube(feedID, newValue);
          checkbox.checked = newValue;
          if (newValue) {
            // Only future videos are fetched; the feed's existing
            // articles are never downloaded retroactively.
            this.showToast('New videos will download automatically');
          }
        } catch (error) {
          console.error('Failed to update feed setting:', error);
          this.showToast('Failed to update feed setting', 'error');
        }
      });
      menu.appendChild(autoDownloadItem);
    }

    if (feed && feed.homePageURL) {
      const menuItem = document.createElement('div');
      menuItem.className = 'rss-menu-item';
      menuItem.textContent = 'Visit Website';
      menuItem.addEventListener('click', () => {
        menu.remove();
        this.openExternalURL(feed.homePageURL);
      });
      menu.appendChild(menuItem);
    }

    const unsubscribeItem = document.createElement('div');
    unsubscribeItem.className = 'rss-menu-item rss-menu-item-danger';
    unsubscribeItem.textContent = 'Unsubscribe';
    unsubscribeItem.addEventListener('click', () => {
      menu.remove();
      this.confirmDeleteFeed(feedID);
    });
    menu.appendChild(unsubscribeItem);

    this.appendChild(menu);
  }

  /**
   * Open the Add Feed modal.
   *
   * @returns {void}
   */
  openAddFeedModal() {
    const modal = this.createModal('Add RSS Feed');

    const label = document.createElement('label');
    label.textContent = 'URL';
    modal.body.appendChild(label);

    const input = document.createElement('input');
    input.type = 'url';
    input.className = 'rss-add-feed-url';
    input.placeholder = 'https://example.com or feed URL';
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') submitButton.click();
    });
    modal.body.appendChild(input);

    const help = document.createElement('p');
    help.className = 'rss-modal-help';
    help.textContent = 'Enter a website URL or direct RSS feed URL.';
    modal.body.appendChild(help);

    const buttonContainer = document.createElement('div');
    buttonContainer.className = 'rss-modal-buttons';

    const submitButton = document.createElement('button');
    submitButton.className = 'rss-button-primary';
    submitButton.textContent = 'Discover & Add Feed';
    submitButton.addEventListener('click', () => {
      const url = input.value.trim();
      if (!url) return;

      // Close right away; discovery continues out of view and the user
      // is only notified if it fails.
      this.closeModal();
      this.addFeedInBackground(url);
    });
    buttonContainer.appendChild(submitButton);

    const watchButton = document.createElement('button');
    watchButton.className = 'rss-button-secondary';
    watchButton.textContent = 'Watch Page (no RSS)';
    watchButton.title = 'Snapshot every link on the page; new links appear as items when the page changes.';
    watchButton.addEventListener('click', async () => {
      const url = input.value.trim();
      if (!url) return;

      watchButton.disabled = true;
      watchButton.textContent = 'Snapshotting…';

      try {
        this.showToast('Taking a snapshot of the page…');
        const feed = await addSnapshotFeed(url);

        if (feed) {
          // Important expectation-setting: a watched page starts empty.
          // Items only appear after the page changes and a refresh runs.
          this.showToast(
            `Watching ${feed.name}. The feed starts empty — you will not see any content until the page updates and you refresh.`,
            'info',
            8000,
          );
          this.closeModal();
          await this.refreshFeeds();
        } else {
          this.showToast('Failed to snapshot page. Check the URL and try again.', 'error');
        }
      } catch (error) {
        this.showToast(`Failed to watch page: ${error.message}`, 'error');
      } finally {
        watchButton.disabled = false;
        watchButton.textContent = 'Watch Page (no RSS)';
      }
    });
    buttonContainer.appendChild(watchButton);

    const cancelButton = document.createElement('button');
    cancelButton.textContent = 'Cancel';
    cancelButton.addEventListener('click', () => this.closeModal());
    buttonContainer.appendChild(cancelButton);

    modal.body.appendChild(buttonContainer);
    input.focus();
    // When this modal opens from the command panel, the panel closes right
    // after running the command and restores its own previous focus,
    // stealing it from this input. A deferred second focus lands after
    // that and keeps the caret in the URL field either way.
    requestAnimationFrame(() => input.focus());
  }

  /**
   * Open the "Download Youtube Video" modal.
   *
   * Backs the command-menu entry of the same name: the user pastes a
   * YouTube watch/shorts/youtu.be URL and the video is fetched with
   * yt-dlp without subscribing to its channel. The finished download is
   * recorded in the video library, so it shows up in the Videos view.
   *
   * @returns {void}
   */
  openDownloadYouTubeModal() {
    const modal = this.createModal('Download Youtube Video');

    const label = document.createElement('label');
    label.textContent = 'YouTube URL';
    modal.body.appendChild(label);

    const input = document.createElement('input');
    input.type = 'url';
    input.className = 'rss-add-feed-url';
    input.placeholder = 'https://www.youtube.com/watch?v=…';
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') submitButton.click();
    });
    modal.body.appendChild(input);

    const help = document.createElement('p');
    help.className = 'rss-modal-help';
    help.textContent = 'Paste a YouTube video link. It is downloaded with yt-dlp and shows up in the Videos view; the channel is not subscribed.';
    modal.body.appendChild(help);

    const buttonContainer = document.createElement('div');
    buttonContainer.className = 'rss-modal-buttons';

    const submitButton = document.createElement('button');
    submitButton.className = 'rss-button-primary';
    submitButton.textContent = 'Download Video';
    submitButton.addEventListener('click', () => {
      const url = input.value.trim();
      if (!url) return;

      if (!isYouTubeURL(url)) {
        this.showToast('That does not look like a YouTube video URL.', 'error');
        return;
      }

      if (isYouTubeStream(url)) {
        this.showToast('Live streams are not downloaded.', 'error');
        return;
      }

      this.closeModal();
      this._downloadYouTubeVideoFromURL(url);
    });
    buttonContainer.appendChild(submitButton);

    const cancelButton = document.createElement('button');
    cancelButton.textContent = 'Cancel';
    cancelButton.addEventListener('click', () => this.closeModal());
    buttonContainer.appendChild(cancelButton);

    modal.body.appendChild(buttonContainer);
    input.focus();
    // Same deferred refocus as the Add Feed modal: the command panel
    // restores its own previous focus after closing and would otherwise
    // steal the caret from this input.
    requestAnimationFrame(() => input.focus());
  }

  /**
   * Download a YouTube video by URL from the command menu.
   *
   * Shows the shared progress toast (updates arrive over Electron IPC,
   * keyed by URL), records the download into the video library via
   * feed-manager, and refreshes the Videos view data.
   *
   * @param {string} url - YouTube video URL
   * @returns {Promise<void>}
   */
  async _downloadYouTubeVideoFromURL(url) {
    const toast = showVideoDownloadToast(url, 'Preparing download…');

    try {
      const result = await downloadYouTubeVideoFromURL(url);
      if (result.error) {
        toast.fail(`Download failed: ${result.error}`);
        this._maybeShowFFmpegInstallNotice(result);
        return;
      }

      // The yt-dlp file landed but the library write failed — say where
      // the file is instead of reporting a lost download.
      if (result.warning) {
        toast.fail(`Video ${result.warning}`);
        this._maybeShowFFmpegInstallNotice(result);
        return;
      }

      if (result.alreadyDownloaded) {
        toast.complete('Already in Videos ✓');
      } else {
        toast.complete('Video saved ✓');
      }
      this._maybeShowFFmpegInstallNotice(result);

      // The new download lives in the Videos view; refresh the ready
      // badge (and the list itself when the Videos view is open).
      await this.refreshFeeds();
    } catch (error) {
      console.error('Failed to download YouTube video:', error);
      toast.fail(`Download failed: ${error.message}`);
    }
  }

  /**
   * Discover and add a feed in the background, after the Add Feed modal
   * has already closed.
   *
   * A successful discovery silently refreshes the feed list — the user is
   * only notified when discovery was unsuccessful (no feeds found or a
   * hard error).
   *
   * Note: network fetching stays on the main thread because the Electron
   * preload fetch bridge is only available there. Discovery is dominated
   * by awaited network I/O, so it proceeds without freezing the UI even
   * though it is not inside a Worker.
   *
   * @param {string} url - Website URL or direct feed URL
   * @returns {Promise<void>}
   */
  async addFeedInBackground(url) {
    try {
      const feed = await discoverAndAddFeed(url);

      if (!feed) {
        this.showToast('No RSS feeds found. Try a direct feed URL, or use Watch Page.', 'error');
        return;
      }

      // Silent success: just fold the new feed into the visible list.
      await this.refreshFeeds();
    } catch (error) {
      this.showToast(`Failed to add feed: ${error.message}`, 'error');
    }
  }

  /**
   * Open the Manage Feeds modal.
   *
   * @returns {Promise<void>}
   */
  async openManageFeedsModal() {
    const modal = this.createModal('Manage RSS Feeds');
    try {
      const allFeeds = await loadAllFeeds();
      this.renderManageFeedsBody(modal.body, allFeeds);
    } catch (error) {
      console.error('Failed to load feeds for management:', error);
      modal.body.innerHTML = '';
      const message = document.createElement('p');
      message.className = 'rss-empty-state';
      message.textContent = `Failed to load feeds: ${error.message}`;
      modal.body.appendChild(message);
    }
  }

  /**
   * Render the body of the Manage Feeds modal.
   *
   * The body is a search input over a filtered feed list: typing fuzzy
   * matches feed titles (out-of-order characters allowed) and narrows the
   * list as the user types. Refresh and delete reload the underlying feed
   * data without losing the current search query.
   *
   * @param {HTMLElement} body
   * @param {Array<object>} feeds - Full feed data (including read articles).
   * @returns {void}
   */
  renderManageFeedsBody(body, feeds) {
    body.innerHTML = '';

    if (feeds.length === 0) {
      const empty = document.createElement('p');
      empty.className = 'rss-empty-state';
      empty.textContent = 'No feeds to manage.';
      body.appendChild(empty);
      return;
    }

    const search = document.createElement('input');
    search.type = 'search';
    search.className = 'rss-manage-feed-search';
    search.placeholder = 'Search feeds by title…';
    search.setAttribute('aria-label', 'Filter feeds by title');
    body.appendChild(search);

    const list = document.createElement('div');
    list.className = 'rss-manage-feed-list';
    body.appendChild(list);

    let currentFeeds = feeds;
    let query = '';

    const reload = async () => {
      currentFeeds = await loadAllFeeds();
      renderList();
    };

    const renderList = () => {
      this.renderManageFeedList(list, currentFeeds, query, reload);
    };

    search.addEventListener('input', () => {
      query = search.value;
      renderList();
    });

    renderList();
  }

  /**
   * Render the (filtered) feed list of the Manage Feeds modal.
   *
   * @param {HTMLElement} list - Container for the feed items
   * @param {Array<object>} feeds - Full feed data (including read articles).
   * @param {string} query - Search query used to fuzzy-filter titles
   * @param {() => Promise<void>} [reload] - Reload feed data and re-render
   *   the list (preserving the current search query); defaults to a no-op.
   * @returns {void}
   */
  renderManageFeedList(list, feeds, query = '', reload = null) {
    list.innerHTML = '';

    const sortedFeeds = [...feeds].sort((a, b) => {
      return (a.name || 'Untitled Feed').localeCompare(b.name || 'Untitled Feed');
    });
    const visibleFeeds = fuzzyFilterByTitle(sortedFeeds, query);

    if (visibleFeeds.length === 0) {
      const empty = document.createElement('p');
      empty.className = 'rss-empty-state';
      empty.textContent = query
        ? `No feeds match "${query}".`
        : 'No feeds to manage.';
      list.appendChild(empty);
      return;
    }

    const reloadFeeds = reload ?? (async () => {});

    for (const feed of visibleFeeds) {
      const item = document.createElement('div');
      item.className = 'rss-manage-feed-item';

      const info = document.createElement('div');
      info.className = 'rss-manage-feed-info';

      const title = document.createElement('h3');
      title.textContent = feed.name || 'Untitled Feed';
      info.appendChild(title);

      const url = document.createElement('p');
      url.className = 'rss-manage-feed-url';
      url.textContent = feed.url;
      info.appendChild(url);

      const stats = document.createElement('p');
      stats.className = 'rss-manage-feed-stats';
      const unreadCount = feed.articles.filter((a) => !a.read).length;
      stats.textContent = `${feed.articles.length} articles (${unreadCount} unread)`;
      info.appendChild(stats);

      if (feed.lastFetchEndTime) {
        const lastUpdate = document.createElement('p');
        lastUpdate.className = 'rss-manage-feed-last-update';
        lastUpdate.textContent = `Last updated: ${feed.lastFetchEndTime.toLocaleString()}`;
        info.appendChild(lastUpdate);
      }

      item.appendChild(info);

      const actions = document.createElement('div');
      actions.className = 'rss-manage-feed-actions';

      const refreshButton = document.createElement('button');
      refreshButton.textContent = 'Refresh';
      refreshButton.addEventListener('click', async () => {
        await this.refreshSingleFeed(feed.feedID);
        await reloadFeeds();
      });
      actions.appendChild(refreshButton);

      const deleteButton = document.createElement('button');
      deleteButton.className = 'rss-button-danger';
      deleteButton.textContent = 'Delete';
      deleteButton.addEventListener('click', () => {
        this.confirmDeleteFeed(feed.feedID, async () => {
          await reloadFeeds();
        });
      });
      actions.appendChild(deleteButton);

      item.appendChild(actions);
      list.appendChild(item);
    }
  }

  /**
   * Open the Research Topics view.
   *
   * Research Topics are named groups of feeds scraped together; the view
   * lets the user create and delete topics, add and remove feeds, and
   * check the scrape status (article counts, last refresh) of each.
   *
   * @param {{focusCreate?: boolean}} [options] - focusCreate puts the
   *   cursor in the "new topic name" input, for the command-panel
   *   "New Research Topic" flow.
   * @returns {Promise<void>}
   */
  async openResearchTopicsModal({ focusCreate = false } = {}) {
    const modal = this.createModal('Research Topics', { fullPage: true });
    await this._refreshResearchTopicsBody(modal.body);
    if (focusCreate) {
      modal.body.querySelector('.rss-research-create-name')?.focus();
    }
  }

  /**
   * Reload research topics and feeds from the database and re-render the
   * Research Topics view body.
   *
   * @param {HTMLElement} body
   * @returns {Promise<void>}
   */
  async _refreshResearchTopicsBody(body) {
    try {
      const [topics, allFeeds, apiInfo] = await Promise.all([
        listResearchTopics(),
        loadAllFeeds(),
        this._loadResearchApiInfo(),
      ]);
      this.renderResearchTopicsBody(body, topics, allFeeds, apiInfo);
    } catch (error) {
      console.error('Failed to load research topics:', error);
      body.innerHTML = '';
      const message = document.createElement('p');
      message.className = 'rss-empty-state';
      message.textContent = `Failed to load research topics: ${error.message}`;
      body.appendChild(message);
    }
  }

  /**
   * Ask the Electron main process where the external watch API listens.
   *
   * Returns null outside Electron or when the API failed to start; the
   * view then simply hides the endpoint hints.
   *
   * @returns {Promise<{baseUrl: string|null, endpoints: Array}|null>}
   */
  async _loadResearchApiInfo() {
    try {
      if (!window.electron || typeof window.electron.getResearchApiInfo !== 'function') {
        return null;
      }
      return await window.electron.getResearchApiInfo();
    } catch (error) {
      console.error('Failed to load research API info:', error);
      return null;
    }
  }

  /**
   * Render the body of the Research Topics view.
   *
   * @param {HTMLElement} body
   * @param {Array<object>} topics - Topics with member feeds and status
   * @param {Array<object>} allFeeds - Every subscribed feed (for the picker)
   * @param {{baseUrl: string|null, endpoints: Array}|null} [apiInfo] - Watch API location
   * @returns {void}
   */
  renderResearchTopicsBody(body, topics, allFeeds, apiInfo = null) {
    body.innerHTML = '';

    const help = document.createElement('p');
    help.className = 'rss-modal-help';
    help.textContent = 'Research Topics group feeds that are scraped together. Create a topic, add feeds to it, and watch each topic\'s scrape status here.';
    body.appendChild(help);

    if (apiInfo?.baseUrl) {
      const apiLine = document.createElement('p');
      apiLine.className = 'rss-modal-help rss-research-api-info';
      apiLine.textContent = `Other applications can watch this data at ${apiInfo.baseUrl} (read-only localhost API).`;
      body.appendChild(apiLine);
    }

    // Create-topic form.
    const createForm = document.createElement('div');
    createForm.className = 'rss-research-create';

    const nameInput = document.createElement('input');
    nameInput.type = 'text';
    nameInput.className = 'rss-research-create-name';
    nameInput.placeholder = 'New research topic name…';
    nameInput.setAttribute('aria-label', 'New research topic name');
    createForm.appendChild(nameInput);

    const summaryInput = document.createElement('textarea');
    summaryInput.className = 'rss-research-create-summary';
    summaryInput.placeholder = 'Summary (what this topic tracks)…';
    summaryInput.setAttribute('aria-label', 'New research topic summary');
    summaryInput.rows = 2;
    createForm.appendChild(summaryInput);

    // Set while a create is in flight so a double-click cannot insert the
    // same topic twice before the re-render swaps the form out.
    let creating = false;

    /**
     * Create the topic from the current form values.
     *
     * Shared by the Create Topic button and the name input's Enter key.
     * Gives visible feedback for an empty name instead of silently doing
     * nothing, and ignores re-entrant submits while one is in flight.
     *
     * @returns {Promise<void>}
     */
    const submitCreate = async () => {
      if (creating) return;
      const name = nameInput.value.trim();
      if (!name) {
        // An empty name previously fell through silently, which read as
        // "the button does nothing". Flag the input and tell the user why.
        nameInput.setAttribute('aria-invalid', 'true');
        nameInput.classList.add('rss-research-create-name--invalid');
        nameInput.focus();
        this.showToast('Enter a name for the research topic first.', 'error');
        return;
      }
      nameInput.removeAttribute('aria-invalid');
      nameInput.classList.remove('rss-research-create-name--invalid');
      creating = true;
      createButton.disabled = true;
      try {
        await createResearchTopic(name, summaryInput.value.trim());
        await this._refreshResearchTopicsBody(body);
      } catch (error) {
        this.showToast(`Failed to create topic: ${error.message}`, 'error');
      } finally {
        creating = false;
        createButton.disabled = false;
      }
    };

    const createButton = document.createElement('button');
    createButton.className = 'rss-button-primary rss-research-create-button';
    createButton.textContent = 'Create Topic';
    createButton.addEventListener('click', submitCreate);

    nameInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') submitCreate();
    });

    // Typing clears the empty-name flag again.
    nameInput.addEventListener('input', () => {
      nameInput.removeAttribute('aria-invalid');
      nameInput.classList.remove('rss-research-create-name--invalid');
    });
    createForm.appendChild(createButton);

    body.appendChild(createForm);

    if (topics.length === 0) {
      const empty = document.createElement('p');
      empty.className = 'rss-empty-state rss-research-empty';
      empty.textContent = 'No research topics yet. Create one above.';
      body.appendChild(empty);
      return;
    }

    const list = document.createElement('div');
    list.className = 'rss-research-topic-list';

    for (const topic of topics) {
      list.appendChild(this._renderResearchTopic(topic, allFeeds, body, apiInfo));
    }

    body.appendChild(list);
  }

  /**
   * Render one research topic section: header with status, member feed
   * rows with remove buttons, and add-feed controls.
   *
   * @param {object} topic - Topic with member feeds and status
   * @param {Array<object>} allFeeds - Every subscribed feed (for the picker)
   * @param {HTMLElement} body - The view body, re-rendered after changes
   * @param {{baseUrl: string|null, endpoints: Array}|null} [apiInfo] - Watch API location
   * @returns {HTMLElement} The topic section element
   */
  _renderResearchTopic(topic, allFeeds, body, apiInfo = null) {
    const section = document.createElement('section');
    section.className = 'rss-research-topic';
    section.setAttribute('data-topic-id', topic.topicID);

    const header = document.createElement('div');
    header.className = 'rss-research-topic-header';

    const heading = document.createElement('h3');
    heading.textContent = topic.name;
    header.appendChild(heading);

    const idLabel = document.createElement('span');
    idLabel.className = 'rss-research-topic-id';
    idLabel.textContent = `#${topic.topicID}`;
    idLabel.title = 'Topic id';
    header.appendChild(idLabel);

    const headerActions = document.createElement('div');
    headerActions.className = 'rss-research-topic-actions';

    // View the topic's articles as a standard feed.
    const viewButton = document.createElement('button');
    viewButton.className = 'rss-research-topic-view';
    viewButton.textContent = 'View Articles';
    viewButton.title = 'Show this topic\'s articles as a feed';
    viewButton.addEventListener('click', () => this.openResearchTopicView(topic.topicID));
    headerActions.appendChild(viewButton);

    // Clear Articles: wipe the topic's articles from the database while
    // remembering what was scraped, so refreshes do not re-download
    // them. Two-step confirm keeps the topic view open.
    const clearButton = document.createElement('button');
    clearButton.className = 'rss-research-topic-clear';
    clearButton.textContent = 'Clear Articles';
    clearButton.title = 'Remove this topic\'s articles from the database (scraped items are remembered and will not be re-downloaded)';
    clearButton.addEventListener('click', async () => {
      if (clearButton.dataset.armed !== 'true') {
        clearButton.dataset.armed = 'true';
        clearButton.textContent = 'Confirm Clear';
        return;
      }
      try {
        const clearedCount = await clearResearchTopicArticles(topic.topicID);
        this.showToast(`Cleared ${clearedCount} article${clearedCount === 1 ? '' : 's'}`);
        await this.refreshFeeds();
        await this._refreshResearchTopicsBody(body);
      } catch (error) {
        this.showToast(`Failed to clear articles: ${error.message}`, 'error');
      }
    });
    headerActions.appendChild(clearButton);

    // Two-step delete: the first click arms the button, the second
    // confirms. Inline confirmation keeps the topic view open, unlike
    // the confirm-modal flow used by Manage Feeds.
    const deleteButton = document.createElement('button');
    deleteButton.className = 'rss-button-danger rss-research-topic-delete';
    deleteButton.textContent = 'Delete Topic';
    deleteButton.addEventListener('click', async () => {
      if (deleteButton.dataset.armed !== 'true') {
        deleteButton.dataset.armed = 'true';
        deleteButton.textContent = 'Confirm Delete';
        return;
      }
      try {
        await deleteResearchTopic(topic.topicID);
        await this._refreshResearchTopicsBody(body);
      } catch (error) {
        this.showToast(`Failed to delete topic: ${error.message}`, 'error');
      }
    });
    headerActions.appendChild(deleteButton);

    header.appendChild(headerActions);
    section.appendChild(header);

    section.appendChild(this._renderResearchTopicSummary(topic, body));

    const feedList = document.createElement('ul');
    feedList.className = 'rss-research-feed-list';

    if (topic.feeds.length === 0) {
      const empty = document.createElement('li');
      empty.className = 'rss-research-feed-empty';
      empty.textContent = 'No feeds in this topic yet.';
      feedList.appendChild(empty);
    }

    for (const feed of topic.feeds) {
      feedList.appendChild(this._renderResearchTopicFeed(topic, feed, body, apiInfo));
    }

    section.appendChild(feedList);

    // The endpoint other applications watch for this topic's articles.
    if (apiInfo?.baseUrl) {
      const apiLine = document.createElement('p');
      apiLine.className = 'rss-research-topic-api';
      apiLine.textContent = `Watch API: GET ${apiInfo.baseUrl}/api/research-topics/${topic.topicID}/articles`;
      section.appendChild(apiLine);
    }

    section.appendChild(this._renderResearchTopicAddControls(topic, allFeeds, body));

    return section;
  }

  /**
   * Render a topic's summary block: the summary text (or an empty-state
   * hint) with an Edit toggle that swaps in a textarea and Save/Cancel
   * buttons for inline editing.
   *
   * @param {object} topic - Topic with a summary field
   * @param {HTMLElement} body - The view body, re-rendered after changes
   * @returns {HTMLElement} The summary container element
   */
  _renderResearchTopicSummary(topic, body) {
    const container = document.createElement('div');
    container.className = 'rss-research-topic-summary';

    const text = document.createElement('p');
    text.className = 'rss-research-topic-summary-text';
    text.textContent = topic.summary || 'No summary yet.';
    container.appendChild(text);

    const editButton = document.createElement('button');
    editButton.className = 'rss-research-topic-summary-edit';
    editButton.textContent = 'Edit';
    editButton.title = 'Edit this topic\'s summary';
    container.appendChild(editButton);

    editButton.addEventListener('click', () => {
      container.innerHTML = '';

      const input = document.createElement('textarea');
      input.className = 'rss-research-topic-summary-input';
      input.rows = 2;
      input.value = topic.summary || '';
      input.setAttribute('aria-label', `Summary for ${topic.name}`);
      container.appendChild(input);

      const actions = document.createElement('div');
      actions.className = 'rss-research-topic-summary-actions';

      const saveButton = document.createElement('button');
      saveButton.className = 'rss-button-primary';
      saveButton.textContent = 'Save';
      saveButton.addEventListener('click', async () => {
        try {
          await updateResearchTopic(topic.topicID, { summary: input.value.trim() });
          await this._refreshResearchTopicsBody(body);
        } catch (error) {
          this.showToast(`Failed to save summary: ${error.message}`, 'error');
        }
      });
      actions.appendChild(saveButton);

      const cancelButton = document.createElement('button');
      cancelButton.textContent = 'Cancel';
      cancelButton.addEventListener('click', () => this._refreshResearchTopicsBody(body));
      actions.appendChild(cancelButton);

      container.appendChild(actions);
      input.focus();
    });

    return container;
  }

  /**
   * Render one member feed row: name, URL, scrape status, remove button.
   *
   * @param {object} topic
   * @param {object} feed - Member feed with article/unread counts
   * @param {HTMLElement} body - The view body, re-rendered after changes
   * @param {{baseUrl: string|null, endpoints: Array}|null} [apiInfo] - Watch API location
   * @returns {HTMLElement} The feed row element
   */
  _renderResearchTopicFeed(topic, feed, body, apiInfo = null) {
    const item = document.createElement('li');
    item.className = 'rss-research-feed-item';
    item.setAttribute('data-feed-id', feed.feedID);

    const info = document.createElement('div');
    info.className = 'rss-research-feed-info';

    const name = document.createElement('span');
    name.className = 'rss-research-feed-name';
    name.textContent = feed.name || 'Untitled Feed';
    info.appendChild(name);

    const url = document.createElement('span');
    url.className = 'rss-research-feed-url';
    url.textContent = feed.url;
    info.appendChild(url);

    const stats = document.createElement('span');
    stats.className = 'rss-research-feed-stats';
    const statsParts = [`${feed.unreadCount}/${feed.articleCount} unread`];
    if (feed.lastFetchEndTime) {
      statsParts.push(`updated ${feed.lastFetchEndTime.toLocaleString()}`);
    } else {
      statsParts.push('never refreshed');
    }
    stats.textContent = statsParts.join(' · ');
    if (!feed.lastFetchSuccessful) {
      stats.classList.add('rss-research-feed-stats--error');
      stats.title = 'The last fetch of this feed failed';
    }
    info.appendChild(stats);

    // The endpoint other applications watch for this feed's articles.
    if (apiInfo?.baseUrl) {
      const apiLine = document.createElement('span');
      apiLine.className = 'rss-research-feed-api';
      apiLine.textContent = `GET ${apiInfo.baseUrl}/api/feeds/${feed.feedID}/articles`;
      info.appendChild(apiLine);
    }

    item.appendChild(info);

    const removeButton = document.createElement('button');
    removeButton.className = 'rss-research-feed-remove';
    removeButton.textContent = 'Remove';
    removeButton.title = 'Remove this feed from the topic (the feed itself stays subscribed)';
    removeButton.addEventListener('click', async () => {
      try {
        await removeFeedFromResearchTopic(topic.topicID, feed.feedID);
        await this._refreshResearchTopicsBody(body);
      } catch (error) {
        this.showToast(`Failed to remove feed: ${error.message}`, 'error');
      }
    });
    item.appendChild(removeButton);

    return item;
  }

  /**
   * Render the add-feed controls for a topic: a picker of subscribed
   * feeds not yet in the topic, plus an "add by URL" input that
   * subscribes (with discovery) and links the feed in one step.
   *
   * @param {object} topic
   * @param {Array<object>} allFeeds - Every subscribed feed
   * @param {HTMLElement} body - The view body, re-rendered after changes
   * @returns {HTMLElement} The controls container
   */
  _renderResearchTopicAddControls(topic, allFeeds, body) {
    const controls = document.createElement('div');
    controls.className = 'rss-research-add-feed';

    const memberIDs = new Set(topic.feeds.map((feed) => feed.feedID));
    const candidates = allFeeds
      .filter((feed) => !memberIDs.has(feed.feedID))
      .sort((a, b) => (a.name || 'Untitled Feed').localeCompare(b.name || 'Untitled Feed'));

    const select = document.createElement('select');
    select.className = 'rss-research-feed-select';
    select.setAttribute('aria-label', `Add a subscribed feed to ${topic.name}`);

    const placeholder = document.createElement('option');
    placeholder.value = '';
    placeholder.textContent = 'Choose a subscribed feed…';
    select.appendChild(placeholder);

    for (const feed of candidates) {
      const option = document.createElement('option');
      option.value = feed.feedID;
      option.textContent = feed.name || 'Untitled Feed';
      select.appendChild(option);
    }
    controls.appendChild(select);

    const addButton = document.createElement('button');
    addButton.textContent = 'Add Feed';
    addButton.disabled = candidates.length === 0;
    addButton.addEventListener('click', async () => {
      const feedID = select.value;
      if (!feedID) return;
      try {
        await addFeedToResearchTopic(topic.topicID, feedID);
        await this._refreshResearchTopicsBody(body);
      } catch (error) {
        this.showToast(`Failed to add feed: ${error.message}`, 'error');
      }
    });
    controls.appendChild(addButton);

    const urlInput = document.createElement('input');
    urlInput.type = 'url';
    urlInput.className = 'rss-research-add-url';
    urlInput.placeholder = '…or add a new feed by URL';
    urlInput.setAttribute('aria-label', `Add a new feed by URL to ${topic.name}`);
    urlInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') urlAddButton.click();
    });
    controls.appendChild(urlInput);

    const urlAddButton = document.createElement('button');
    urlAddButton.className = 'rss-research-add-url-button';
    urlAddButton.textContent = 'Add by URL';
    urlAddButton.addEventListener('click', async () => {
      const url = urlInput.value.trim();
      if (!url) return;
      urlAddButton.disabled = true;
      urlAddButton.textContent = 'Adding…';
      try {
        const feed = await ensureFeedSubscribed(url);
        if (!feed) {
          this.showToast('No RSS feeds found. Try a direct feed URL.', 'error');
          return;
        }
        await addFeedToResearchTopic(topic.topicID, feed.feedID);
        await this.refreshFeeds();
        await this._refreshResearchTopicsBody(body);
      } catch (error) {
        this.showToast(`Failed to add feed: ${error.message}`, 'error');
      } finally {
        urlAddButton.disabled = false;
        urlAddButton.textContent = 'Add by URL';
      }
    });
    controls.appendChild(urlAddButton);

    return controls;
  }

  /**
   * Open the Settings modal.
   *
   * @returns {void}
   */
  openSettingsModal() {
    const modal = this.createModal('Settings', { fullPage: true });

    const form = document.createElement('div');
    form.className = 'rss-settings-form';

    const maxLabel = document.createElement('label');
    maxLabel.textContent = 'Max articles per feed';
    form.appendChild(maxLabel);

    const maxInput = document.createElement('input');
    maxInput.type = 'number';
    maxInput.min = '10';
    maxInput.max = '200';
    maxInput.step = '10';
    maxInput.value = String(this.settings.maxArticlesPerFeed);
    form.appendChild(maxInput);

    const refreshLabel = document.createElement('label');
    refreshLabel.textContent = 'Auto-refresh interval (minutes)';
    form.appendChild(refreshLabel);

    const refreshInput = document.createElement('input');
    refreshInput.type = 'number';
    refreshInput.className = 'rss-refresh-interval-input';
    refreshInput.min = String(REFRESH_INTERVAL_BOUNDS.min);
    refreshInput.max = String(REFRESH_INTERVAL_BOUNDS.max);
    refreshInput.step = '1';
    refreshInput.value = String(this.settings.refreshInterval ?? DEFAULT_SETTINGS.refreshInterval);
    form.appendChild(refreshInput);

    const refreshHelp = document.createElement('p');
    refreshHelp.className = 'rss-modal-help';
    refreshHelp.textContent = 'Set to 0 to disable automatic refresh. Maximum is 1440 minutes (1 day).';
    form.appendChild(refreshHelp);

    const concurrencyLabel = document.createElement('label');
    concurrencyLabel.textContent = 'Concurrent feed fetches';
    form.appendChild(concurrencyLabel);

    const concurrencyInput = document.createElement('input');
    concurrencyInput.type = 'number';
    concurrencyInput.className = 'rss-refresh-concurrency-input';
    concurrencyInput.min = String(REFRESH_CONCURRENCY_BOUNDS.min);
    concurrencyInput.max = String(REFRESH_CONCURRENCY_BOUNDS.max);
    concurrencyInput.step = '1';
    concurrencyInput.value = String(
      this.settings.refreshConcurrency ?? DEFAULT_SETTINGS.refreshConcurrency
    );
    form.appendChild(concurrencyInput);

    const concurrencyHelp = document.createElement('p');
    concurrencyHelp.className = 'rss-modal-help';
    concurrencyHelp.textContent = `How many feeds to fetch at once, from ${REFRESH_CONCURRENCY_BOUNDS.min} to ${REFRESH_CONCURRENCY_BOUNDS.max}. Higher is faster; lower is gentler on slow networks.`;
    form.appendChild(concurrencyHelp);

    // YouTube downloads run yt-dlp in the Electron main process; when
    // YouTube demands sign-in ("confirm you're not a bot"), cookies from
    // the user's browser or a cookies.txt file authenticate it. Must stay
    // in sync with COOKIE_BROWSER_ALLOWLIST in electron/youtube-download.js,
    // which validates the value on the other side of the IPC bridge.
    let pendingCookieConfig = {};
    if (window.electron?.getYoutubeCookieConfig) {
      const cookieLabel = document.createElement('label');
      cookieLabel.textContent = 'YouTube downloads: sign-in cookies';
      form.appendChild(cookieLabel);

      const cookieSelect = document.createElement('select');
      cookieSelect.className = 'rss-youtube-cookies-select';
      const cookieOptions = [
        ['none', 'None'],
        ['safari', 'Safari'],
        ['chrome', 'Chrome'],
        ['chromium', 'Chromium'],
        ['firefox', 'Firefox'],
        ['edge', 'Edge'],
        ['brave', 'Brave'],
        ['opera', 'Opera'],
        ['vivaldi', 'Vivaldi'],
        ['whale', 'Whale'],
        ['file', 'cookies.txt file…'],
      ];
      for (const [value, label] of cookieOptions) {
        const option = document.createElement('option');
        option.value = value;
        option.textContent = label;
        cookieSelect.appendChild(option);
      }
      form.appendChild(cookieSelect);

      const cookieFileButton = document.createElement('button');
      cookieFileButton.className = 'rss-youtube-cookies-file-button';
      cookieFileButton.textContent = 'Choose cookies.txt…';
      cookieFileButton.hidden = true;
      cookieFileButton.addEventListener('click', async () => {
        try {
          const chosen = await window.electron.chooseYoutubeCookiesFile();
          if (chosen) {
            pendingCookieConfig = { cookiesFile: chosen };
            cookieFileButton.textContent = `cookies.txt: ${chosen.split('/').pop()}`;
          }
        } catch (error) {
          this.showToast(`Could not open the file picker: ${error.message}`, 'error');
        }
      });
      form.appendChild(cookieFileButton);

      const applyCookieConfigToControls = (config) => {
        pendingCookieConfig = config || {};
        if (config?.cookiesFromBrowser) {
          cookieSelect.value = config.cookiesFromBrowser;
          cookieFileButton.hidden = true;
        } else if (config?.cookiesFile) {
          cookieSelect.value = 'file';
          cookieFileButton.hidden = false;
          cookieFileButton.textContent = `cookies.txt: ${config.cookiesFile.split('/').pop()}`;
        } else {
          cookieSelect.value = 'none';
          cookieFileButton.hidden = true;
        }
      };
      window.electron
        .getYoutubeCookieConfig()
        .then(applyCookieConfigToControls)
        .catch(() => applyCookieConfigToControls({}));

      cookieSelect.addEventListener('change', () => {
        if (cookieSelect.value === 'none') {
          pendingCookieConfig = {};
          cookieFileButton.hidden = true;
        } else if (cookieSelect.value === 'file') {
          // Keep any previously chosen path; the button picks a new one.
          cookieFileButton.hidden = false;
          if (!pendingCookieConfig.cookiesFile) {
            cookieFileButton.textContent = 'Choose cookies.txt…';
          }
        } else {
          pendingCookieConfig = { cookiesFromBrowser: cookieSelect.value };
          cookieFileButton.hidden = true;
        }
      });

      const cookieHelp = document.createElement('p');
      cookieHelp.className = 'rss-modal-help';
      cookieHelp.textContent =
        'If a download fails with "Sign in to confirm you\'re not a bot", pick the browser you use on YouTube here. macOS may ask once for Keychain access when reading Chrome cookies.';
      form.appendChild(cookieHelp);
    }

    const folderLabel = document.createElement('label');
    folderLabel.textContent = 'Sources folder name';
    form.appendChild(folderLabel);

    const folderInput = document.createElement('input');
    folderInput.type = 'text';
    folderInput.value = this.settings.sourcesFolder;
    form.appendChild(folderInput);

    const unreadLabel = document.createElement('label');
    unreadLabel.className = 'rss-checkbox-label';

    const unreadCheckbox = document.createElement('input');
    unreadCheckbox.type = 'checkbox';
    unreadCheckbox.checked = this.settings.showUnreadOnly;
    unreadLabel.appendChild(unreadCheckbox);

    const unreadText = document.createElement('span');
    unreadText.textContent = 'Show unread articles only';
    unreadLabel.appendChild(unreadText);
    form.appendChild(unreadLabel);

    const themeLabel = document.createElement('label');
    themeLabel.textContent = 'Custom theme CSS';
    form.appendChild(themeLabel);

    const themeStatus = document.createElement('p');
    themeStatus.className = 'rss-modal-help';
    themeStatus.textContent = isFileSystemAccessSupported()
      ? 'Edit CSS below, or use Download / Upload to save and load theme.css files.'
      : 'Edit CSS below to customize the theme. File pickers are unavailable in this browser.';
    form.appendChild(themeStatus);

    const themeTextarea = document.createElement('textarea');
    themeTextarea.className = 'rss-theme-textarea';
    themeTextarea.rows = 12;
    themeTextarea.placeholder = '/* Paste or type theme CSS here */';
    themeTextarea.value = this.settings.theme || '';
    form.appendChild(themeTextarea);

    const themeButtons = document.createElement('div');
    themeButtons.className = 'rss-modal-buttons rss-theme-buttons';

    const downloadThemeButton = document.createElement('button');
    downloadThemeButton.textContent = 'Download theme.css';
    downloadThemeButton.addEventListener('click', async () => {
      try {
        const css = themeTextarea.value;
        const name = await saveCSSToDisk('theme.css', css);
        this.showToast(`Saved ${name}`);
      } catch (error) {
        if (isUserCancellation(error)) return;
        this.showToast(`Download failed: ${error.message}`, 'error');
      }
    });
    themeButtons.appendChild(downloadThemeButton);

    const uploadThemeButton = document.createElement('button');
    uploadThemeButton.textContent = 'Upload theme.css';
    uploadThemeButton.addEventListener('click', async () => {
      try {
        const { name, text } = await pickCSSTextFileFromDisk();
        themeTextarea.value = text;
        this.showToast(`Loaded ${name}`);
      } catch (error) {
        if (isUserCancellation(error)) return;
        this.showToast(`Upload failed: ${error.message}`, 'error');
      }
    });
    themeButtons.appendChild(uploadThemeButton);

    const resetThemeButton = document.createElement('button');
    resetThemeButton.className = 'rss-button-danger';
    resetThemeButton.textContent = 'Reset Theme';
    resetThemeButton.addEventListener('click', () => {
      themeTextarea.value = '';
      this.showToast('Theme reset to default — save to apply');
    });
    themeButtons.appendChild(resetThemeButton);

    form.appendChild(themeButtons);

    modal.body.appendChild(form);

    const buttonContainer = document.createElement('div');
    buttonContainer.className = 'rss-modal-buttons';

    const saveButton = document.createElement('button');
    saveButton.className = 'rss-button-primary';
    saveButton.textContent = 'Save';
    saveButton.addEventListener('click', async () => {
      this.settings.maxArticlesPerFeed = parseInt(maxInput.value, 10) || DEFAULT_SETTINGS.maxArticlesPerFeed;
      this.settings.sourcesFolder = folderInput.value.trim() || DEFAULT_SETTINGS.sourcesFolder;
      this.settings.showUnreadOnly = unreadCheckbox.checked;
      this.settings.theme = themeTextarea.value;

      const rawRefreshInterval = parseInt(refreshInput.value, 10);
      this.settings.refreshInterval = Number.isFinite(rawRefreshInterval)
        ? Math.max(REFRESH_INTERVAL_BOUNDS.min, Math.min(REFRESH_INTERVAL_BOUNDS.max, rawRefreshInterval))
        : DEFAULT_SETTINGS.refreshInterval;

      const rawConcurrency = parseInt(concurrencyInput.value, 10);
      this.settings.refreshConcurrency = Number.isFinite(rawConcurrency)
        ? Math.max(REFRESH_CONCURRENCY_BOUNDS.min, Math.min(REFRESH_CONCURRENCY_BOUNDS.max, rawConcurrency))
        : DEFAULT_SETTINGS.refreshConcurrency;

      try {
        await saveSettings(this.settings);
        this.applyTheme();
        this._startAutoRefresh();
        if (window.electron?.setYoutubeCookieConfig) {
          try {
            await window.electron.setYoutubeCookieConfig(pendingCookieConfig);
          } catch (cookieError) {
            this.showToast(`YouTube cookie settings rejected: ${cookieError.message}`, 'error');
          }
        }
        this.showToast('Settings saved');
        this.closeModal();
        this.renderFeeds();
      } catch (error) {
        this.showToast(`Failed to save settings: ${error.message}`, 'error');
      }
    });
    buttonContainer.appendChild(saveButton);

    const cancelButton = document.createElement('button');
    cancelButton.textContent = 'Cancel';
    cancelButton.addEventListener('click', () => this.closeModal());
    buttonContainer.appendChild(cancelButton);

    modal.body.appendChild(buttonContainer);
  }

  /**
   * Apply the user's custom theme CSS to the document.
   *
   * Inserts or updates a <style> element in the document head. An empty
   * theme removes the element and restores the default look.
   *
   * @returns {void}
   */
  applyTheme() {
    const css = this.settings.theme || '';
    let styleElement = document.getElementById(THEME_STYLE_ID);

    if (!css.trim()) {
      if (styleElement) {
        styleElement.remove();
      }
      return;
    }

    if (!styleElement) {
      styleElement = document.createElement('style');
      styleElement.id = THEME_STYLE_ID;
      document.head.appendChild(styleElement);
    }

    styleElement.textContent = css;
  }

  /**
   * Create a modal overlay and return the body element.
   *
   * @param {string} title
   * @param {object} [options]
   * @param {boolean} [options.fullPage=false]
   * @returns {{overlay: HTMLElement, body: HTMLElement}}
   */
  createModal(title, options = {}) {
    this._closeFind();

    // Regular modals stack on top of article viewers so a user can add a
    // feed without losing the article they were reading. Other regular
    // modals are replaced so only one small dialog is open at a time.
    if (this.activeModal && this._isArticleViewerModal(this.activeModal)) {
      this._articleViewerOverlay = this.activeModal;
    } else {
      this.closeModal();
      this._articleViewerOverlay = null;
    }

    const overlay = document.createElement('div');
    overlay.className = options.fullPage
      ? 'rss-modal-overlay rss-modal-overlay--full'
      : 'rss-modal-overlay';

    const dialog = document.createElement('div');
    dialog.className = options.fullPage
      ? 'rss-modal-dialog rss-modal-dialog--full'
      : 'rss-modal-dialog';

    const header = document.createElement('div');
    header.className = 'rss-modal-header';

    const heading = document.createElement('h2');
    heading.textContent = title;
    header.appendChild(heading);

    const closeButton = document.createElement('button');
    closeButton.className = 'rss-modal-close';
    closeButton.textContent = '×';
    closeButton.addEventListener('click', () => this.closeModal());
    header.appendChild(closeButton);

    dialog.appendChild(header);

    const body = document.createElement('div');
    body.className = 'rss-modal-body';
    dialog.appendChild(body);

    overlay.appendChild(dialog);
    this.appendChild(overlay);

    this.activeModal = overlay;
    this.lockBackgroundScroll();
    return { overlay, body };
  }

  /**
   * Close the active modal.
   *
   * @returns {void}
   */
  closeModal() {
    if (!this.activeModal) {
      return;
    }

    const overlay = this.activeModal;
    const wasArticleViewer = this._isArticleViewerModal(overlay);

    // Write the final Read Later scroll position before the body goes
    // away (the removal itself fires no last scroll event).
    if (overlay._readLaterScrollFlush) {
      overlay._readLaterScrollFlush();
      overlay._readLaterScrollFlush = null;
    }
    if (overlay._readLaterScrollCleanup) {
      overlay._readLaterScrollCleanup();
    }

    // Release any embedded YouTube player before removing the overlay.
    if (overlay._youtubePlayer && typeof overlay._youtubePlayer.destroy === 'function') {
      try {
        overlay._youtubePlayer.destroy();
      } catch (error) {
        console.error('Failed to destroy YouTube player:', error);
      }
      overlay._youtubePlayer = null;
    }

    // Stop the video-chrome auto-hide timer and listener so neither can
    // fire after the viewer is gone.
    if (overlay._videoChromeCleanup) {
      overlay._videoChromeCleanup();
      overlay._videoChromeCleanup = null;
    }

    // Write the final playback position of an embedded downloaded video
    // before its element is removed.
    if (overlay._videoPositionFlush) {
      overlay._videoPositionFlush();
      overlay._videoPositionFlush = null;
    }

    // Stop every media element playing inside the overlay (the embedded
    // downloaded video, the podcast audio player). Removing the overlay
    // from the DOM is not enough on every platform: detached media
    // elements can keep playing until they are garbage collected, which
    // let audio keep running after the viewer was closed and doubled up
    // with the playback of the next video. Stopping explicitly makes
    // the close deterministic.
    stopMediaPlayback(overlay);
    this._forgetOverlayVideoPlayers(overlay);

    // A Play All chain lives only as long as its video viewer: closing
    // the viewer stops the chain. An auto-advance restores the state
    // right after closing the outgoing video (see _advancePlayAll).
    if (overlay.classList.contains('rss-article-viewer-overlay--video')) {
      this._stopPlayAll();
    }

    // Release the original-page embed and extracted body so the renderer
    // can reclaim the browsing context and large article objects.
    if (overlay._originalFrame) {
      // A webview is torn down with its element (and attaching one for
      // about:blank is refused by the main process), so only iframes
      // need the explicit release navigation.
      if (overlay._originalFrame.tagName !== 'WEBVIEW') {
        overlay._originalFrame.removeAttribute('src');
        overlay._originalFrame.src = 'about:blank';
      }
      overlay._originalFrame = null;
    }
    overlay._originalFrameContainer = null;

    if (overlay._articleBody) {
      overlay._articleBody.innerHTML = '';
      overlay._articleBody = null;
    }

    overlay.remove();

    if (wasArticleViewer) {
      this._articleViewerOverlay = null;
      this.activeModal = null;
    } else if (this._articleViewerOverlay) {
      this.activeModal = this._articleViewerOverlay;
      this._articleViewerOverlay = null;
    } else {
      this.activeModal = null;
    }

    this.unlockBackgroundScroll();

    if (wasArticleViewer && this._findBar?.classList.contains('rss-find-bar--visible')) {
      this._runFind({ selectFirst: true });
    }
  }

  /**
   * Lock the page body so only the active modal/article viewer scrolls.
   *
   * @returns {void}
   */
  lockBackgroundScroll() {
    if (this._scrollLockCount === 0) {
      this._previousBodyOverflow = document.body.style.overflow;
      this._previousHtmlOverflow = document.documentElement.style.overflow;
      document.body.style.overflow = 'hidden';
      document.documentElement.style.overflow = 'hidden';
    }
    this._scrollLockCount += 1;
  }

  /**
   * Restore page body scrolling once the last lock is released.
   *
   * @returns {void}
   */
  unlockBackgroundScroll() {
    if (this._scrollLockCount <= 0) {
      return;
    }
    this._scrollLockCount -= 1;
    if (this._scrollLockCount === 0) {
      document.body.style.overflow = this._previousBodyOverflow;
      document.documentElement.style.overflow = this._previousHtmlOverflow;
    }
  }

  /**
   * Start the automatic refresh loop and listen for visibility changes.
   *
   * Safe to call repeatedly: it resets any pending timer first.
   *
   * @returns {void}
   */
  _startAutoRefresh() {
    this._stopAutoRefresh();

    if (!this._visibilityHandler) {
      this._visibilityHandler = () => this._handleVisibilityChange();
      document.addEventListener('visibilitychange', this._visibilityHandler);
    }

    this._scheduleAutoRefresh();
  }

  /**
   * Clear the pending auto-refresh timer.
   *
   * @returns {void}
   */
  _stopAutoRefresh() {
    if (this._refreshTimer) {
      clearTimeout(this._refreshTimer);
      this._refreshTimer = null;
    }
  }

  /**
   * Schedule the next automatic refresh based on the configured interval.
   *
   * The interval acts as a pause that starts when the previous refresh
   * finished (_lastRefreshAt is set on completion), so a refresh that
   * runs long never gets the next fetch started at its heels. Any pending
   * timer is cleared first: refresh completion, the auto-refresh finally,
   * and the visibility handler can all schedule, and without the clear
   * the overwritten handles keep firing as duplicate ticks — which is
   * what stacked up "Refresh already in progress" toasts on an idle,
   * unfocused app.
   *
   * If the interval is set to 0, auto-refresh is disabled. The delay is
   * computed from the last refresh time so a refresh that happens early
   * (manual or on visibility change) does not cause a burst of updates.
   *
   * @returns {void}
   */
  _scheduleAutoRefresh() {
    const intervalMinutes = Number(this.settings?.refreshInterval ?? DEFAULT_SETTINGS.refreshInterval);
    if (intervalMinutes <= 0 || !Number.isFinite(intervalMinutes)) {
      return;
    }

    // Do not schedule refresh work while the app is hidden/minimized.
    // A visibilitychange handler will catch up when the user returns.
    if (document.visibilityState === 'hidden') {
      return;
    }

    this._stopAutoRefresh();

    const intervalMs = intervalMinutes * 60 * 1000;
    const elapsed = Date.now() - this._lastRefreshAt;
    const delay = Math.max(0, intervalMs - elapsed);

    this._refreshTimer = setTimeout(() => this._runAutoRefresh(), delay);
  }

  /**
   * Perform an automatic refresh.
   *
   * Runs even when the page is hidden so feeds stay current in the
   * background (Electron keeps this window's timers running). A tick that
   * lands while a refresh is still running is skipped silently: long
   * feeds can take longer than the interval, and the running refresh's
   * completion schedules the next pause — toasting and re-fetching there
   * is what flooded idle sessions with "Refresh already in progress"
   * toasts and repeated back-to-back fetches.
   *
   * @async
   * @returns {Promise<void>}
   */
  async _runAutoRefresh() {
    this._refreshTimer = null;

    if (this.isRefreshing) {
      // The running refresh reschedules on completion; this fallback keeps
      // the loop alive if that refresh ends in its error path, which does
      // not schedule.
      this._lastRefreshAt = Date.now();
      this._scheduleAutoRefresh();
      return;
    }

    try {
      await this.handleRefreshAll();
    } catch (error) {
      console.error('Auto-refresh failed:', error);
    } finally {
      this._lastRefreshAt = Date.now();
      this._scheduleAutoRefresh();
    }
  }

  /**
   * React to the page becoming visible again.
   *
   * Auto-refresh keeps running while the page is hidden, but if a refresh
   * fell overdue anyway, catch up immediately so the user sees current
   * data. Otherwise, just reload the view from the database in case a
   * previous refresh completed while the DOM was stale.
   *
   * @returns {void}
   */
  _handleVisibilityChange() {
    if (document.visibilityState === 'hidden') {
      // Stop any pending refresh so the app does not churn while idle.
      this._stopAutoRefresh();
      return;
    }

    const intervalMinutes = Number(this.settings?.refreshInterval ?? DEFAULT_SETTINGS.refreshInterval);
    const intervalMs = intervalMinutes * 60 * 1000;
    const isDue = intervalMinutes > 0 && Date.now() - this._lastRefreshAt >= intervalMs;

    // A refresh may still be running when we return (a long fetch can
    // outlive a quick hide); skip quietly rather than toasting "already
    // in progress" — the running refresh's completion schedules the next
    // pause.
    if (isDue && !this.isRefreshing) {
      this.handleRefreshAll();
    } else {
      this.refreshFeeds();
    }

    this._scheduleAutoRefresh();
  }

  /**
   * Wrap a promise in a timeout so a stalled network/database call cannot
   * leave the refresh button disabled forever.
   *
   * @param {Promise<T>} promise
   * @param {number} ms
   * @returns {Promise<T>}
   * @template T
   */
  _withTimeout(promise, ms) {
    return Promise.race([
      promise,
      new Promise((_, reject) => {
        setTimeout(() => reject(new Error('Refresh timed out')), ms);
      }),
    ]);
  }

  /**
   * Show the refresh progress toast from the central toast system.
   *
   * @param {number} total - Total number of feeds that will be fetched.
   * @returns {void}
   */
  _showRefreshProgress(total) {
    this._hideRefreshProgress();

    // Keep the counters here; all DOM lives in the central toast system.
    this._refreshProgress = {
      total: Math.max(1, total),
      current: 0,
    };
    this._refreshToast = showProgressToast(
      'feed-refresh',
      total === 1 ? 'Refreshing feed…' : 'Refreshing feeds…'
    );
    this._refreshToast.update(
      'Starting…',
      0
    );
  }

  /**
   * Update the refresh progress toast with the current feed and percent.
   *
   * @param {number} current - Number of feeds completed so far.
   * @param {string} feedName - Name (or URL) of the feed now being fetched.
   * @returns {void}
   */
  _updateRefreshProgress(current, feedName) {
    if (!this._refreshToast || !this._refreshProgress) {
      return;
    }

    this._refreshProgress.current = current;
    const pct = Math.round((current / this._refreshProgress.total) * 100);
    this._refreshToast.update(
      feedName ? `Fetching ${feedName}…` : 'Starting…',
      pct
    );
  }

  /**
   * Remove the refresh progress toast.
   *
   * @returns {void}
   */
  _hideRefreshProgress() {
    if (this._refreshToast) {
      this._refreshToast.remove();
      this._refreshToast = null;
    }
    this._refreshProgress = null;
  }

  /**
   * Replace a feed in the current list with its freshly fetched version and
   * re-render so the user sees updates as they arrive instead of all at once.
   *
   * Renders are coalesced to at most one per refresh interval: a burst of
   * feed completions must not rebuild the whole content area every
   * animation frame — that saturates the main thread and drops the user's
   * clicks on buttons whose DOM nodes are constantly replaced. The
   * completion path of the refresh always renders the final state.
   *
   * @param {object} updatedFeed
   * @returns {void}
   */
  _mergeUpdatedFeed(updatedFeed) {
    const index = this.feeds.findIndex((f) => f.feedID === updatedFeed.feedID);
    if (index >= 0) {
      this.feeds[index] = updatedFeed;
    } else {
      this.feeds.push(updatedFeed);
    }
    this._refreshMergeRender.schedule();
  }

  /**
   * Advance the progress bar after a feed has been fetched.
   *
   * @param {string} feedName
   * @returns {void}
   */
  _advanceRefreshProgress(feedName) {
    if (!this._refreshToast || !this._refreshProgress) {
      return;
    }

    this._refreshProgress.current += 1;
    const pct = Math.round((this._refreshProgress.current / this._refreshProgress.total) * 100);
    this._refreshToast.update(
      feedName ? `Fetched ${feedName}` : 'Working…',
      pct
    );
  }

  /**
   * Refresh all feeds.
   *
   * @async
   * @returns {Promise<void>}
   */
  async handleRefreshAll() {
    if (this.isRefreshing) {
      this.showToast('Refresh already in progress');
      return;
    }

    if (this.feeds.length === 0) {
      this.showToast('No feeds to refresh');
      return;
    }

    this.isRefreshing = true;
    this._showRefreshProgress(this.feeds.length);

    try {
      const results = await this._withTimeout(
        refreshAllFeeds(
          this.settings.maxArticlesPerFeed,
          (progress) => {
            this._updateRefreshProgress(
              progress.index,
              progress.feed.name || progress.feed.url
            );
          },
          (updatedFeed) => {
            this._mergeUpdatedFeed(updatedFeed);
            this._advanceRefreshProgress(updatedFeed.name || updatedFeed.url);
          },
          this.settings.refreshConcurrency ?? DEFAULT_SETTINGS.refreshConcurrency
        ),
        REFRESH_TIMEOUT_MS
      );
      const successCount = results.filter((r) => r.success).length;
      this.showToast(`Refreshed ${successCount}/${results.length} feeds`);
      this._cancelScheduledRender();
      await this.refreshFeeds();
      this._lastRefreshAt = Date.now();
      this._scheduleAutoRefresh();
    } catch (error) {
      this.showToast(`Refresh failed: ${error.message}`, 'error');
    } finally {
      this._hideRefreshProgress();
      this.isRefreshing = false;
    }

    // Re-render now that refreshing is false so any spinner shown for an
    // empty timeline is replaced by the final content or empty state.
    this.renderFeeds();
  }

  /**
   * Mark every unread article across all feeds as read.
   *
   * @returns {Promise<void>}
   */
  async handleMarkAllRead() {
    try {
      const count = await markAllArticlesAsRead();
      for (const feed of this.feeds) {
        for (const article of feed.articles) {
          article.read = true;
        }
      }
      this.showToast(`Marked ${count} article${count === 1 ? '' : 's'} as read`);
      this.renderFeeds();
    } catch (error) {
      this.showToast(`Failed to mark all read: ${error.message}`, 'error');
    }
  }

  /**
   * Refresh a single feed.
   *
   * @param {string} feedID
   * @returns {Promise<void>}
   */
  async refreshSingleFeed(feedID) {
    const feed = this.feeds.find((f) => f.feedID === feedID);
    const feedName = feed?.name || feed?.url || 'feed';

    this._showRefreshProgress(1);
    this._updateRefreshProgress(0, feedName);

    try {
      await this._withTimeout(
        refreshFeed(feedID, this.settings.maxArticlesPerFeed),
        REFRESH_TIMEOUT_MS
      );
      this.showToast('Feed refreshed');
      await this.refreshFeeds();
    } catch (error) {
      this.showToast(`Failed to refresh feed: ${error.message}`, 'error');
    } finally {
      this._hideRefreshProgress();
    }
  }

  /**
   * Confirm and delete a feed.
   *
   * @param {string} feedID
   * @param {Function} [onDeleted]
   * @returns {void}
   */
  confirmDeleteFeed(feedID, onDeleted) {
    const feed = this.feeds.find((f) => f.feedID === feedID);
    if (!feed) return;

    const modal = this.createModal('Delete Feed');

    const message = document.createElement('p');
    message.textContent = `Are you sure you want to delete "${feed.name || 'Untitled Feed'}"? This will remove the feed and all its articles.`;
    modal.body.appendChild(message);

    const buttonContainer = document.createElement('div');
    buttonContainer.className = 'rss-modal-buttons';

    const cancelButton = document.createElement('button');
    cancelButton.textContent = 'Cancel';
    cancelButton.addEventListener('click', () => this.closeModal());
    buttonContainer.appendChild(cancelButton);

    const deleteButton = document.createElement('button');
    deleteButton.className = 'rss-button-danger';
    deleteButton.textContent = 'Delete';
    deleteButton.addEventListener('click', async () => {
      try {
        await deleteFeed(feedID);
        this.showToast('Feed deleted');
        this.closeModal();
        await this.refreshFeeds();
        if (onDeleted) onDeleted();
      } catch (error) {
        this.showToast(`Failed to delete feed: ${error.message}`, 'error');
      }
    });
    buttonContainer.appendChild(deleteButton);

    modal.body.appendChild(buttonContainer);
  }

  /**
   * Mark an article as read.
   *
   * @param {string} feedID
   * @param {string} articleID
   * @returns {Promise<void>}
   */
  async markAsRead(feedID, articleID) {
    try {
      const article = this.findArticle(feedID, articleID);
      const wasRead = Boolean(article?.read);
      await markArticleAsRead(feedID, articleID);
      if (article) {
        article.read = true;
      }
      // Record the action so Ctrl/Cmd+Z can undo the most recent one.
      if (article && !wasRead) {
        this._lastMarkRead = { feedID, articleID };
      }
      this.renderFeeds();
      // Reading an article may empty the archive's unread badge.
      this._refreshReadLaterBadge();
    } catch (error) {
      console.error('Failed to mark article as read:', error);
    }
  }

  /**
   * Toggle an article's Read Later flag and update the UI.
   *
   * The flag is independent of read state: archiving an unread article
   * leaves it unread (it keeps counting in the main list and in the
   * archive's badge), and removing it never touches read state. The
   * clicked button's label follows the article's new state; in the Read
   * Later view removal simply drops the row via the re-render.
   *
   * @param {object} article - The article to flag
   * @param {object|null} feed - The article's feed (null for dangling rows)
   * @param {HTMLElement} [buttonElement] - The clicked button, if any
   * @returns {Promise<void>}
   */
  async _toggleReadLater(article, feed, buttonElement) {
    const feedID = feed?.feedID || article?.feedID || null;
    if (!feedID || !article?.articleID) {
      return;
    }

    const nextState = !article.readLater;
    try {
      await setArticleReadLater(feedID, article.articleID, nextState);
      article.readLater = nextState;
      // Unflagging erases the reading memory along with the archive
      // membership; flagging starts fresh from the top.
      await setArticleReadLaterScroll(feedID, article.articleID, null);
      if (nextState) {
        // Saving extracts the full article immediately in the background
        // and stores it, so the saved copy opens instantly and reads
        // offline. The promise is kept on the element so callers (and
        // tests) can wait for the copy to land.
        this._pendingOfflineSave = this._saveOfflineArticleCopy(article, feed);
      } else {
        // Un-saving removes the stored content immediately — archive
        // membership and its offline copy live and die together.
        await deleteOfflineArticleCopy(feedID, article.articleID);
      }
    } catch (error) {
      console.error('Failed to update Read Later flag:', error);
      this.showToast(`Could not update Read Later: ${error.message}`, 'error');
      return;
    }

    if (this.viewMode === 'read-later') {
      // Removal drops the row; the entry's cached copy is stale, so
      // re-query the archive rather than patching a single node.
      await this.renderReadLaterView();
      this._refreshReadLaterBadge();
      return;
    }

    if (buttonElement) {
      buttonElement.textContent = nextState ? 'Saved ✓' : 'Read Later';
    }
    this.showToast(nextState ? 'Saved for later' : 'Removed from Read Later');
    this._refreshReadLaterBadge();
  }

  /**
   * Extract and store a full offline copy of a saved article.
   *
   * Runs right after an article is saved to the Read Later archive: the
   * page is fetched and extracted immediately (not lazily on first open)
   * so the article reads offline and opens without waiting for the
   * network. Extraction runs in the background — a slow or failing site
   * never blocks the save toggle — and YouTube pages, social posts, and
   * podcast episodes are skipped (their viewers do not use generic
   * extraction).
   *
   * @param {object} article - The saved article
   * @param {object|null} feed - The article's feed (null for dangling rows)
   * @returns {Promise<boolean>} Whether an offline copy was stored
   */
  async _saveOfflineArticleCopy(article, feed) {
    const feedID = feed?.feedID || article?.feedID || null;
    if (!feedID || !article?.articleID || !article.url) {
      return false;
    }
    if (isYouTubeURL(article.url) || isYouTubeHostURL(article.url)
        || this.isSocialArticle(article) || isPodcastEpisode(article)) {
      return false;
    }

    const saved = await saveOfflineArticleCopy(feedID, article);
    if (saved) {
      this.showToast('Offline copy saved');
    }
    return saved;
  }

  /**
   * Load an article's stored offline copy, if one exists.
   *
   * Used by the article viewer to open saved articles from the copy
   * extracted at save time, and available to tests for asserting what is
   * (or is no longer) stored.
   *
   * @param {string|null} feedID
   * @param {string|null} articleID
   * @returns {Promise<{markdown: string, scrapedAt: string}|null>}
   */
  async _loadStoredArticleContent(feedID, articleID) {
    if (!feedID || !articleID) {
      return null;
    }
    try {
      return await loadOfflineArticleCopy(feedID, articleID);
    } catch (error) {
      console.error('Failed to load the stored article copy:', error);
      return null;
    }
  }

  /**
   * Confirm and delete an archived article for good.
   *
   * The Read Later archive's "Delete Article" action. Unlike removing
   * an article from the archive (which only clears the read_later
   * flag), this deletes the article row; the cleared_articles memory is
   * written first so the next refresh does not re-add it as new.
   *
   * @param {object} article - The archived article
   * @param {object} feed - The article's feed
   * @returns {void}
   */
  _confirmDeleteArticle(article, feed) {
    const feedID = feed?.feedID || article?.feedID || null;
    if (!feedID || !article?.articleID) {
      return;
    }

    const title = article.title || 'Untitled article';
    const modal = this.createModal('Delete Article');

    const message = document.createElement('p');
    message.textContent = `Delete "${title}" for good? The article and its saved content are removed; the feed may not offer it again.`;
    modal.body.appendChild(message);

    const buttonContainer = document.createElement('div');
    buttonContainer.className = 'rss-modal-buttons';

    const cancelButton = document.createElement('button');
    cancelButton.textContent = 'Cancel';
    cancelButton.addEventListener('click', () => this.closeModal());
    buttonContainer.appendChild(cancelButton);

    const deleteButton = document.createElement('button');
    deleteButton.className = 'rss-button-danger';
    deleteButton.textContent = 'Delete';
    deleteButton.addEventListener('click', () => {
      this.closeModal();
      this._deleteArticleFromList(article, feed);
    });
    buttonContainer.appendChild(deleteButton);

    modal.body.appendChild(buttonContainer);
  }

  /**
   * Delete an archived article row and refresh the Read Later view.
   *
   * Runs after the confirm dialog; the entry is always rendered from the
   * archive query (the article may not be in this.feeds), so the view is
   * simply re-rendered from the database after the delete.
   *
   * @param {object} article - The archived article
   * @param {object} feed - The article's feed
   * @returns {Promise<void>}
   */
  async _deleteArticleFromList(article, feed) {
    const feedID = feed?.feedID || article?.feedID || null;
    if (!feedID || !article?.articleID) {
      return;
    }

    try {
      // A downloaded video must not be orphaned on disk by deleting its
      // article row (the queue record alone cannot play it back).
      if (article.downloadPath) {
        await deleteArticleYouTubeVideo(feedID, article.articleID, article.downloadPath);
      }
      await deleteArticle(feedID, article.articleID);
      this.showToast('Article deleted');
    } catch (error) {
      console.error('Failed to delete article:', error);
      this.showToast(`Could not delete the article: ${error.message}`, 'error');
      return;
    }

    // The Delete Article view re-queries the archive, so the deleted row
    // disappears and the count updates in one render.
    await this.renderReadLaterView();
    this._refreshReadLaterBadge();
  }

  /**
   * Remember where the user stopped reading a saved article.
   *
   * While a Read Later article's viewer body scrolls, the offset is
   * throttled to the database (articles.read_later_scroll) and flushed
   * once more when the viewer closes, so the position survives even if
   * the app quits right after. Unflagged articles are ignored — regular
   * reading needs no memory.
   *
   * @param {HTMLElement} overlay - The article viewer overlay
   * @param {HTMLElement} body - The .rss-article-viewer-body element
   * @param {object} article - The article shown in the viewer
   * @param {object|null} feed - The article's feed
   * @returns {void}
   */
  _attachReadLaterScrollMemory(overlay, body, article, feed) {
    const feedID = feed?.feedID || article?.feedID || null;
    if (!feedID || !article?.articleID || !article.readLater) {
      return;
    }

    let lastSavedAt = 0;
    let saveTimer = null;
    const savePosition = () => {
      lastSavedAt = Date.now();
      setArticleReadLaterScroll(feedID, article.articleID, body.scrollTop).catch((error) => {
        console.error('Failed to save Read Later scroll position:', error);
      });
    };
    const maybeSave = () => {
      if (Date.now() - lastSavedAt >= READ_LATER_SCROLL_SAVE_INTERVAL_MS) {
        savePosition();
      } else if (!saveTimer) {
        saveTimer = setTimeout(() => {
          saveTimer = null;
          savePosition();
        }, READ_LATER_SCROLL_SAVE_INTERVAL_MS);
      }
    };

    body.addEventListener('scroll', maybeSave);
    // Deterministic flush on close (viewer removal fires no final scroll
    // event; the app may quit straight after).
    overlay._readLaterScrollFlush = savePosition;
    overlay._readLaterScrollCleanup = () => {
      body.removeEventListener('scroll', maybeSave);
      if (saveTimer) {
        clearTimeout(saveTimer);
        saveTimer = null;
      }
      overlay._readLaterScrollFlush = null;
      overlay._readLaterScrollCleanup = null;
    };
  }

  /**
   * Restore a saved Read Later scroll position after the viewer body
   * has rendered.
   *
   * The position is read fresh from the database (in-memory article
   * copies in the archive view can be stale). A rAF hop lets the browser
   * lay the rendered content out first; without content taller than the
   * window there is nothing to scroll to.
   *
   * @param {HTMLElement} overlay - The article viewer overlay
   * @param {HTMLElement} body - The .rss-article-viewer-body element
   * @param {object} article - The article shown in the viewer
   * @param {object|null} feed - The article's feed
   * @returns {Promise<void>}
   */
  async _maybeRestoreReadLaterScroll(overlay, body, article, feed) {
    const feedID = feed?.feedID || article?.feedID || null;
    if (!feedID || !article?.articleID || !article.readLater) {
      return;
    }

    try {
      const saved = await getReadLaterScrollPosition(feedID, article.articleID);
      if (!overlay.isConnected) {
        return;
      }
      requestAnimationFrame(() => {
        if (!overlay.isConnected) {
          return;
        }
        if (saved !== null) {
          body.scrollTop = saved;
        }
        // Recording starts on the first open too — otherwise a freshly
        // saved article never builds up a position to restore.
        this._attachReadLaterScrollMemory(overlay, body, article, feed);
      });
    } catch (error) {
      console.error('Failed to restore Read Later scroll position:', error);
    }
  }

  /**
   * Toggle whether a feed opens the original website by default.
   *
   * @param {string} feedID
   * @param {boolean} value
   * @returns {Promise<void>}
   */
  async setFeedOpenOriginalByDefault(feedID, value) {
    await updateFeedOpenOriginalByDefault(feedID, value);
    const feed = this.feeds.find((f) => f.feedID === feedID);
    if (feed) {
      feed.openOriginalByDefault = value;
    }
  }

  /**
   * Set whether a feed automatically downloads the videos of newly
   * arrived articles.
   *
   * Only future videos are fetched: existing articles are never
   * downloaded retroactively, so enabling the preference does not fill
   * the disk with the feed's backlog (see autoDownloadNewYouTubeVideos).
   *
   * @param {string} feedID
   * @param {boolean} value
   * @returns {Promise<void>}
   */
  async setFeedAutoDownloadYouTube(feedID, value) {
    await updateFeedAutoDownloadYouTube(feedID, value);
    const feed = this.feeds.find((f) => f.feedID === feedID);
    if (feed) {
      feed.autoDownloadYouTube = value;
    }
  }

  /**
   * Mark an article as unread.
   *
   * @param {string} feedID
   * @param {string} articleID
   * @returns {Promise<void>}
   */
  /**
   * Undo the most recent "mark as read" (Ctrl/Cmd+Z).
   *
   * Marks the article unread again, re-renders so it shows in the list,
   * selects it, and scrolls it into view. A no-op with a hint toast when
   * there is nothing to undo.
   *
   * @returns {Promise<void>}
   */
  async undoMarkAsRead() {
    const last = this._lastMarkRead;
    if (!last) {
      this.showToast('Nothing to undo');
      return;
    }
    this._lastMarkRead = null;
    try {
      await this.markAsUnread(last.feedID, last.articleID);
    } catch (error) {
      console.error('Failed to undo mark as read:', error);
      this.showToast('Could not undo', 'error');
      return;
    }
    // Re-show the article: select it (also scrolls into view) when its
    // row exists in the current view; otherwise just surface a toast.
    const restored = this.querySelector(
      `[data-feed-id="${CSS.escape(last.feedID)}"] .rss-article[data-article-id="${CSS.escape(last.articleID)}"]`
    );
    if (restored) {
      this._selectArticle(last.feedID, last.articleID);
    }
    this.showToast('Undid mark as read');
  }

  async markAsUnread(feedID, articleID) {
    try {
      await markArticleAsUnread(feedID, articleID);
      const article = this.findArticle(feedID, articleID);
      if (article) {
        article.read = false;
      }
      this.renderFeeds();
    } catch (error) {
      console.error('Failed to mark article as unread:', error);
    }
  }

  /**
   * Toggle an article's starred status.
   *
   * @param {string} feedID
   * @param {string} articleID
   * @returns {Promise<void>}
   */
  async toggleStar(feedID, articleID) {
    try {
      await toggleArticleStarred(feedID, articleID);
      const article = this.findArticle(feedID, articleID);
      if (article) {
        article.starred = !article.starred;
      }
      this.renderFeeds();
    } catch (error) {
      console.error('Failed to toggle star:', error);
    }
  }

  /**
   * Locate an article in the current feed list.
   *
   * @param {string} feedID
   * @param {string} articleID
   * @returns {object|undefined}
   */
  findArticle(feedID, articleID) {
    const feed = this.feeds.find((f) => f.feedID === feedID);
    return feed?.articles.find((a) => a.articleID === articleID);
  }

  /**
   * Determine whether an article URL belongs to a supported social platform.
   *
   * @param {object} article
   * @returns {boolean}
   */
  isSocialArticle(article) {
    return Boolean(article.url && identifySocialURL(article.url));
  }

  /**
   * Escape a plain-text string for safe insertion into HTML.
   *
   * @param {string} text
   * @returns {string}
   */
  escapeHTML(text) {
    if (!text) return '';
    return text
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  /**
   * Sanitize arbitrary HTML for in-app display.
   *
   * Broken (empty) entities from mangled sources — e.g. "they&;re" or
   * its escaped form "they&amp;;re", a stripped apostrophe reference —
   * are repaired before sanitizing so already-stored articles read
   * correctly. The repair emits &#8217; so the sanitizer keeps it as
   * text; decoding first would be unsafe.
   *
   * @param {string} html
   * @returns {string}
   */
  sanitizeHTML(html) {
    if (!html) return '';
    return DOMPurify.sanitize(repairBrokenEntitiesInHTML(html), { USE_PROFILES: { html: true } });
  }

  /**
   * Open an external URL in the user's default browser.
   *
   * In Electron the main process handles the actual hand-off via the
   * preload bridge. In a plain browser (including Playwright tests) the
   * fallback opens a new tab so the app window is never navigated away.
   *
   * @param {string} url
   * @returns {Promise<void>}
   */
  async openExternalURL(url) {
    if (window.electron?.openExternal) {
      try {
        await window.electron.openExternal(url);
      } catch (error) {
        console.error('Failed to open external URL:', error);
        window.open(url, '_blank');
      }
      return;
    }
    window.open(url, '_blank');
  }

  /**
   * Open an article in an in-app Markdown viewer.
   *
   * Fetches the original page, extracts clean Markdown with Defuddle,
   * renders it to sanitized HTML, and presents it in a reading modal.
   *
   * @param {object} article
   * @param {object} feed
   * @returns {Promise<void>}
   */
  async openArticleViewer(article, feed) {
    if (!article.url) {
      this.showToast('Article has no URL to open', 'error');
      return;
    }

    // YouTube embed viewer (IFrame player + download lifecycle) is
    // temporarily disabled. Show the external "View on YouTube" panel
    // instead; restore the two lines below to re-enable the embed.
    // if (isYouTubeURL(article.url)) {
    //   await this.openYouTubeViewer(article, feed);
    //   return;
    // }
    // Route EVERY youtube.com/youtu.be URL to the YouTube viewer, even
    // when the path does not carry a parseable video ID (attribution
    // links, deleted-video redirects, malformed IDs). Generic article
    // extraction against youtube.com fails with 403, which used to leave
    // downloaded videos impossible to open from the viewer.
    if (isYouTubeURL(article.url) || isYouTubeHostURL(article.url)) {
      await this.showYouTubeExternalViewer(article, feed);
      return;
    }

    if (this.isSocialArticle(article)) {
      await this.openSocialViewer(article, feed);
      return;
    }

    // Podcast episodes skip generic page extraction (the episode URL is
    // often just a player page); the viewer hosts the audio player and
    // the episode's own show notes instead.
    if (isPodcastEpisode(article)) {
      await this.openPodcastViewer(article, feed);
      return;
    }

    if (feed && feed.openOriginalByDefault) {
      await this.openOriginalViewer(article, feed);
      return;
    }

    const { overlay, body } = this.createArticleViewer(article, feed);

    // A saved (Read Later) article keeps a full copy extracted at save
    // time: open it straight from the stored copy — instant, and
    // readable with no network at all.
    if (article.readLater) {
      const stored = await this._loadStoredArticleContent(feed?.feedID, article.articleID);
      if (stored?.markdown) {
        this.renderArticleViewerContent(body, article, feed, { markdown: stored.markdown });
        this._maybeRestoreReadLaterScroll(overlay, body, article, feed);
        // Dangling Videos-view entries (feed row gone) cannot be marked read.
        if (feed?.feedID) {
          await this.markAsRead(feed.feedID, article.articleID);
        }
        return;
      }
    }

    try {
      this.showToast('Extracting article…');
      const extracted = await extractArticle(article.url);

      this.renderArticleViewerContent(body, article, feed, extracted);
      this._maybeRestoreReadLaterScroll(overlay, body, article, feed);
      // Dangling Videos-view entries (feed row gone) cannot be marked read.
      if (feed?.feedID) {
        await this.markAsRead(feed.feedID, article.articleID);
      }
    } catch (error) {
      console.error('Failed to open article viewer:', error);

      // A Cloudflare bot check blocked the fetch (Slashdot,
      // notebookcheck, …). Extraction deliberately runs no challenge
      // solver (see article-extractor.js) so the open stays instant and
      // window-free — show the website in the article view through the
      // original-site embed instead of an error pane.
      if (error.code === CLOUDFLARE_CHALLENGE_CODE) {
        const renderedCached = await this._renderCachedArticleFallback(
          body, article, feed, error, 'article'
        );
        if (!renderedCached) {
          body.innerHTML = '';
          const notice = document.createElement('p');
          notice.className = 'rss-article-viewer-cached-notice';
          notice.textContent =
            'This site blocks article extraction — showing the website instead.';
          body.appendChild(notice);
        }
        this.showToast('This site blocks article extraction — showing the website instead', 'info');
        this._showOriginalView(overlay, article.url);
        if (feed?.feedID) {
          await this.markAsRead(feed.feedID, article.articleID);
        }
        return;
      }

      const renderedCached = await this._renderCachedArticleFallback(
        body, article, feed, error, 'article'
      );
      if (renderedCached) {
        this._maybeRestoreReadLaterScroll(overlay, body, article, feed);
        return;
      }

      body.innerHTML = '';

      const errorMessage = document.createElement('p');
      errorMessage.className = 'rss-article-viewer-error';
      errorMessage.textContent = `Could not extract article: ${error.message}`;
      body.appendChild(errorMessage);

      const originalLink = document.createElement('button');
      originalLink.className = 'rss-action-button';
      originalLink.textContent = 'Open original page';
      originalLink.addEventListener('click', () => {
        this._showOriginalView(overlay, article.url);
      });
      body.appendChild(originalLink);
    }
  }

  /**
   * Render a viewer body from the article's stored content when the live
   * fetch fails (offline, blocked host, connection timeout).
   *
   * The feed's copy of the article is already on disk, so a failed page
   * extraction should degrade to that cached copy instead of an
   * effectively empty viewer. Content columns are loaded on demand when
   * the slim display load omitted them; the summary is the last resort.
   *
   * @param {HTMLElement} body - Viewer body element (cleared on success)
   * @param {object} article
   * @param {object|null} feed
   * @param {Error} error - The live-fetch failure
   * @param {string} label - What could not be fetched, for the notice
   * @returns {Promise<boolean>} Whether cached content was rendered
   */
  async _renderCachedArticleFallback(body, article, feed, error, label) {
    // A fully extracted copy (stored when an article is saved to the
    // Read Later archive, or scraped for a research topic) beats the
    // feed's raw content columns: it is the complete article body.
    if (feed?.feedID && article.articleID) {
      try {
        const stored = await this._loadStoredArticleContent(feed.feedID, article.articleID);
        if (stored?.markdown) {
          body.innerHTML = '';

          const notice = document.createElement('p');
          notice.className = 'rss-article-viewer-cached-notice';
          notice.textContent =
            `Showing the saved copy — the live ${label} could not be fetched (${error.message}).`;
          body.appendChild(notice);

          const content = document.createElement('article');
          content.className = 'rss-markdown-content';
          content.innerHTML = renderMarkdown(stored.markdown);
          body.appendChild(content);

          if (this._findBar?.classList.contains('rss-find-bar--visible')) {
            this._runFind({ selectFirst: true });
          }
          return true;
        }
      } catch (storedError) {
        console.error('Failed to load the stored article copy:', storedError);
      }
    }

    let cachedHTML = article.contentHTML || '';
    let cachedText = article.contentText || '';

    if (!cachedHTML && !cachedText && feed?.feedID && article.articleID) {
      try {
        const stored = await loadArticleContent(feed.feedID, article.articleID);
        cachedHTML = stored.contentHTML || '';
        cachedText = stored.contentText || '';
      } catch (loadError) {
        console.error('Failed to load cached article content:', loadError);
      }
    }

    if (!cachedHTML && !cachedText && !article.summary) {
      return false;
    }

    body.innerHTML = '';

    const notice = document.createElement('p');
    notice.className = 'rss-article-viewer-cached-notice';
    notice.textContent = `Showing the saved copy — the live ${label} could not be fetched (${error.message}).`;
    body.appendChild(notice);

    const content = document.createElement('article');
    content.className = 'rss-markdown-content';
    if (cachedHTML) {
      content.innerHTML = this.sanitizeHTML(cachedHTML);
    } else if (cachedText) {
      content.textContent = cachedText;
    } else {
      const summary = document.createElement('p');
      summary.textContent = article.summary;
      content.appendChild(summary);
    }
    body.appendChild(content);

    if (this._findBar?.classList.contains('rss-find-bar--visible')) {
      this._runFind({ selectFirst: true });
    }
    return true;
  }

  /**
   * Open an article's original website directly in a minimal in-app viewer.
   *
   * Shows the URL in a sandboxed iframe with a small header containing a back
   * button that closes the viewer and returns to the feed list.
   *
   * @param {object} article
   * @param {object} feed
   * @returns {Promise<void>}
   */
  async openOriginalViewer(article, feed) {
    if (this.isSocialArticle(article)) {
      await this.openSocialViewer(article, feed);
      return;
    }

    this.closeModal();
    this._articleViewerOverlay = null;

    const overlay = document.createElement('div');
    overlay.className = 'rss-article-viewer-overlay rss-original-viewer-overlay';

    const dialog = document.createElement('div');
    dialog.className = 'rss-article-viewer-dialog rss-original-viewer-dialog';

    const header = document.createElement('div');
    header.className = 'rss-article-viewer-header rss-original-viewer-header';

    const backButton = document.createElement('button');
    backButton.className = 'rss-article-viewer-back';
    backButton.textContent = '←';
    backButton.setAttribute('aria-label', 'Back to feed');
    backButton.addEventListener('click', () => this.closeModal());
    header.appendChild(backButton);

    const title = document.createElement('h2');
    title.textContent = article.title || 'Untitled Article';
    header.appendChild(title);

    const closeButton = document.createElement('button');
    closeButton.className = 'rss-article-viewer-close';
    closeButton.textContent = '×';
    closeButton.setAttribute('aria-label', 'Close article viewer');
    closeButton.addEventListener('click', () => this.closeModal());
    header.appendChild(closeButton);

    dialog.appendChild(header);

    const actions = document.createElement('div');
    actions.className = 'rss-article-viewer-actions';

    const shareButton = document.createElement('button');
    shareButton.className = 'rss-action-button';
    shareButton.setAttribute('data-action', 'share-article');
    shareButton.textContent = 'Share';
    shareButton.addEventListener('click', () => this.shareArticle(article));
    actions.appendChild(shareButton);

    const openExternalButton = document.createElement('button');
    openExternalButton.className = 'rss-action-button';
    openExternalButton.setAttribute('data-action', 'open-external');
    openExternalButton.textContent = 'Open in Browser';
    openExternalButton.addEventListener('click', () => this.openExternalURL(article.url));
    actions.appendChild(openExternalButton);

    dialog.appendChild(actions);

    // In Electron this is a <webview>, so sites that forbid being
    // iframed (frame-ancestors 'self' — Slashdot, most news sites)
    // render in-app again; browsers keep the sandboxed-iframe embed.
    // The embed sits in its own container so the viewer's remaining
    // height is claimed by a plain div: a webview does not stretch its
    // guest when it is itself the flex item (electron/electron#3948).
    const frame = createOriginalSiteEmbed(article.url);
    const frameContainer = document.createElement('div');
    frameContainer.className = 'rss-article-viewer-embed';
    frameContainer.appendChild(frame);

    dialog.appendChild(frameContainer);
    overlay._originalFrameContainer = frameContainer;

    // Sites such as Slashdot send CSP frame-ancestors 'self', which blocks
    // the iframe. Detect a blank load and fail silently back to the feed
    // (no external window for a page that cannot be shown).
    this._navigateOriginalFrame(frame, article.url);
    overlay.appendChild(dialog);
    this.appendChild(overlay);

    overlay._originalFrame = frame;
    overlay._viewerMode = 'original';
    // Marks the overlay for CSS: in Distraction Free Mode the viewer
    // header stays visible while the original website is shown, because
    // the guest page can swallow Escape (see original-embed.js).
    overlay.classList.add('rss-viewer-mode-original');

    this.activeModal = overlay;
    this.lockBackgroundScroll();

    await this.markAsRead(feed.feedID, article.articleID);
  }

  /**
   * Open a Bluesky or Mastodon post in a native in-app view.
   *
   * Fetches the post and its replies through the platform's public API,
   * then renders them locally so the user sees the original post and
   * comments without an iframe.
   *
   * @param {object} article
   * @param {object} feed
   * @returns {Promise<void>}
   */
  async openSocialViewer(article, feed) {
    const platform = identifySocialURL(article.url);
    const platformName = platform === 'mastodon' ? 'Mastodon' : 'Bluesky';

    const { overlay, body } = this.createArticleViewer(article, feed);

    // Replace the generic "Open Original" button with one that opens the
    // post in the user's default browser, because the iframe is blocked.
    // Markdown export does not make sense for a social post, so remove it.
    const exportButton = overlay.querySelector('[data-action="export-markdown"]');
    if (exportButton) {
      exportButton.remove();
    }

    const originalButton = overlay.querySelector('[data-action="open-original"]');
    if (originalButton) {
      const externalButton = document.createElement('button');
      externalButton.className = 'rss-action-button';
      externalButton.textContent = `Open on ${platformName}`;
      externalButton.addEventListener('click', () => {
        this.openExternalURL(article.url);
      });
      originalButton.replaceWith(externalButton);
    }

    body.innerHTML = '';

    const spinner = document.createElement('div');
    spinner.className = 'rss-article-viewer-loading';
    spinner.textContent = `Loading ${platformName} post…`;
    body.appendChild(spinner);

    try {
      this.showToast(`Loading ${platformName} post…`);
      const post = await fetchSocialPost(article.url);

      body.innerHTML = '';
      this.renderSocialViewerContent(body, post);
      if (feed?.feedID) {
        await this.markAsRead(feed.feedID, article.articleID);
      }
    } catch (error) {
      console.error(`Failed to load ${platformName} post:`, error);
      const renderedCached = await this._renderCachedArticleFallback(
        body, article, feed, error, `${platformName} post`
      );
      if (renderedCached) {
        return;
      }

      body.innerHTML = '';

      const errorMessage = document.createElement('p');
      errorMessage.className = 'rss-article-viewer-error';
      errorMessage.textContent = `Could not load ${platformName} post: ${error.message}`;
      body.appendChild(errorMessage);

      const externalButton = document.createElement('button');
      externalButton.className = 'rss-action-button';
      externalButton.textContent = `Open on ${platformName}`;
      externalButton.addEventListener('click', () => {
        this.openExternalURL(article.url);
      });
      body.appendChild(externalButton);
    }
  }

  /**
   * Show a lightweight YouTube panel with a "View on YouTube" button.
   *
   * Temporary replacement for the embedded player: opening a YouTube
   * article shows the video summary (when available), a single prominent
   * "View on YouTube" button that opens the video in the user's default
   * browser, and a "Download Video" action backed by the yt-dlp bridge.
   *
   * @param {object} article
   * @param {object} feed
   * @returns {Promise<void>}
   */
  async showYouTubeExternalViewer(article, feed) {
    const { overlay, body } = this.createArticleViewer(article, feed);

    // Remove actions that do not make sense for a YouTube video.
    const exportButton = overlay.querySelector('[data-action="export-markdown"]');
    if (exportButton) {
      exportButton.remove();
    }

    // Replace "Open Original" (which would iframe youtube.com) with the
    // yt-dlp-backed Download Video action; the body keeps the single
    // prominent "View on YouTube" call to action.
    const actions = overlay.querySelector('.rss-article-viewer-actions');
    const downloadButton = document.createElement('button');
    downloadButton.className = 'rss-action-button rss-youtube-download-button';
    downloadButton.textContent = article.downloadPath ? 'Downloaded ✓' : 'Download Video';
    // Downloads need a feed row (the queue record references it); dangling
    // entries with a deleted feed keep the panel but lose the action.
    if (feed?.feedID) {
      downloadButton.addEventListener('click', () => this._downloadYouTubeVideo(article, feed, downloadButton));
    } else {
      downloadButton.disabled = true;
      downloadButton.title = 'The feed for this video no longer exists';
    }

    const originalButton = overlay.querySelector('[data-action="open-original"]');
    if (originalButton) {
      originalButton.replaceWith(downloadButton);
    } else {
      actions.insertBefore(downloadButton, actions.firstChild);
    }

    body.innerHTML = '';

    const wrapper = document.createElement('div');
    wrapper.className = 'rss-youtube-external';

    const badge = document.createElement('span');
    badge.className = 'rss-youtube-badge';
    badge.textContent = '▶ YouTube video';
    wrapper.appendChild(badge);

    // If the video has already been downloaded, play it inline from
    // disk (Electron only — plain browsers have no media:// protocol).
    const hasDownload = this._embeddedDownloadedVideo(article, feed, wrapper);
    if (hasDownload) {
      const badgeHint = document.createElement('p');
      badgeHint.className = 'rss-youtube-external-hint';
      badgeHint.textContent = 'Downloaded copy';
      wrapper.appendChild(badgeHint);
    }

    if (article.summary) {
      const summary = document.createElement('p');
      summary.className = 'rss-youtube-external-summary';
      summary.textContent = article.summary;
      wrapper.appendChild(summary);
    }

    const viewButton = document.createElement('button');
    viewButton.className = 'rss-action-button rss-button-primary rss-youtube-external-button';
    viewButton.textContent = 'View on YouTube';
    viewButton.addEventListener('click', () => {
      this.openExternalURL(article.url);
    });
    wrapper.appendChild(viewButton);

    // A downloaded video stays embedded until the user deletes it. The
    // "Delete Video" button removes the file and marks the article read;
    // until then the article stays out of the main feed (watch-later
    // semantics) and is reachable from the Videos view.
    if (hasDownload) {
      const deleteButton = document.createElement('button');
      deleteButton.className = 'rss-action-button rss-button-danger rss-youtube-external-button rss-youtube-delete-button';
      deleteButton.textContent = 'Delete Video';
      deleteButton.addEventListener('click', async () => {
        deleteButton.disabled = true;
        deleteButton.textContent = 'Deleting…';
        try {
          await this._deleteYouTubeVideo(article, feed, this.activeModal);
        } catch (error) {
          console.error('Failed to delete downloaded video:', error);
          deleteButton.disabled = false;
          deleteButton.textContent = 'Delete Video';
        }
      });
      wrapper.insertBefore(deleteButton, viewButton);

      // A downloaded video knows its channel (yt-dlp's channel_id, stored
      // on the queue record at download time); when that channel's RSS
      // feed is not subscribed, offer to subscribe right from the viewer.
      this._attachSubscribeToChannelButton(article, feed, wrapper, viewButton);
    }

    body.appendChild(wrapper);

    // Watching a downloaded copy puts the viewer into playback mode: the
    // video fills the window and the viewer chrome floats above it.
    if (hasDownload) {
      this._enterVideoPlaybackMode(overlay);
    }

    // Opening a downloaded video does not change the article's read state
    // beyond the mark-on-download above — only deleting the video (or
    // normal unread-toggle actions) does. Articles whose feed row is gone
    // cannot be marked read at all.
    if (!hasDownload && feed?.feedID) {
      await this.markAsRead(feed.feedID, article.articleID);
    }
  }

  /**
   * Offer "Subscribe to RSS Feed" inside a downloaded video's viewer.
   *
   * The video's channel is looked up on its downloaded_videos queue row
   * (yt-dlp's channel_id recorded at download time); the button renders
   * only when the channel is known and its feed is not already
   * subscribed. Clicking it adds the canonical
   * https://www.youtube.com/feeds/videos.xml?channel_id=... feed and the
   * button becomes a plain "Subscribed ✓" confirmation.
   *
   * @param {object} article - The viewed article
   * @param {object|null} feed - The article's feed (unused for the check)
   * @param {HTMLElement} wrapper - The .rss-youtube-external container
   * @param {HTMLElement} viewButton - The "View on YouTube" button to anchor before
   * @returns {Promise<void>}
   */
  async _attachSubscribeToChannelButton(article, feed, wrapper, viewButton) {
    if (!article?.articleID || !article.url) {
      return;
    }

    let queueRecord = null;
    if (isElectronAvailable()) {
      try {
        // Feed-sourced downloads (auto-download, Download Video in the
        // viewer) are keyed by feed+article; manual command-menu
        // downloads have no feed row and are keyed by their video URL.
        queueRecord =
          (await getDownloadedVideoForArticle(
            feed?.feedID || article?.feedID || null,
            article.articleID
          )) || (await getDownloadedVideoForURL(article.url));
      } catch (error) {
        console.error('Failed to look up downloaded video record:', error);
      }
    }

    const channelID = queueRecord?.channelID || null;
    if (!channelID) {
      return;
    }

    let subscribed = false;
    try {
      subscribed = await isYouTubeChannelFeedSubscribed(channelID);
    } catch (error) {
      console.error('Failed to check channel subscription:', error);
    }
    if (subscribed) {
      return;
    }

    const subscribeButton = document.createElement('button');
    subscribeButton.className = 'rss-action-button rss-youtube-external-button rss-youtube-subscribe-button';
    subscribeButton.textContent = 'Subscribe to RSS Feed';
    subscribeButton.title = `Subscribe to ${queueRecord.channelName || 'this channel'}'s RSS feed`;
    subscribeButton.addEventListener('click', async () => {
      subscribeButton.disabled = true;
      try {
        await subscribeToYouTubeChannelFeed(channelID, queueRecord.channelName || null);
        subscribeButton.textContent = 'Subscribed ✓';
        this.showToast('Channel feed subscribed');
        await this.refreshFeeds();
      } catch (error) {
        console.error('Failed to subscribe to channel feed:', error);
        subscribeButton.disabled = false;
        this.showToast(`Could not subscribe: ${error.message}`, 'error');
      }
    });
    wrapper.insertBefore(subscribeButton, viewButton);

    // In full-window playback mode the body wrapper is hidden
    // (display:none); move the button into the floating action row so it
    // stays reachable over the video — the same treatment Delete Video
    // gets in _enterVideoPlaybackMode.
    const overlay = wrapper.closest?.('.rss-article-viewer-overlay');
    const actions = overlay?.querySelector('.rss-article-viewer-actions');
    if (overlay?.classList.contains('rss-article-viewer-overlay--video') && actions) {
      actions.appendChild(subscribeButton);
    }
  }

  /**
   * Insert an inline <video> player for an article's downloaded video
   * file, if one exists and the environment can play it.
   *
   * Downloaded files are served over the media:// protocol (registered
   * in the Electron main process); in a plain browser there is no way
   * to read the file from disk, so nothing is embedded.
   *
   * Embedding the player means the user is watching the downloaded copy,
   * so the video's ready state is cleared (seen = 1) here.
   *
   * @param {object} article - Article with a downloadPath (if downloaded)
   * @param {object|null} feed - The article's feed (null for dangling entries)
   * @param {HTMLElement} wrapper - The .rss-youtube-external container
   * @returns {boolean} Whether a video element was added
   */
  _embeddedDownloadedVideo(article, feed, wrapper) {
    if (!article.downloadPath || !isElectronAvailable()) {
      return false;
    }

    // At most one video plays at a time: stop any player an earlier
    // viewer left behind before a new one exists.
    this._stopPreviousVideoPlayers();

    const video = document.createElement('video');
    video.className = 'rss-youtube-external-video';
    video.controls = true;
    video.preload = 'metadata';
    video.src = buildVideoMediaUrl(article.downloadPath);

    const viewButton = wrapper.querySelector('.rss-youtube-external-button');
    if (viewButton) {
      wrapper.insertBefore(video, viewButton);
    } else {
      wrapper.appendChild(video);
    }

    // Resume where the user last stopped and keep saving progress while
    // they watch (no-op for dangling entries with no feed row).
    this._attachPlaybackPositionMemory(video, feed, article, wrapper);

    // Watching the downloaded copy clears its ready state so the Videos
    // button badge stays accurate.
    this._markDownloadedVideoSeen(feed?.feedID, article.articleID);

    // Track the player so closing its viewer (or opening another video)
    // can stop it deterministically.
    this._videoPlayers.add(video);
    return true;
  }

  /**
   * Stop every video player this component created except one.
   *
   * At most one video may play at a time. When an earlier viewer's
   * player somehow survives its close (a teardown path that never ran,
   * or an engine that keeps detached media playing until garbage
   * collection), a newly opened video would otherwise double up with
   * the old one — both audible at once. Called before a fresh player is
   * created so the new video starts as the single playing one.
   *
   * @param {HTMLVideoElement|null} [exceptVideo=null] - A player to
   *   leave untouched (e.g. one being re-attached)
   * @returns {void}
   */
  _stopPreviousVideoPlayers(exceptVideo = null) {
    for (const video of this._videoPlayers) {
      if (video === exceptVideo) {
        continue;
      }
      stopMediaElement(video);
      this._videoPlayers.delete(video);
    }

    // Belt and braces: pause any other embedded video still attached to
    // the component (tracked or not) so at most one video ever plays.
    for (const video of this.querySelectorAll('video.rss-youtube-external-video')) {
      if (video === exceptVideo || video.paused) {
        continue;
      }
      try {
        video.pause();
      } catch (error) {
        console.error('Failed to pause running video:', error);
      }
    }
  }

  /**
   * Drop tracked video players that lived in a closing overlay.
   *
   * Their elements were already stopped by stopMediaPlayback(); this
   * only clears the bookkeeping so the set cannot grow across viewer
   * lifetimes.
   *
   * @param {HTMLElement|null} overlay - The overlay being closed
   * @returns {void}
   */
  _forgetOverlayVideoPlayers(overlay) {
    for (const video of this._videoPlayers) {
      if (!overlay || overlay.contains(video)) {
        this._videoPlayers.delete(video);
      }
    }
  }

  /**
   * Restore the last playback position of an embedded downloaded video
   * and keep the position saved as it plays.
   *
   * The saved position is applied once the video's metadata is available
   * (currentTime cannot seek before that), and skipped when the previous
   * session had effectively finished the video. Progress is persisted at
   * most every five seconds while playing, plus immediately on pause,
   * when the video ends (clearing the position so the next watch starts
   * over), and when the viewer closes. All writes are fire-and-forget:
   * failures are logged, never thrown, so bookkeeping never disturbs
   * playback.
   *
   * @param {HTMLVideoElement} video - The embedded player
   * @param {object|null} feed - The article's feed (null for dangling entries)
   * @param {object} article - The article being played
   * @param {HTMLElement} [wrapper] - The .rss-youtube-external container;
   *   when given, the close-time flush hook is registered on its overlay
   * @returns {void}
   */
  _attachPlaybackPositionMemory(video, feed, article, wrapper) {
    const feedID = feed?.feedID;
    const articleID = article?.articleID;
    if (!feedID || !articleID) {
      return;
    }

    /** Seconds before the end at which a saved position counts as "finished". */
    const FINISHED_EPSILON_SECONDS = 5;
    /** How often the position is persisted while the video plays. */
    const SAVE_INTERVAL_MS = 5000;
    /** readyState value meaning duration/currentTime are seekable. */
    const HAVE_METADATA = 1;

    // undefined is a sentinel meaning "nothing written yet" — distinct
    // from null, which is written deliberately to clear the position.
    let lastSavedSeconds;

    const savePosition = (seconds) => {
      // Skip redundant writes (e.g. pause firing after a periodic save).
      if (seconds === lastSavedSeconds) {
        return;
      }
      lastSavedSeconds = seconds;
      saveDownloadedVideoPosition(feedID, articleID, seconds)
        .catch((error) => console.error('Failed to save video playback position:', error));
    };

    const maybeSaveCurrentTime = () => {
      if (Number.isFinite(video.currentTime) && video.currentTime > 0) {
        savePosition(video.currentTime);
      }
    };

    // Restore: fetch the saved position and apply it as soon as seeking
    // works. A position within the last few seconds means the previous
    // session had effectively finished — start over instead.
    getDownloadedVideoPlaybackPosition(feedID, articleID)
      .then((saved) => {
        if (!saved) {
          return;
        }
        const restore = () => {
          if (Number.isFinite(video.duration) && saved > video.duration - FINISHED_EPSILON_SECONDS) {
            return;
          }
          video.currentTime = saved;
        };
        if (video.readyState >= HAVE_METADATA) {
          restore();
        } else {
          video.addEventListener('loadedmetadata', restore, { once: true });
        }
      })
      .catch((error) => console.error('Failed to load video playback position:', error));

    // Periodic save while playing (timeupdate fires ~4x/second; the
    // throttle keeps it at one write per interval).
    let lastSaveAt = 0;
    video.addEventListener('timeupdate', () => {
      const now = Date.now();
      if (now - lastSaveAt >= SAVE_INTERVAL_MS) {
        lastSaveAt = now;
        maybeSaveCurrentTime();
      }
    });
    video.addEventListener('pause', maybeSaveCurrentTime);
    // Watched to the end: clear the position so the next watch restarts.
    video.addEventListener('ended', () => savePosition(null));

    // Closing the viewer removes the element, which fires pause — but a
    // deterministic flush hook on the overlay guarantees the final
    // position is written even when the element is torn down without
    // pausing (app quit, overlay removed programmatically).
    const overlay = wrapper && wrapper.closest ? wrapper.closest('.rss-article-viewer-overlay') : null;
    if (overlay) {
      overlay._videoPositionFlush = maybeSaveCurrentTime;
    }
  }

  /**
   * After a download finishes, embed the new video in the article
   * viewer if it is currently open (the external YouTube panel).
   *
   * @param {object} article - The downloaded article
   * @param {object} feed - The article's feed
   * @returns {void}
   */
  _embedDownloadedInOpenViewer(article, feed) {
    const viewer = this.activeModal;
    if (!viewer || !viewer.contains) {
      return;
    }
    const wrapper = viewer.querySelector('.rss-youtube-external');
    if (!wrapper || wrapper.querySelector('.rss-youtube-external-video')) {
      return;
    }
    const embedded = this._embeddedDownloadedVideo(article, feed, wrapper);
    if (embedded) {
      this._enterVideoPlaybackMode(viewer);
      // A download that just finished inside an open viewer should offer
      // the channel subscription too (the button anchors before the
      // View on YouTube action the wrapper carries).
      const viewButton = viewer.querySelector('.rss-youtube-external-button:not(.rss-youtube-delete-button):not(.rss-youtube-subscribe-button)');
      if (viewButton) {
        this._attachSubscribeToChannelButton(article, feed, wrapper, viewButton);
      }
    }
  }

  /**
   * Switch an article viewer into video playback mode.
   *
   * The embedded <video> fills the whole window while the viewer chrome
   * (header, meta, actions) is gathered into one floating bar pinned to
   * the top of the video, rendered white so it stays readable over the
   * player. The chrome fades away after 10 seconds without mouse
   * movement and reappears as soon as the mouse moves (see
   * _setupVideoChromeAutoHide), so nothing covers the picture while the
   * user just watches.
   *
   * @param {HTMLElement} overlay - The .rss-article-viewer-overlay element
   * @returns {void}
   */
  _enterVideoPlaybackMode(overlay) {
    const video = overlay.querySelector('.rss-youtube-external-video');
    const dialog = overlay.querySelector('.rss-article-viewer-dialog');
    if (!video || !dialog || overlay.classList.contains('rss-article-viewer-overlay--video')) {
      return;
    }
    overlay.classList.add('rss-article-viewer-overlay--video');

    // With a local copy, "Download Video" is meaningless and Delete
    // Video — normally rendered below the player — moves into the
    // floating action row so it stays reachable over the video.
    const actions = overlay.querySelector('.rss-article-viewer-actions');
    const downloadButton = actions?.querySelector('.rss-youtube-download-button');
    if (downloadButton) {
      downloadButton.remove();
    }
    const deleteButton = overlay.querySelector('.rss-youtube-external .rss-youtube-delete-button');
    if (actions && deleteButton) {
      actions.appendChild(deleteButton);
    }
    // A channel-subscribe button rendered before playback mode was
    // entered gets the same treatment (it is normally created after the
    // queue-record lookup resolves, so it usually moves itself — this is
    // the belt-and-braces sweep for the other ordering).
    const subscribeButton = overlay.querySelector('.rss-youtube-external .rss-youtube-subscribe-button');
    if (actions && subscribeButton) {
      actions.appendChild(subscribeButton);
    }

    // Gather the chrome rows into one floating bar so CSS can pin the
    // whole stack to the top of the overlay and fade it as a unit.
    const chrome = document.createElement('div');
    chrome.className = 'rss-video-chrome';
    dialog.insertBefore(chrome, dialog.firstChild);
    for (const row of [
      overlay.querySelector('.rss-article-viewer-header'),
      overlay.querySelector('.rss-article-viewer-meta'),
      actions,
    ]) {
      if (row) {
        chrome.appendChild(row);
      }
    }

    this._setupVideoChromeAutoHide(overlay, chrome);
  }

  /**
   * Fade the floating video chrome out after 10 seconds without mouse
   * movement; any mousemove over the viewer brings it straight back.
   *
   * The cleanup handle is stored on the overlay so closeModal() can stop
   * the timer and remove the listener when the viewer closes.
   *
   * @param {HTMLElement} overlay - The viewer overlay element
   * @param {HTMLElement} chrome - The floating chrome container
   * @returns {void}
   */
  _setupVideoChromeAutoHide(overlay, chrome) {
    // Overridable so tests can exercise the fade without waiting 10s.
    const delay = this._videoChromeHideDelayMs ?? VIDEO_CHROME_HIDE_DELAY_MS;
    let hideTimer = null;
    const hideChrome = () => chrome.classList.add('rss-video-chrome--hidden');
    const wakeChrome = () => {
      chrome.classList.remove('rss-video-chrome--hidden');
      if (hideTimer) {
        clearTimeout(hideTimer);
      }
      hideTimer = setTimeout(hideChrome, delay);
    };
    overlay.addEventListener('mousemove', wakeChrome);
    wakeChrome();
    overlay._videoChromeCleanup = () => {
      if (hideTimer) {
        clearTimeout(hideTimer);
      }
      overlay.removeEventListener('mousemove', wakeChrome);
    };
  }

  /**
   * Open a YouTube video in an embedded player with save/delete lifecycle.
   *
   * Uses the YouTube IFrame Player API so the app can detect when the
   * video ends and prompt the user to keep or delete the downloaded file.
   *
   * Currently unreachable: the embed viewer is temporarily disabled and
   * openArticleViewer routes YouTube articles to
   * showYouTubeExternalViewer() instead.
   *
   * @param {object} article
   * @param {object} feed
   * @returns {Promise<void>}
   */
  async openYouTubeViewer(article, feed) {
    const videoID = extractYouTubeVideoID(article.url);
    if (!videoID) {
      this.showToast('Could not parse YouTube video URL', 'error');
      return;
    }

    const { overlay, body } = this.createArticleViewer(article, feed);

    // Remove actions that do not make sense for a YouTube video.
    const exportButton = overlay.querySelector('[data-action="export-markdown"]');
    if (exportButton) {
      exportButton.remove();
    }

    const originalButton = overlay.querySelector('[data-action="open-original"]');
    if (originalButton) {
      const openButton = document.createElement('button');
      openButton.className = 'rss-action-button';
      openButton.textContent = 'Open on YouTube';
      openButton.addEventListener('click', () => {
        this.openExternalURL(article.url);
      });
      originalButton.replaceWith(openButton);
    }

    // Add a Download Video action so the file is only saved when asked
    // for, plus a Delete Video action that stays visible during playback.
    const actions = overlay.querySelector('.rss-article-viewer-actions');
    const deleteButton = document.createElement('button');
    deleteButton.className = 'rss-action-button rss-button-danger';
    deleteButton.textContent = 'Delete Video';
    deleteButton.addEventListener('click', () => this._deleteYouTubeVideo(article, feed, overlay));

    const viewerDownloadButton = document.createElement('button');
    viewerDownloadButton.className = 'rss-action-button rss-youtube-download-button';
    viewerDownloadButton.textContent = article.downloadPath ? 'Downloaded ✓' : 'Download Video';
    viewerDownloadButton.addEventListener('click', () => this._downloadYouTubeVideo(article, feed, viewerDownloadButton));

    actions.insertBefore(deleteButton, actions.firstChild);
    actions.insertBefore(viewerDownloadButton, deleteButton);

    body.innerHTML = '';

    const wrapper = document.createElement('div');
    wrapper.className = 'rss-youtube-viewer';

    const playerContainer = document.createElement('div');
    playerContainer.className = 'rss-youtube-player';
    playerContainer.id = `rss-youtube-player-${videoID}-${Date.now()}`;
    wrapper.appendChild(playerContainer);

    const prompt = document.createElement('div');
    prompt.className = 'rss-youtube-prompt';
    prompt.style.display = 'none';

    const promptText = document.createElement('p');
    promptText.textContent = 'Video finished. Keep or delete this video?';
    prompt.appendChild(promptText);

    const promptButtons = document.createElement('div');
    promptButtons.className = 'rss-youtube-prompt-buttons';

    const saveButton = document.createElement('button');
    saveButton.className = 'rss-button-primary';
    saveButton.textContent = 'Save';
    saveButton.addEventListener('click', () => {
      prompt.style.display = 'none';
    });
    promptButtons.appendChild(saveButton);

    const deletePromptButton = document.createElement('button');
    deletePromptButton.className = 'rss-button-danger';
    deletePromptButton.textContent = 'Delete';
    deletePromptButton.addEventListener('click', () => this._deleteYouTubeVideo(article, feed, overlay));
    promptButtons.appendChild(deletePromptButton);

    prompt.appendChild(promptButtons);
    wrapper.appendChild(prompt);

    body.appendChild(wrapper);

    // YouTube videos are not marked read on open; the end-of-video
    // Save/Delete prompt decides whether they stay in the feed.
    this._loadYouTubePlayer(overlay, playerContainer.id, videoID, prompt);
  }

  /**
   * Download a YouTube video for an article on explicit user request.
   *
   * Runs through feed-manager so the saved path is persisted; updates the
   * triggering button to reflect in-progress/completed state.
   *
   * @param {object} article
   * @param {object} feed
   * @param {HTMLElement} [buttonElement] - The clicked button, if any
   * @returns {Promise<void>}
   */
  /**
   * Show the FFmpeg install dialog for a download that ran without it.
   *
   * The Electron main process marks download results with
   * `ffmpegMissing` when no FFmpeg was found on the machine and the
   * automatic static-build download failed. The dialog directs the user
   * to the official install instructions; it appears at most once per
   * session so a stalled download or several attempts cannot nag.
   *
   * @param {object} result - The download result; checked for `ffmpegMissing`.
   * @returns {void}
   */
  _maybeShowFFmpegInstallNotice(result) {
    if (!result?.ffmpegMissing || this._ffmpegInstallNoticeShown) {
      return;
    }
    this._ffmpegInstallNoticeShown = true;

    const modal = this.createModal('Install FFmpeg to download videos');

    const message = document.createElement('p');
    message.className = 'rss-modal-help';
    message.textContent =
      'FFmpeg was not found on this computer and could not be set up ' +
      'automatically. Video downloads use FFmpeg to merge the video and ' +
      'audio streams — without it, downloads can fail or save ' +
      'lower-quality video. Please install FFmpeg, then try the download ' +
      'again.';
    modal.body.appendChild(message);

    const linkParagraph = document.createElement('p');
    linkParagraph.className = 'rss-modal-help';
    const link = document.createElement('a');
    link.href = FFMPEG_INSTALL_URL;
    link.textContent = FFMPEG_INSTALL_URL;
    link.addEventListener('click', (event) => {
      event.preventDefault();
      this.openExternalURL(FFMPEG_INSTALL_URL);
    });
    linkParagraph.appendChild(link);
    modal.body.appendChild(linkParagraph);

    const buttonContainer = document.createElement('div');
    buttonContainer.className = 'rss-modal-buttons';
    const openButton = document.createElement('button');
    openButton.textContent = 'Open Install Instructions';
    openButton.addEventListener('click', () => {
      this.openExternalURL(FFMPEG_INSTALL_URL);
      this.closeModal();
    });
    buttonContainer.appendChild(openButton);
    modal.body.appendChild(buttonContainer);
  }

  /**
   * Download a YouTube video on explicit user request.
   *
   * Clicking "Download Video" is the user dealing with the item, so the
   * article is marked read immediately — whatever the download's outcome
   * (failures are reported by toast, and the article stays available in
   * the feed's read archive). The download itself runs through
   * feed-manager so the saved path is persisted.
   *
   * @param {object} article
   * @param {object} feed
   * @param {HTMLElement} [buttonElement] - The clicked button, if any
   * @returns {Promise<void>}
   */
  async _downloadYouTubeVideo(article, feed, buttonElement) {
    // The user has handled this item: it leaves the unread list right
    // away rather than only after a successful download.
    if (feed?.feedID && article?.articleID && article.read !== true) {
      this.markAsRead(feed.feedID, article.articleID);
    }

    const button = buttonElement || null;
    if (button) {
      button.disabled = true;
      button.textContent = 'Downloading…';
    }

    // Bottom-right toast with a live progress bar. Progress updates
    // arrive over the Electron IPC channel keyed by the article URL.
    const toast = showVideoDownloadToast(article.url, 'Preparing download…');

    try {
      const result = await downloadArticleYouTubeVideo(feed, article);
      if (result.error) {
        toast.fail(`Download failed: ${result.error}`);
        this._maybeShowFFmpegInstallNotice(result);
        if (button) {
          button.disabled = false;
          button.textContent = 'Download Video';
        }
        return;
      }

      toast.complete('Video saved ✓');
      this._maybeShowFFmpegInstallNotice(result);
      if (button) {
        button.disabled = false;
        button.textContent = 'Downloaded ✓';
      }

      // The article was marked read when the download started (the
      // Videos view is where downloaded items live). The ready badge on
      // the footer Videos button points the user there.
      await this._refreshVideosReadyBadge();
      // If the article viewer is currently open on this article, play
      // the fresh download inline (this also marks the video seen).
      this._embedDownloadedInOpenViewer(article, feed);
    } catch (error) {
      console.error('Failed to download YouTube video:', error);
      toast.fail(`Download failed: ${error.message}`);
      if (button) {
        button.disabled = false;
        button.textContent = 'Download Video';
      }
    }
  }

  /**
   * Download a podcast episode's audio on explicit user request.
   *
   * Runs through feed-manager so the saved path is persisted; updates
   * the triggering button to reflect in-progress/completed state and
   * drives a progress toast from the download's own progress callback
   * (Electron IPC events, or streaming writes in a plain browser).
   *
   * @param {object} article
   * @param {object} feed
   * @param {HTMLElement} [buttonElement] - The clicked button, if any
   * @returns {Promise<void>}
   */
  async _downloadPodcastEpisode(article, feed, buttonElement) {
    if (!isPodcastDownloadAvailable()) {
      this.showToast('Podcast downloads are not supported in this browser', 'error');
      return;
    }

    const button = buttonElement || null;
    if (button) {
      button.disabled = true;
      button.textContent = 'Downloading…';
    }

    // Bottom-right toast with a live progress bar, driven directly by
    // the download's progress callback.
    const toast = showProgressToast(article.enclosureURL, 'Preparing download…');

    try {
      const result = await downloadArticlePodcast(feed, article, (progress) => {
        if (progress?.stage === 'downloading') {
          const percent = typeof progress.percent === 'number' ? progress.percent : null;
          const size = progress.totalSize ? ` of ${progress.totalSize}` : '';
          toast.update(
            percent === null ? `Downloading…${size}` : `Downloading… ${Math.round(percent)}%`,
            percent
          );
        } else if (progress?.stage === 'processing') {
          toast.update('Finishing…', 100);
        }
      });

      if (result.error === 'cancelled') {
        // User backed out of the save dialog; not a failure.
        toast.remove();
        if (button) {
          button.disabled = false;
          button.textContent = 'Download Podcast';
        }
        return;
      }

      if (result.error) {
        toast.fail(`Download failed: ${result.error}`);
        if (button) {
          button.disabled = false;
          button.textContent = 'Download Podcast';
        }
        return;
      }

      toast.complete('Podcast saved ✓');
      if (button) {
        button.disabled = false;
        button.textContent = 'Downloaded ✓';
      }

      // Unlike videos, episodes stay in the feed after download; just
      // re-render so the button and Delete Audio action appear.
      this.renderFeeds();
      // If the article viewer is currently open on this episode, swap
      // the placeholder for the downloaded audio player.
      this._embedDownloadedPodcastInOpenViewer(article, feed);
    } catch (error) {
      console.error('Failed to download podcast episode:', error);
      toast.fail(`Download failed: ${error.message}`);
      if (button) {
        button.disabled = false;
        button.textContent = 'Download Podcast';
      }
    }
  }

  /**
   * Delete a downloaded podcast's audio file and clear its state.
   *
   * Removes the file (Electron only) and the article's download pointer,
   * then re-renders so the episode returns to its plain "Download
   * Podcast" state. Read state is untouched.
   *
   * The download pointer is cleared on the canonical article in
   * this.feeds, not just on the clicked entry: view entries (Podcasts,
   * Videos, Read Later) resolve their clicks from their own cached
   * {feed, article} pairs, so patching only that copy would leave the
   * feeds-view article showing "Downloaded ✓" for a file that is gone.
   * markAsRead applies the same canonical sync before re-rendering.
   *
   * @param {object} article - Article with a downloadPath
   * @param {object} feed - The article's feed
   * @param {HTMLElement} [buttonElement] - The clicked button, if any
   * @returns {Promise<void>}
   */
  async _deletePodcastFromList(article, feed, buttonElement) {
    const button = buttonElement || null;
    if (button) {
      button.disabled = true;
      button.textContent = 'Deleting…';
    }

    const feedID = feed?.feedID || article?.feedID || null;

    try {
      if (article.downloadPath) {
        await deleteArticlePodcast(feedID, article.articleID, article.downloadPath);
        article.downloadPath = null;
        // Keep the canonical this.feeds copy in sync (see docstring).
        const canonical = feedID ? this.findArticle(feedID, article.articleID) : null;
        if (canonical) {
          canonical.downloadPath = null;
        }
      }
      this.renderFeeds();
    } catch (error) {
      console.error('Failed to delete downloaded podcast:', error);
      this.showToast(`Could not delete audio: ${error.message}`, 'error');
      if (button) {
        button.disabled = false;
        button.textContent = 'Delete Audio';
      }
    }
  }

  /**
   * Open a podcast episode in an in-app viewer.
   *
   * Instead of extracting the episode's (often player-only) web page,
   * the viewer hosts an audio player — inline from the downloaded copy
   * when available — followed by the episode's own show notes.
   *
   * @param {object} article
   * @param {object} feed
   * @returns {Promise<void>}
   */
  async openPodcastViewer(article, feed) {
    const { overlay, body } = this.createArticleViewer(article, feed);

    // Markdown export does not make sense for an episode page that was
    // never extracted.
    const exportButton = overlay.querySelector('[data-action="export-markdown"]');
    if (exportButton) {
      exportButton.remove();
    }

    body.innerHTML = '';

    const playerSection = document.createElement('div');
    playerSection.className = 'rss-podcast-player';
    this._renderPodcastPlayerInto(playerSection, article, feed);
    body.appendChild(playerSection);

    const notesHTML = article.contentHTML || article.contentText || article.summary;
    if (notesHTML) {
      const notesDiv = document.createElement('div');
      notesDiv.className = 'rss-markdown-content rss-podcast-notes';
      const rawHTML = article.contentHTML ||
        this.escapeHTML(article.contentText || article.summary).replace(/\n/g, '<br>');
      notesDiv.innerHTML = this.sanitizeHTML(rawHTML);
      body.appendChild(notesDiv);
    }

    // Opening an episode reads it, matching the article viewer.
    if (feed?.feedID) {
      await this.markAsRead(feed.feedID, article.articleID);
    }
  }

  /**
   * Render the podcast player section into a container.
   *
   * A downloaded episode plays inline from disk over media:// (Electron
   * only; the browser fallback cannot address the picked file). Anything
   * else shows a Download Podcast action.
   *
   * @param {HTMLElement} container
   * @param {object} article
   * @param {object|null} feed - The episode's feed (null for dangling entries)
   * @returns {void}
   */
  _renderPodcastPlayerInto(container, article, feed) {
    if (article.downloadPath && isElectronAvailable()) {
      const audio = document.createElement('audio');
      audio.className = 'rss-podcast-audio';
      audio.controls = true;
      audio.preload = 'metadata';
      audio.src = buildVideoMediaUrl(article.downloadPath);
      container.appendChild(audio);

      const savedLabel = document.createElement('div');
      savedLabel.className = 'rss-podcast-saved-note';
      savedLabel.textContent = 'Playing the downloaded copy';
      container.appendChild(savedLabel);
      return;
    }

    if (article.downloadPath) {
      // Browser fallback: the file was saved through the user's own
      // picker, so we have a name but no servable URL.
      const savedLabel = document.createElement('div');
      savedLabel.className = 'rss-podcast-saved-note';
      savedLabel.textContent = `Downloaded ✓ saved as ${article.downloadPath}`;
      container.appendChild(savedLabel);
      return;
    }

    const downloadButton = document.createElement('button');
    downloadButton.className = 'rss-action-button rss-podcast-download-button';
    downloadButton.textContent = 'Download Podcast';
    if (feed?.feedID) {
      downloadButton.addEventListener('click', () => {
        this._downloadPodcastEpisode(article, feed, downloadButton);
      });
    } else {
      downloadButton.disabled = true;
      downloadButton.title = 'The feed for this episode no longer exists';
    }
    container.appendChild(downloadButton);

    if (!isPodcastDownloadAvailable()) {
      const hint = document.createElement('div');
      hint.className = 'rss-podcast-saved-note';
      hint.textContent = 'Downloading is not supported in this browser';
      container.appendChild(hint);
    }
  }

  /**
   * Swap the open podcast viewer's download placeholder for the inline
   * player after a download finishes.
   *
   * @param {object} article - The episode that was just downloaded
   * @param {object|null} feed - The episode's feed
   * @returns {void}
   */
  _embedDownloadedPodcastInOpenViewer(article, feed) {
    const viewer = this.activeModal;
    if (!viewer || !viewer.contains || !viewer.querySelector) {
      return;
    }
    const player = viewer.querySelector('.rss-podcast-player');
    if (!player) {
      return;
    }
    player.innerHTML = '';
    this._renderPodcastPlayerInto(player, article, feed);
  }

  /**
   * Delete a downloaded YouTube video from an article list row.
   *
   * Same effect as the viewer's "Delete Video" button: removes the file
   * and its records, then marks the article read. Because markAsRead()
   * re-renders the current view (including the Videos view), the deleted
   * entry simply disappears from the list.
   *
   * @param {object} article - Article with a downloadPath
   * @param {object} feed - The article's feed
   * @param {HTMLElement} buttonElement - The clicked button, if any
   * @returns {Promise<void>}
   */
  async _deleteYouTubeVideoFromList(article, feed, buttonElement) {
    const button = buttonElement || null;
    if (button) {
      button.disabled = true;
      button.textContent = 'Deleting…';
    }

    // Videos-view entries may have a null feed (deleted feed row); the
    // queue record still knows the feed/article IDs, so deletion works.
    const feedID = feed?.feedID || article?.feedID || null;

    try {
      if (article.downloadPath) {
        // Removes the file, the downloaded_videos record, and the
        // article's denormalized download pointer in one step.
        await deleteArticleYouTubeVideo(feedID, article.articleID, article.downloadPath);
        article.downloadPath = null;
        // Keep the canonical this.feeds copy in sync: view entries carry
        // their own article copies, so patching only this one would leave
        // stale "Downloaded ✓" state behind in views that list read
        // articles (Read Later, starred). Same treatment as podcast deletes.
        const canonical = feedID ? this.findArticle(feedID, article.articleID) : null;
        if (canonical) {
          canonical.downloadPath = null;
        }
        await this._refreshVideosReadyBadge();
      }
      if (feedID) {
        await this.markAsRead(feedID, article.articleID);
      } else {
        // No article row left to mark read; just refresh the view so the
        // deleted entry disappears from the list.
        await this.refreshFeeds();
      }
    } catch (error) {
      console.error('Failed to delete downloaded video:', error);
      this.showToast(`Could not delete video: ${error.message}`, 'error');
      if (button) {
        button.disabled = false;
        button.textContent = 'Delete Video';
      }
    }
  }

  /**
   * Delete a downloaded YouTube video, mark the article read, and close the viewer.
   *
   * @param {object} article
   * @param {object} feed
   * @param {HTMLElement} overlay
   * @returns {Promise<void>}
   */
  async _deleteYouTubeVideo(article, feed, overlay) {
    if (article.downloadPath) {
      // Removes the file, the downloaded_videos record, and the article's
      // denormalized download pointer in one step.
      await deleteArticleYouTubeVideo(
        feed?.feedID || article?.feedID || null,
        article.articleID,
        article.downloadPath
      );
      article.downloadPath = null;
      await this._refreshVideosReadyBadge();
    }

    this.closeModal();
    // Dangling entries (feed row gone) have nothing left to mark read.
    const feedID = feed?.feedID || article?.feedID || null;
    if (feedID) {
      await this.markAsRead(feedID, article.articleID);
    } else if (this.viewMode === 'videos') {
      await this.refreshFeeds();
    }
  }

  /**
   * Load the YouTube IFrame Player API and create a player for a video.
   *
   * @param {string} containerID
   * @param {string} videoID
   * @param {HTMLElement} endPrompt
   * @returns {void}
   */
  _loadYouTubePlayer(overlay, containerID, videoID, endPrompt) {
    if (!window.YT) {
      const tag = document.createElement('script');
      tag.src = 'https://www.youtube.com/iframe_api';
      tag.async = true;

      const firstScript = document.getElementsByTagName('script')[0];
      firstScript.parentNode.insertBefore(tag, firstScript);
    }

    const createPlayer = () => {
      const player = new window.YT.Player(containerID, {
        videoId: videoID,
        playerVars: {
          enablejsapi: 1,
          rel: 0,
          modestbranding: 1,
        },
        events: {
          onStateChange: (event) => {
            if (event.data === window.YT.PlayerState.ENDED) {
              endPrompt.style.display = '';
            }
          },
        },
      });

      // Keep a reference so closeModal() can explicitly destroy the player.
      overlay._youtubePlayer = player;
    };

    if (window.YT && window.YT.Player) {
      createPlayer();
    } else {
      const previousReady = window.onYouTubeIframeAPIReady;
      window.onYouTubeIframeAPIReady = () => {
        if (typeof previousReady === 'function') {
          previousReady();
        }
        createPlayer();
      };
    }
  }

  /**
   * Render image/media attachments for a social post.
   *
   * @param {HTMLElement} container
   * @param {Array<object>} media
   * @returns {void}
   */
  renderSocialMedia(container, media) {
    if (!media || media.length === 0) return;

    const wrapper = document.createElement('div');
    wrapper.className = 'rss-social-media';

    for (const item of media) {
      if (item.type === 'image' && (item.fullsize || item.thumb)) {
        const link = document.createElement('a');
        link.href = item.fullsize || item.thumb;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';

        const image = document.createElement('img');
        image.src = item.fullsize || item.thumb;
        image.alt = item.alt || '';
        image.loading = 'lazy';

        link.appendChild(image);
        wrapper.appendChild(link);
      } else if (item.type === 'video' && item.fullsize) {
        // Mastodon video/gifv and Bluesky native video attachments played
        // inline. GIFV files are muted looping clips, so they autoplay like
        // the web player does.
        const video = document.createElement('video');
        video.className = 'rss-social-video';
        video.controls = true;
        video.preload = 'metadata';
        video.src = item.fullsize;
        if (item.thumb) {
          video.poster = item.thumb;
        }
        if (item.gifv) {
          video.muted = true;
          video.loop = true;
          video.autoplay = true;
          video.playsInline = true;
        }
        if (item.alt) {
          video.setAttribute('aria-label', item.alt);
        }
        wrapper.appendChild(video);
      } else if (item.type === 'audio' && item.fullsize) {
        const audio = document.createElement('audio');
        audio.className = 'rss-social-audio';
        audio.controls = true;
        audio.preload = 'none';
        audio.src = item.fullsize;
        if (item.alt) {
          audio.setAttribute('aria-label', item.alt);
        }
        wrapper.appendChild(audio);
      } else if (item.type === 'external' && item.uri) {
        // External website preview card. Clicks open the site in the
        // user's default browser instead of navigating the app window.
        const card = document.createElement('a');
        card.className = 'rss-social-link-card';
        card.href = item.uri;
        card.target = '_blank';
        card.rel = 'noopener noreferrer';
        card.addEventListener('click', (event) => {
          event.preventDefault();
          event.stopPropagation();
          this.openExternalURL(item.uri);
        });

        if (item.thumb) {
          const thumb = document.createElement('img');
          thumb.src = item.thumb;
          thumb.alt = '';
          thumb.loading = 'lazy';
          card.appendChild(thumb);
        }

        const body = document.createElement('span');
        body.className = 'rss-social-link-card-body';

        const title = document.createElement('span');
        title.className = 'rss-social-link-card-title';
        title.textContent = item.title || item.uri;
        body.appendChild(title);

        if (item.description) {
          const description = document.createElement('span');
          description.className = 'rss-social-link-card-description';
          description.textContent = item.description;
          body.appendChild(description);
        }

        card.appendChild(body);
        wrapper.appendChild(card);
      }
    }

    if (wrapper.children.length > 0) {
      container.appendChild(wrapper);
    }
  }

  /**
   * Render Bluesky/Mastodon post content and replies into the viewer body.
   *
   * @param {HTMLElement} body
   * @param {object} post
   * @returns {void}
   */
  renderSocialViewerContent(body, post) {
    const article = document.createElement('article');
    article.className = 'rss-social-post';

    const header = document.createElement('div');
    header.className = 'rss-social-header';

    const author = document.createElement('span');
    author.className = 'rss-social-author';
    author.textContent = post.author || 'Unknown';
    header.appendChild(author);

    if (post.handle) {
      const handle = document.createElement('span');
      handle.className = 'rss-social-handle';
      handle.textContent = `@${post.handle}`;
      header.appendChild(handle);
    }

    if (post.date) {
      const date = document.createElement('span');
      date.className = 'rss-social-date';
      date.textContent = this.formatDate(new Date(post.date));
      header.appendChild(date);
    }

    article.appendChild(header);

    const text = document.createElement('div');
    text.className = 'rss-social-text';
    if (post.platform === 'bluesky') {
      text.innerHTML = this.sanitizeHTML(renderBlueskyText(post.text, post.facets));
    } else {
      text.innerHTML = this.sanitizeHTML(post.text);
    }
    article.appendChild(text);

    if (post.media && post.media.length > 0) {
      this.renderSocialMedia(article, post.media);
    }

    if (post.embeds && post.embeds.length > 0) {
      const embedsSection = document.createElement('div');
      embedsSection.className = 'rss-social-embeds';

      const embedsTitle = document.createElement('h3');
      embedsTitle.textContent = 'Embedded post';
      embedsSection.appendChild(embedsTitle);

      for (const embed of post.embeds) {
        const embedBlock = document.createElement('blockquote');
        embedBlock.className = 'rss-social-embed';

        if (embed.author) {
          const embedAuthor = document.createElement('div');
          embedAuthor.className = 'rss-social-embed-author';
          embedAuthor.textContent = embed.author;
          embedBlock.appendChild(embedAuthor);
        }

        const embedText = document.createElement('p');
        embedText.textContent = embed.text || '';
        embedBlock.appendChild(embedText);

        if (embed.media && embed.media.length > 0) {
          this.renderSocialMedia(embedBlock, embed.media);
        }

        embedsSection.appendChild(embedBlock);
      }

      article.appendChild(embedsSection);
    }

    if (post.comments && post.comments.length > 0) {
      const commentsSection = document.createElement('div');
      commentsSection.className = 'rss-social-comments';

      const commentsTitle = document.createElement('h3');
      commentsTitle.textContent = `Comments (${post.comments.length})`;
      commentsSection.appendChild(commentsTitle);

      for (const comment of post.comments) {
        const commentBlock = document.createElement('div');
        commentBlock.className = 'rss-social-comment';
        // Indentation is CSS-driven (see the data-depth rules in
        // rss-feed-component.css); depth 0 stays flush with the column.
        if (comment.depth > 0) {
          commentBlock.dataset.depth = String(comment.depth);
        }

        const commentHeader = document.createElement('div');
        commentHeader.className = 'rss-social-comment-header';

        const commentAuthor = document.createElement('span');
        commentAuthor.className = 'rss-social-comment-author';
        commentAuthor.textContent = comment.author || 'Unknown';
        commentHeader.appendChild(commentAuthor);

        if (comment.handle) {
          const commentHandle = document.createElement('span');
          commentHandle.className = 'rss-social-comment-handle';
          commentHandle.textContent = `@${comment.handle}`;
          commentHeader.appendChild(commentHandle);
        }

        if (comment.date) {
          const commentDate = document.createElement('span');
          commentDate.className = 'rss-social-comment-date';
          commentDate.textContent = this.formatDate(new Date(comment.date));
          commentHeader.appendChild(commentDate);
        }

        commentBlock.appendChild(commentHeader);

        const commentText = document.createElement('div');
        commentText.className = 'rss-social-comment-text';
        if (post.platform === 'bluesky') {
          commentText.innerHTML = this.sanitizeHTML(this.escapeHTML(comment.text).replace(/\n/g, '<br>'));
        } else {
          commentText.innerHTML = this.sanitizeHTML(comment.text);
        }
        commentBlock.appendChild(commentText);

        // Replies can carry their own photos or link cards.
        if (comment.media && comment.media.length > 0) {
          this.renderSocialMedia(commentBlock, comment.media);
        }

        commentsSection.appendChild(commentBlock);
      }

      article.appendChild(commentsSection);
    }

    body.appendChild(article);

    if (this._findBar?.classList.contains('rss-find-bar--visible')) {
      this._runFind({ selectFirst: true });
    }
  }

  /**
   * Create the article viewer modal shell.
   *
   * @param {object} article
   * @param {object} feed
   * @returns {{overlay: HTMLElement, body: HTMLElement}}
   */
  createArticleViewer(article, feed) {
    this.closeModal();
    this._articleViewerOverlay = null;

    const overlay = document.createElement('div');
    overlay.className = 'rss-article-viewer-overlay';
    overlay._viewerMode = 'article';

    const dialog = document.createElement('div');
    dialog.className = 'rss-article-viewer-dialog';

    const header = document.createElement('div');
    header.className = 'rss-article-viewer-header';

    const backButton = document.createElement('button');
    backButton.className = 'rss-article-viewer-back';
    backButton.textContent = '←';
    backButton.setAttribute('aria-label', 'Back to feed');
    // The back button always closes the viewer, matching Escape. Switching
    // between extracted and original views is handled by the action toggle
    // ("Open Original" ↔ "Show Article") so there is always a way back.
    backButton.addEventListener('click', () => this.closeModal());
    header.appendChild(backButton);

    const title = document.createElement('h2');
    title.textContent = article.title || 'Untitled Article';
    header.appendChild(title);

    const closeButton = document.createElement('button');
    closeButton.className = 'rss-article-viewer-close';
    closeButton.textContent = '×';
    closeButton.setAttribute('aria-label', 'Close article viewer');
    closeButton.addEventListener('click', () => this.closeModal());
    header.appendChild(closeButton);

    dialog.appendChild(header);

    const meta = document.createElement('div');
    meta.className = 'rss-article-viewer-meta';

    // feed can be null for dangling Videos-view entries whose feed row
    // is gone; the viewer still works, just without the feed name.
    if (feed?.name) {
      const source = document.createElement('span');
      source.textContent = feed.name;
      meta.appendChild(source);
    }

    if (article.datePublished) {
      const date = document.createElement('span');
      date.textContent = ` • ${this.formatDate(article.datePublished)}`;
      meta.appendChild(date);
    }

    if (article.authors && article.authors.length > 0) {
      const author = document.createElement('span');
      author.textContent = ` • ${article.authors.map((a) => a.name).join(', ')}`;
      meta.appendChild(author);
    }

    dialog.appendChild(meta);

    const actions = document.createElement('div');
    actions.className = 'rss-article-viewer-actions';

    const exportButton = document.createElement('button');
    exportButton.className = 'rss-action-button';
    exportButton.setAttribute('data-action', 'export-markdown');
    exportButton.textContent = 'Export Markdown';
    exportButton.addEventListener('click', () => this.exportArticleMarkdown(article, feed));
    actions.appendChild(exportButton);

    const originalButton = document.createElement('button');
    originalButton.className = 'rss-action-button';
    originalButton.setAttribute('data-action', 'open-original');
    originalButton.textContent = 'Open Original';
    originalButton.addEventListener('click', () => {
      // The action toggles between the two views: "Open Original" shows
      // the website, "Show Article" returns to the extracted body. It
      // used to call _showOriginalView unconditionally, so the flipped
      // "Show Article" button could never get back.
      if (overlay._viewerMode === 'original') {
        this._showArticleView(overlay);
      } else {
        this._showOriginalView(overlay, article.url);
      }
    });
    actions.appendChild(originalButton);

    const shareButton = document.createElement('button');
    shareButton.className = 'rss-action-button';
    shareButton.setAttribute('data-action', 'share-article');
    shareButton.textContent = 'Share';
    shareButton.addEventListener('click', () => this.shareArticle(article));
    actions.appendChild(shareButton);

    // The Read Later archive button, shown in the article header view:
    // flags the open article so it lands in the Read Later view.
    const readLaterViewerButton = document.createElement('button');
    readLaterViewerButton.className = 'rss-action-button rss-read-later-viewer-button';
    readLaterViewerButton.setAttribute('data-action', 'toggle-read-later');
    readLaterViewerButton.textContent = article.readLater ? 'Saved ✓' : 'Read Later';
    readLaterViewerButton.addEventListener('click', () => {
      this._toggleReadLater(article, feed, readLaterViewerButton);
    });
    actions.appendChild(readLaterViewerButton);

    dialog.appendChild(actions);

    const body = document.createElement('div');
    body.className = 'rss-article-viewer-body';
    body.tabIndex = -1;
    body.addEventListener('click', (event) => this._handleArticleBodyClick(event, article.url));

    const spinner = document.createElement('div');
    spinner.className = 'rss-article-viewer-loading';
    spinner.textContent = 'Extracting article content…';
    body.appendChild(spinner);

    // Wrapped in a container so the remaining viewer height is claimed
    // by a plain div (see _showOriginalView for why).
    const originalFrame = createOriginalSiteEmbed(article.url);
    const originalFrameContainer = document.createElement('div');
    originalFrameContainer.className = 'rss-article-viewer-embed';
    originalFrameContainer.appendChild(originalFrame);

    dialog.appendChild(body);
    dialog.appendChild(originalFrameContainer);
    overlay.appendChild(dialog);
    this.appendChild(overlay);

    overlay._articleBody = body;
    overlay._originalFrame = originalFrame;
    overlay._originalFrameContainer = originalFrameContainer;

    this.activeModal = overlay;
    this.lockBackgroundScroll();
    body.focus();

    if (this._findBar?.classList.contains('rss-find-bar--visible')) {
      this._runFind({ selectFirst: true });
    }

    return { overlay, body };
  }

  /**
   * Navigate an original-site embed to a URL.
   *
   * The embed is a <webview> in Electron and a sandboxed <iframe>
   * elsewhere (see src/lib/original-embed.js). When the site cannot be
   * shown in-app — a load failure in the webview case, or a framing
   * refusal (CSP frame-ancestors) in the iframe case — `onBlocked`
   * decides the fallback; the default fails silently (toast, viewer
   * closed, no external window: a dead page must not pop a browser
   * tab showing "site not found").
   *
   * @param {HTMLElement} embed - Embed from createOriginalSiteEmbed
   * @param {string} url - The original article URL
   * @param {Function} [onBlocked] - Alternate blocked fallback
   * @returns {void}
   */
  _navigateOriginalFrame(embed, url, onBlocked = null) {
    embed.addEventListener(ORIGINAL_EMBED_BLOCKED_EVENT, () => {
      if (onBlocked) {
        onBlocked();
        return;
      }
      // Fail silently: the page cannot be shown in-app (dead link, 404,
      // framing refusal). Close the viewer back to the feed without
      // opening a browser window — popping an external tab for a page
      // that no longer exists just shows a "site not found" error.
      this.showToast('This page cannot be shown in-app', 'info');
      this.closeModal();
    });
    navigateOriginalSiteEmbed(embed, url);
  }

  /**
   * Switch the article viewer to the original website view.
   *
   * Hides the extracted Markdown body and shows the original-site embed
   * (webview in Electron, sandboxed iframe elsewhere) loaded with the
   * article's original URL, keeping navigation inside the same window.
   *
   * @param {HTMLElement} overlay - The article viewer overlay
   * @param {string} url - The original article URL
   * @returns {void}
   */
  _showOriginalView(overlay, url) {
    overlay._viewerMode = 'original';
    overlay.classList.add('rss-viewer-mode-original');
    overlay._articleBody.style.display = 'none';
    overlay._originalFrameContainer.style.display = 'block';
    this._navigateOriginalFrame(overlay._originalFrame, url, () => {
      // The site refused to render in-app (dead link, 404, framing
      // refusal): fail silently back to the extracted article instead
      // of opening a browser window for a page that is not there.
      this._showArticleView(overlay);
      this.showToast('This page cannot be shown in-app', 'info');
    });

    // The back button now always closes the viewer, so expose a way back
    // to the extracted article through the "Open Original" action instead.
    const toggleButton = overlay.querySelector('[data-action="open-original"]');
    if (toggleButton) {
      toggleButton.textContent = 'Show Article';
    }
  }

  /**
   * Switch the article viewer back to the extracted Markdown view.
   *
   * Hides the original-site embed and restores the Markdown body.
   *
   * @param {HTMLElement} overlay - The article viewer overlay
   * @returns {void}
   */
  _showArticleView(overlay) {
    overlay._viewerMode = 'article';
    overlay.classList.remove('rss-viewer-mode-original');
    overlay._originalFrameContainer.style.display = 'none';
    overlay._articleBody.style.display = '';
    overlay._articleBody.focus();

    const toggleButton = overlay.querySelector('[data-action="open-original"]');
    if (toggleButton) {
      toggleButton.textContent = 'Open Original';
    }
  }

  /**
   * Render extracted Markdown content into the article viewer body.
   *
   * @param {HTMLElement} body
   * @param {object} article
   * @param {object} feed
   * @param {object} extracted
   * @returns {void}
   */
  renderArticleViewerContent(body, article, feed, extracted) {
    body.innerHTML = '';

    const content = document.createElement('article');
    content.className = 'rss-markdown-content';
    content.innerHTML = renderMarkdown(extracted.markdown);
    body.appendChild(content);

    if (this._findBar?.classList.contains('rss-find-bar--visible')) {
      this._runFind({ selectFirst: true });
    }
  }

  /**
   * Export an article as a Markdown file with extensive YAML front matter.
   *
   * @param {object} article
   * @param {object} feed
   * @returns {Promise<void>}
   */
  async exportArticleMarkdown(article, feed) {
    if (!isFileSystemAccessSupported()) {
      this.showToast('File System Access API not available', 'error');
      return;
    }

    try {
      this.showToast('Extracting article for export…');
      const extracted = await extractArticle(article.url);
      const frontMatter = generateFrontMatter(article, feed, extracted);
      const content = `${frontMatter}\n\n${extracted.markdown}`;
      const filename = this.generateArticleFilename(article, '.md');
      const name = await saveTextToDisk(filename, content, undefined, {
        rememberKey: 'markdown-export',
      });
      this.showToast(`Exported Markdown to ${name}`);
    } catch (error) {
      if (isUserCancellation(error)) return;
      console.error('Failed to export Markdown:', error);
      this.showToast(`Export failed: ${error.message}`, 'error');
    }
  }

  /**
   * Mark all articles in a feed as read.
   *
   * @param {string} feedID
   * @returns {Promise<void>}
   */
  async markAllFeedAsRead(feedID) {
    const feed = this.feeds.find((f) => f.feedID === feedID);
    if (!feed) return;

    try {
      for (const article of feed.articles) {
        if (!article.read) {
          await markArticleAsRead(feedID, article.articleID);
        }
      }
      for (const article of feed.articles) {
        article.read = true;
      }
      this.showToast(`Marked all ${feed.name || 'feed'} articles as read`);
      this.renderFeeds();
    } catch (error) {
      console.error('Failed to mark all feed read:', error);
    }
  }

  /**
   * Mark all articles in a feed as unread.
   *
   * @param {string} feedID
   * @returns {Promise<void>}
   */
  async markAllFeedAsUnread(feedID) {
    const feed = this.feeds.find((f) => f.feedID === feedID);
    if (!feed) return;

    try {
      for (const article of feed.articles) {
        if (article.read) {
          await markArticleAsUnread(feedID, article.articleID);
        }
      }
      for (const article of feed.articles) {
        article.read = false;
      }
      this.showToast(`Marked all ${feed.name || 'feed'} articles as unread`);
      this.renderFeeds();
    } catch (error) {
      console.error('Failed to mark all feed unread:', error);
    }
  }

  /**
   * Export the current subscription list as OPML to a file on disk.
   *
   * @async
   * @returns {Promise<void>}
   */
  async handleExportOPML() {
    if (!isFileSystemAccessSupported()) {
      this.showToast('File System Access API not available', 'error');
      return;
    }

    try {
      const opml = exportOPML(this.feeds, 'Aaron RSS subscriptions');
      const name = await saveOPMLToDisk('Aaron-RSS-subscriptions.opml', opml);
      this.showToast(`Exported ${name}`);
    } catch (error) {
      if (isUserCancellation(error)) return;
      this.showToast(`Export failed: ${error.message}`, 'error');
    }
  }

  /**
   * Import a subscription list from an OPML file on disk.
   *
   * Each discovered subscription is added as a feed. Once all feeds are
   * loaded, all feeds are refreshed from the network so the imported
   * subscriptions populate immediately.
   *
   * @async
   * @returns {Promise<void>}
   */
  async handleImportOPML() {
    if (!isFileSystemAccessSupported()) {
      this.showToast('File System Access API not available', 'error');
      return;
    }

    try {
      const { name, text } = await pickOPMLFileFromDisk();
      const subscriptions = parseOPML(text);

      if (subscriptions.length === 0) {
        this.showToast('No subscriptions found in OPML file', 'error');
        return;
      }

      const toast = showProgressToast(
        'opml-import',
        `Importing ${subscriptions.length} subscriptions…`
      );
      let added = 0;

      try {
        for (let i = 0; i < subscriptions.length; i++) {
          const subscription = subscriptions[i];
          toast.update(
            `Importing ${i + 1} of ${subscriptions.length}: ${subscription.name || subscription.url}`,
            Math.round(((i + 1) / subscriptions.length) * 100)
          );
          const feed = await addFeed(subscription.url, subscription.name);
          if (feed) {
            added++;
            // Restore the per-feed preference carried in the OPML.
            if (subscription.openOriginalByDefault !== undefined) {
              await updateFeedOpenOriginalByDefault(
                feed.feedID,
                subscription.openOriginalByDefault
              );
              feed.openOriginalByDefault = subscription.openOriginalByDefault;
            }
          }
        }
      } catch (importError) {
        toast.fail(`Import failed: ${importError.message}`);
        return;
      }

      toast.complete(`Imported ${added}/${subscriptions.length} subscriptions from ${name}`);
      await this.refreshFeeds();
      await this.handleRefreshAll();
    } catch (error) {
      if (isUserCancellation(error)) return;
      this.showToast(`Import failed: ${error.message}`, 'error');
    }
  }

  /**
   * Save an article as a Markdown file via the File System Access API.
   *
   * @param {object} article
   * @param {object} [feed] - The feed containing the article, used to
   *   fetch stored content on demand when the display load omitted it
   * @returns {Promise<void>}
   */
  async saveArticleToFile(article, feed) {
    if (!isFileSystemAccessSupported()) {
      this.showToast('File System Access API not available', 'error');
      return;
    }

    // Slim display loads omit content columns for regular articles; fetch
    // the stored content on demand so exports keep the Content section.
    let exportArticle = article;
    if (!article.contentText && !article.contentHTML && feed?.feedID && article.articleID) {
      try {
        const stored = await loadArticleContent(article.feedID, article.articleID);
        if (stored.contentText || stored.contentHTML) {
          exportArticle = { ...article, contentText: stored.contentText, contentHTML: stored.contentHTML };
        }
      } catch (error) {
        console.error('Failed to load article content for export:', error);
      }
    }

    const filename = this.generateArticleFilename(exportArticle);
    const content = this.generateArticleMarkdown(exportArticle);
    const bytes = new TextEncoder().encode(content);

    try {
      const name = await saveBytesToDisk(filename, bytes);
      this.showToast(`Saved ${name}`);
    } catch (error) {
      if (isUserCancellation(error)) return;
      this.showToast(`Save failed: ${error.message}`, 'error');
    }
  }

  /**
   * Generate a safe filename for an article.
   *
   * @param {object} article
   * @param {string} [extension='.md'] - File extension including the dot
   * @returns {string}
   */
  generateArticleFilename(article, extension = '.md') {
    const base = (article.title || 'untitled-article')
      .toString()
      .toLowerCase()
      .replace(/[^\w\s-]/g, '')
      .replace(/\s+/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '')
      .substring(0, 50)
      .replace(/-[^-]*$/, '');

    const date = new Date().toISOString().slice(0, 10);
    return `${base || 'untitled'}-${date}${extension}`;
  }

  /**
   * Generate Markdown content for an article.
   *
   * @param {object} article
   * @returns {string}
   */
  generateArticleMarkdown(article) {
    const lines = [];
    lines.push('---');
    lines.push(`title: ${JSON.stringify(article.title || 'Untitled')}`);
    lines.push(`source: RSS Feed`);
    lines.push(`url: ${JSON.stringify(article.url || article.externalURL || '')}`);
    if (article.authors?.length) {
      lines.push(`author: ${JSON.stringify(article.authors.map((a) => a.name).join(', '))}`);
    }
    if (article.datePublished) {
      lines.push(`published: ${article.datePublished.toISOString()}`);
    }
    lines.push(`imported: ${new Date().toISOString()}`);
    lines.push('---');
    lines.push('');

    if (article.title) {
      lines.push(`# ${article.title}`);
      lines.push('');
    }

    if (article.url) {
      lines.push(`**Original URL:** [${article.url}](${article.url})`);
      lines.push('');
    }

    if (article.summary && article.summary !== article.title) {
      lines.push('## Summary');
      lines.push('');
      lines.push(article.summary);
      lines.push('');
    }

    if (article.contentText || article.contentHTML) {
      lines.push('## Content');
      lines.push('');
      lines.push(article.contentText || stripHTML(article.contentHTML));
      lines.push('');
    }

    lines.push(`*Imported from ${article.feedURL || 'RSS feed'} on ${new Date().toLocaleDateString()}*`);
    return lines.join('\n');
  }

  /**
   * Copy the article's original URL to the clipboard.
   *
   * @param {object} article
   * @returns {Promise<void>}
   */
  async shareArticle(article) {
    if (!article?.url) {
      this.showToast('Article has no URL to share', 'error');
      return;
    }

    try {
      await navigator.clipboard.writeText(article.url);
      this.showToast('Copied URL to clipboard');
    } catch (error) {
      console.error('Failed to copy URL:', error);
      this.showToast('Failed to copy URL', 'error');
    }
  }

  /**
   * Update the status tag and reset its fade-out timer.
   *
   * The status tag sits in the right side of the footer and disappears
   * after 10 seconds of inactivity. Calling this method with new text
   * makes the tag visible again and restarts the timer.
   *
   * @param {string} text
   * @returns {void}
   */
  setStatus(text) {
    if (this.statusFadeTimeout) {
      clearTimeout(this.statusFadeTimeout);
    }

    this.statusLine.textContent = text;
    this.statusLine.classList.remove('rss-status-fade');

    this.statusFadeTimeout = setTimeout(() => {
      this.statusLine.classList.add('rss-status-fade');
    }, 10000);
  }

  /**
   * Display a toast message.
   *
   * @param {string} message
   * @param {'info'|'error'} [type='info']
   * @returns {void}
   */
  /**
   * Show a transient toast message.
   *
   * @param {string} message - The message to display
   * @param {string} [type] - Toast style ('info' or 'error')
   * @param {number} [duration=3000] - Milliseconds before the toast fades
   * @returns {void}
   */
  showToast(message, type = 'info', duration = 3000) {
    // Delegates to the central toast system so every toast in the app
    // shares one container, one style and one lifecycle.
    showAppToast(message, { type, duration });
  }

  /**
   * Format a date as a human-readable relative string.
   *
   * @param {Date} date
   * @returns {string}
   */
  formatDate(date) {
    const now = new Date();
    const diffMs = now.getTime() - new Date(date).getTime();
    const diffDays = Math.floor(diffMs / (1000 * 60 * 60 * 24));

    if (diffDays === 0) return 'Today';
    if (diffDays === 1) return 'Yesterday';
    if (diffDays < 7) return `${diffDays} days ago`;
    return new Date(date).toLocaleDateString();
  }

  /**
   * Install the global keyboard navigation listener.
   *
   * Uses the capture phase so it can inspect the command panel state
   * before the panel's own Escape handler runs.
   *
   * @returns {void}
   */
  _setupKeyboardNavigation() {
    if (this._keyboardHandler) {
      return;
    }
    this._keyboardHandler = (event) => this._handleKeyDown(event);
    document.addEventListener('keydown', this._keyboardHandler, true);

    // Full screen can end outside this component's toggles (macOS View
    // menu, F11), which also changes whether Escape must be captured
    // from the browser while Distraction Free Mode is on.
    this._fullScreenChangeHandler = () => this._updateEscapeCapture();
    document.addEventListener('fullscreenchange', this._fullScreenChangeHandler);

    // In Electron, key events targeting a cross-origin iframe never reach
    // this document, so Escape would stop working while focus sits inside
    // the "Open Original" website viewer — and inside its <webview> guest
    // they never even reach the main window's webContents. The main
    // process therefore relays Escape from both the window and every
    // webview guest over IPC (see electron/main.js and
    // electron/escape-forwarding.js); a timestamp guard in
    // _runEscapeAction() keeps the two delivery paths from double-firing.
    if (window.electron?.onEscapePressed) {
      window.electron.onEscapePressed(() => this._runEscapeAction());
    }

    // Escape pressed inside a same-origin "Open Original" guest page
    // arrives as a postMessage from the forwarder injected by
    // src/lib/original-embed.js (cross-origin guests refuse injection
    // and rely on the Electron IPC path above instead). event.source
    // is pinned to the active modal's embed so forged or stale
    // messages from other frames are ignored.
    this._originalEmbedMessageHandler = (event) => {
      const frame = this.activeModal?._originalFrame;
      if (frame && event.source === frame.contentWindow && isOriginalEmbedEscapeMessage(event.data)) {
        this._runEscapeAction();
      }
    };
    window.addEventListener('message', this._originalEmbedMessageHandler);

    // The native menu's "Quick Keys" item (Help menu) carries the
    // Cmd+?/Ctrl+? accelerator, so Electron consumes the keystroke before
    // this document sees it and asks the renderer to open the dialog over
    // IPC instead. Browsers (no Electron preload) take the keydown path in
    // _handleKeyDown below.
    if (window.electron?.onShowQuickKeys) {
      window.electron.onShowQuickKeys(() => this.showQuickKeysModal());
    }

    // Cloudflare-protected feeds (e.g. counterpunch.org) need a real
    // browser window to clear their bot challenge; the main process pops
    // one (usually hidden, occasionally visible) on the user's behalf.
    // Announce it so a surprise popup is never mistaken for misbehavior.
    if (window.electron?.onResolveChallengeStatus) {
      window.electron.onResolveChallengeStatus(({ stage }) => {
        if (stage === 'solving') {
          this.showToast('Cloudflare check detected — opening a window to clear it…', 'info', 10000);
        }
      });
    }
  }

  /**
   * Capture Escape from the browser while reading in Distraction Free
   * Mode full screen.
   *
   * A document shown through the Fullscreen API makes the browser
   * reserve Escape for leaving full screen — the keydown never reaches
   * _runEscapeAction(), so the article viewer could not be closed
   * without first dropping out of full screen. Locking Escape through
   * the Keyboard Lock API (web path only; see src/lib/escape-capture.js)
   * keeps full screen up and lets Escape navigate backwards as usual.
   *
   * @returns {Promise<void>}
   */
  async _updateEscapeCapture() {
    const capture = shouldCaptureEscape({
      distractionFree: this.distractionFree,
      fullScreen: isFullScreen(),
    });
    this._escapeCaptured = await syncEscapeCapture(
      navigator.keyboard,
      capture,
      this._escapeCaptured
    );
  }

  /**
   * Run the shared Escape-key behavior exactly once per physical press.
   *
   * Closes the find bar, closes the active modal, dismisses a floating
   * context menu, or jumps back to the top of the feed list depending on
   * current state. Electron delivers Escape both as a normal DOM keydown
   * (when the main document has focus) and as an IPC message (needed when
   * an iframe has focus), so presses that land within 250ms of each other
   * are treated as one physical key press.
   *
   * @returns {void}
   */
  _runEscapeAction() {
    const now = Date.now();
    if (now - (this._lastEscapeHandledAt || 0) < 250) {
      return;
    }
    this._lastEscapeHandledAt = now;

    if (this._findBar?.classList.contains('rss-find-bar--visible') && !this.activeModal) {
      this._closeFind();
      return;
    }
    if (this.activeModal) {
      if (this._isArticleViewerModal(this.activeModal)) {
        this._closeArticleViewerAndSelectNext();
      } else {
        this.closeModal();
      }
      return;
    }
    // A floating context menu (feed kebab menu, image context menu) is
    // transient UI like a dialog: Escape dismisses it without also moving
    // the feed selection.
    const openMenu = this.querySelector('.rss-kebab-menu');
    if (openMenu) {
      openMenu.remove();
      return;
    }
    // On the main feed page, jump to the top and select the first article.
    this._goToTopOfFeed();
  }

  /**
   * Handle global keydown events for keyboard navigation.
   *
   * Arrow keys move the selection through posts; Shift+Arrow jumps
   * between feeds. Enter opens the selected post. Escape closes the
   * article viewer and returns to the feed with the next post selected,
   * or, on the main feed page, re-sorts the feeds by unread count,
   * jumps to the top of the list, and selects the first article.
   *
   * @param {KeyboardEvent} event
   * @returns {void}
   */
  _handleKeyDown(event) {
    if (this._isCommandPanelOpen()) {
      return;
    }

    const isFindShortcut = (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f';

    if (event.key === 'Escape') {
      event.preventDefault();
      this._runEscapeAction();
      return;
    }

    if (isFindShortcut) {
      event.preventDefault();
      this._toggleFind();
      return;
    }

    // Distraction Free Mode: Cmd+D on macOS, Ctrl+D elsewhere. Deliberately
    // sits before the typing/modal guard — like the find shortcut — so the
    // display-mode toggle stays reachable from input fields and open
    // dialogs, including from inside the mode itself to leave it again.
    if (isDistractionFreeShortcutEvent(event)) {
      event.preventDefault();
      this.toggleDistractionFreeMode();
      return;
    }

    // Quick Keys reference: Cmd+? on macOS, Ctrl+? elsewhere. Deliberately
    // sits before the typing/modal guard so the reference stays reachable
    // from input fields and open dialogs, like the find shortcut.
    if (isQuickKeysEvent(event)) {
      event.preventDefault();
      this.showQuickKeysModal();
      return;
    }

    // F11 toggles full screen. Linux and Windows builds run without an
    // application menu, so Electron's `togglefullscreen` role is
    // unreachable there; F11 is the standard key users expect. Also
    // before the typing/modal guard so the toggle works from anywhere,
    // matching browser behavior.
    if (event.key === 'F11') {
      event.preventDefault();
      this.toggleFullScreen();
      return;
    }

    // Article font size: Cmd/Ctrl+Plus, Cmd/Ctrl+Minus, Cmd/Ctrl+0 reset.
    // Also before the typing/modal guard so the shortcut adjusts the open
    // article viewer regardless of focus, matching browser zoom.
    const fontAction = getArticleFontAction(event);
    if (fontAction) {
      event.preventDefault();
      this._handleArticleFontAction(fontAction);
      return;
    }

    // Undo the last "mark as read": Ctrl+Z on Linux/Windows, Cmd+Z on
    // macOS. Before the typing/modal guard so the undo works while the
    // article viewer is open, which is where most read marks happen.
    if ((event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey && event.key.toLowerCase() === 'z') {
      event.preventDefault();
      this.undoMarkAsRead();
      return;
    }

    if (this._isTypingInInput() || this.activeModal) {
      return;
    }

    if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (event.shiftKey) {
        this._selectNextFeed();
      } else {
        this._selectNextArticle();
      }
      return;
    }

    if (event.key === 'ArrowUp') {
      event.preventDefault();
      if (event.shiftKey) {
        this._selectPreviousFeed();
      } else {
        this._selectPreviousArticle();
      }
      return;
    }

    if (event.key === 'Enter') {
      event.preventDefault();
      this._openSelectedArticle();
      return;
    }

    if (event.key.toLowerCase() === 'm') {
      event.preventDefault();
      this._markSelectedArticleAsRead();
      return;
    }
  }

  // ============================================================================
  // Article font size
  // ============================================================================

  /**
   * Handle an article font size shortcut (increase / decrease / reset).
   *
   * Updates the clamped step in settings, persists it, and applies it to
   * the article viewer (or the whole component when no viewer is open, so
   * the next opened article uses the new size).
   *
   * @param {'increase'|'decrease'|'reset'} action
   * @returns {Promise<void>}
   */
  async _handleArticleFontAction(action) {
    const current = parseArticleFontStep(this.settings.articleFontStep);
    let next = current;
    if (action === 'increase') {
      next = clampArticleFontStep(current + 1);
    } else if (action === 'decrease') {
      next = clampArticleFontStep(current - 1);
    } else {
      next = ARTICLE_FONT_DEFAULT_STEP;
    }

    if (next === current) {
      // Already at the limit; nudge the user instead of silently doing nothing.
      this.showToast(
        action === 'reset'
          ? 'Article font already at default size'
          : `Article font size limit reached (${next > 0 ? '+' : ''}${next})`,
        'info'
      );
      return;
    }

    this.settings.articleFontStep = next;
    try {
      await saveSettings({ articleFontStep: next });
    } catch (error) {
      console.error('Failed to persist article font size:', error);
    }

    this._applyArticleFontStep();
    this.showToast(
      action === 'reset'
        ? 'Article font reset to default'
        : `Article font ${next > current ? 'increased' : 'decreased'} (${next > 0 ? '+' : ''}${next})`
    );
  }

  /**
   * Apply the current article font step to the DOM.
   *
   * Sets a `data-article-font-step` attribute on the component; the visual
   * scale lives in CSS (styles/rss-feed-component.css) so no inline styles
   * are needed. The article viewer body is the primary target, but the
   * attribute sits on the component so preview panes and the next opened
   * article pick it up too.
   *
   * @returns {void}
   */
  _applyArticleFontStep() {
    const step = parseArticleFontStep(this.settings.articleFontStep);
    this.setAttribute('data-article-font-step', articleFontStepAttrValue(step));
  }

  // ============================================================================
  // Find functionality
  // ============================================================================

  /**
   * Initialize the find feature state and UI.
   *
   * @returns {void}
   */
  _setupFind() {
    this._findState = {
      query: '',
      highlights: [],
      currentIndex: -1,
    };
    this._createFindBar();
  }

  /**
   * Build the find bar DOM and append it to the component.
   *
   * @returns {void}
   */
  _createFindBar() {
    const bar = document.createElement('div');
    bar.className = 'rss-find-bar';
    bar.setAttribute('role', 'search');
    bar.setAttribute('aria-label', 'Find in articles');

    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'rss-find-input';
    input.placeholder = 'Find in articles…';
    input.setAttribute('aria-label', 'Find query');
    input.addEventListener('input', () => {
      this._runFind({ selectFirst: true });
    });
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        this._closeFind();
        return;
      }
      if (event.key === 'Enter') {
        event.preventDefault();
        if (event.shiftKey) {
          this._findPrevious();
        } else {
          this._findNext();
        }
      }
    });
    bar.appendChild(input);
    this._findInput = input;

    const caseLabel = document.createElement('label');
    caseLabel.className = 'rss-find-case-label';
    caseLabel.title = 'Match case';
    const caseCheckbox = document.createElement('input');
    caseCheckbox.type = 'checkbox';
    caseLabel.appendChild(caseCheckbox);
    const caseText = document.createElement('span');
    caseText.textContent = 'Aa';
    caseLabel.appendChild(caseText);
    caseCheckbox.addEventListener('change', () => {
      this._runFind({ selectFirst: true });
    });
    bar.appendChild(caseLabel);
    this._findCaseCheckbox = caseCheckbox;

    const findNextButton = document.createElement('button');
    findNextButton.className = 'rss-find-button';
    findNextButton.textContent = 'Find Next';
    findNextButton.addEventListener('click', () => this._findNext());
    bar.appendChild(findNextButton);

    const findAllButton = document.createElement('button');
    findAllButton.className = 'rss-find-button rss-find-button-primary';
    findAllButton.textContent = 'Find All';
    findAllButton.addEventListener('click', () => this._findAll());
    bar.appendChild(findAllButton);

    const counter = document.createElement('span');
    counter.className = 'rss-find-counter';
    counter.textContent = '0/0';
    counter.setAttribute('aria-live', 'polite');
    bar.appendChild(counter);
    this._findCounter = counter;

    const closeButton = document.createElement('button');
    closeButton.className = 'rss-find-button';
    closeButton.textContent = '×';
    closeButton.setAttribute('aria-label', 'Close find');
    closeButton.addEventListener('click', () => this._closeFind());
    bar.appendChild(closeButton);

    this.appendChild(bar);
    this._findBar = bar;
  }

  /**
   * Show the find bar and focus the input.
   *
   * @returns {void}
   */
  _openFind() {
    if (this.activeModal && !this._isArticleViewerModal(this.activeModal)) {
      return;
    }
    this._findBar.classList.add('rss-find-bar--visible');
    this._focusFindInput();
    if (this._findInput.value) {
      this._runFind({ selectFirst: true });
    }
  }

  /**
   * Focus the find input once it is actually focusable.
   *
   * The find bar is revealed via a 200ms transition that includes
   * `visibility` (it starts at `visibility: hidden`), so a focus call
   * made while the bar is still hidden fails silently and the input
   * never receives focus. Poll until the bar reports itself visible —
   * normally the very next frame after the transition — then focus and
   * select the input. A final unconditional focus guards against
   * environments where the transition never runs.
   *
   * @returns {void}
   */
  _focusFindInput() {
    const focusWhenVisible = () => {
      if (getComputedStyle(this._findBar).visibility === 'visible') {
        this._findInput.focus();
        this._findInput.select();
        return true;
      }
      return false;
    };

    if (focusWhenVisible()) {
      return;
    }

    const start = performance.now();
    const tryFocus = () => {
      if (focusWhenVisible()) {
        return;
      }
      if (performance.now() - start < 500) {
        requestAnimationFrame(tryFocus);
        return;
      }
      this._findInput.focus();
      this._findInput.select();
    };
    requestAnimationFrame(tryFocus);
  }

  /**
   * Hide the find bar and clear highlights.
   *
   * @returns {void}
   */
  _closeFind() {
    if (!this._findBar) {
      return;
    }
    this._findBar.classList.remove('rss-find-bar--visible');
    this._clearFindHighlights();
    this._removeFindRail();
    if (this._findInput === document.activeElement) {
      this._findInput.blur();
    }
  }

  /**
   * Toggle the find bar open or closed.
   *
   * @returns {void}
   */
  _toggleFind() {
    if (this._findBar.classList.contains('rss-find-bar--visible')) {
      this._closeFind();
    } else {
      this._openFind();
    }
  }

  /**
   * Return the DOM element that should be searched.
   *
   * Returns the article viewer body when the viewer is open, the main
   * content area otherwise, and null when a blocking modal is open.
   *
   * @returns {HTMLElement|null}
   */
  _getFindContainer() {
    if (this.activeModal && this._isArticleViewerModal(this.activeModal)) {
      return this.activeModal.querySelector('.rss-article-viewer-body') || null;
    }
    if (this.activeModal) {
      return null;
    }
    return this.contentArea || null;
  }

  /**
   * Run a find pass against the current container.
   *
   * @param {object} [options]
   * @param {boolean} [options.selectFirst=false] - Jump to the first match.
   * @returns {void}
   */
  _runFind(options = {}) {
    const query = this._findInput.value;
    const container = this._getFindContainer();

    this._clearFindHighlights();
    this._removeFindRail();

    if (!query || !container) {
      this._findState.query = '';
      this._findState.highlights = [];
      this._findState.currentIndex = -1;
      this._updateFindCounter();
      return;
    }

    this._findState.query = query;
    this._findState.highlights = highlightMatches(container, query, {
      caseSensitive: this._findCaseCheckbox.checked,
    });

    if (this._findState.highlights.length > 0) {
      this._findState.currentIndex = options.selectFirst ? 0 : -1;
      if (options.selectFirst) {
        this._activateHighlight(0);
      }
    } else {
      this._findState.currentIndex = -1;
    }

    this._updateFindMarkers(container);
    this._updateFindCounter();
  }

  /**
   * Highlight all matches and jump to the first one.
   *
   * @returns {void}
   */
  _findAll() {
    this._runFind({ selectFirst: true });
  }

  /**
   * Jump to the next match, wrapping around to the first after the last.
   *
   * @returns {void}
   */
  _findNext() {
    if (
      this._findState.highlights.length === 0 ||
      this._findState.query !== this._findInput.value
    ) {
      this._runFind({ selectFirst: true });
      return;
    }
    const nextIndex =
      (this._findState.currentIndex + 1) % this._findState.highlights.length;
    this._activateHighlight(nextIndex);
  }

  /**
   * Jump to the previous match, wrapping around to the last before the first.
   *
   * @returns {void}
   */
  _findPrevious() {
    if (
      this._findState.highlights.length === 0 ||
      this._findState.query !== this._findInput.value
    ) {
      this._runFind({ selectFirst: true });
      return;
    }
    const prevIndex =
      (this._findState.currentIndex - 1 + this._findState.highlights.length) %
      this._findState.highlights.length;
    this._activateHighlight(prevIndex);
  }

  /**
   * Activate a specific match by index, scrolling it into view.
   *
   * @param {number} index
   * @returns {void}
   */
  _activateHighlight(index) {
    const highlights = this._findState.highlights;
    if (index < 0 || index >= highlights.length) {
      return;
    }

    const previous = highlights[this._findState.currentIndex];
    if (previous) {
      previous.classList.remove('rss-find-highlight-active');
    }

    this._findState.currentIndex = index;
    const current = highlights[index];
    current.classList.add('rss-find-highlight-active');
    current.scrollIntoView({ block: 'center', behavior: 'smooth' });

    this._updateFindCounter();
    this._updateActiveMarker();
  }

  /**
   * Update the match counter text.
   *
   * @returns {void}
   */
  _updateFindCounter() {
    const count = this._findState.highlights.length;
    const current = count > 0 ? this._findState.currentIndex + 1 : 0;
    this._findCounter.textContent = count > 0 ? `${current}/${count}` : '0/0';
  }

  /**
   * Render scrollbar markers for every match.
   *
   * @param {HTMLElement} container
   * @returns {void}
   */
  _updateFindMarkers(container) {
    this._removeFindRail();
    if (this._findState.highlights.length === 0) {
      return;
    }

    const isViewerBody = container.classList.contains('rss-article-viewer-body');
    const rail = document.createElement('div');
    rail.className = isViewerBody
      ? 'rss-find-rail rss-find-rail--viewer'
      : 'rss-find-rail';

    const scrollHeight = isViewerBody
      ? container.scrollHeight
      : document.documentElement.scrollHeight;

    for (let i = 0; i < this._findState.highlights.length; i++) {
      const highlight = this._findState.highlights[i];
      const marker = document.createElement('div');
      marker.className = 'rss-find-marker';
      marker.dataset.index = String(i);

      const offsetTop = isViewerBody
        ? highlight.offsetTop
        : highlight.getBoundingClientRect().top + window.scrollY;

      const pct = scrollHeight > 0 ? (offsetTop / scrollHeight) * 100 : 0;
      marker.style.top = `${Math.min(100, Math.max(0, pct))}%`;
      rail.appendChild(marker);
    }

    if (isViewerBody) {
      container.appendChild(rail);
    } else {
      document.body.appendChild(rail);
    }

    this._findRail = rail;
    this._updateActiveMarker();
  }

  /**
   * Remove the marker rail from the DOM.
   *
   * @returns {void}
   */
  _removeFindRail() {
    if (this._findRail) {
      this._findRail.remove();
      this._findRail = null;
    }
  }

  /**
   * Update marker colors to reflect the active match.
   *
   * @returns {void}
   */
  _updateActiveMarker() {
    if (!this._findRail) {
      return;
    }
    const markers = this._findRail.querySelectorAll('.rss-find-marker');
    markers.forEach((marker, index) => {
      marker.classList.toggle(
        'rss-find-marker-active',
        index === this._findState.currentIndex
      );
    });
  }

  /**
   * Remove all highlight marks from the document.
   *
   * @returns {void}
   */
  _clearFindHighlights() {
    clearHighlights();
    this._findState.highlights = [];
    this._findState.currentIndex = -1;
  }

  /**
   * Determine whether the command panel dialog is currently open.
   *
   * @returns {boolean}
   */
  _isCommandPanelOpen() {
    return Boolean(this.commandPanel?.dialog?.open);
  }

  /**
   * Determine whether the active element is a text input or similar
   * where arrow keys should have their normal editing meaning.
   *
   * @returns {boolean}
   */
  _isTypingInInput() {
    const active = document.activeElement;
    if (!active) {
      return false;
    }
    const tag = active.tagName;
    return (
      tag === 'INPUT' ||
      tag === 'TEXTAREA' ||
      tag === 'SELECT' ||
      active.isContentEditable
    );
  }

  /**
   * Determine whether a modal element is an article viewer.
   *
   * @param {HTMLElement} modal
   * @returns {boolean}
   */
  _isArticleViewerModal(modal) {
    return (
      modal.classList.contains('rss-article-viewer-overlay') ||
      modal.classList.contains('rss-original-viewer-overlay')
    );
  }

  /**
   * Return all visible article elements along with their feed/article ids.
   *
   * @returns {Array<{feedID: string, articleID: string, element: HTMLElement}>}
   */
  _getVisibleArticles() {
    return Array.from(this.querySelectorAll('.rss-article'))
      .map((element) => {
        // In the grouped view this is the .rss-feed block; in the timeline
        // it is the .rss-timeline-item wrapper. Both carry data-feed-id.
        const host = element.closest('[data-feed-id]');
        return {
          feedID: host?.getAttribute('data-feed-id') || '',
          articleID: element.getAttribute('data-article-id') || '',
          element,
        };
      })
      .filter((item) => item.feedID && item.articleID);
  }

  /**
   * Select an article by id, scrolling it into view.
   *
   * @param {string} feedID
   * @param {string} articleID
   * @returns {void}
   */
  _selectArticle(feedID, articleID) {
    this._clearSelection();

    // Works in both views: the grouped view nests .rss-article inside the
    // .rss-feed block, and the timeline nests it inside a .rss-timeline-item.
    const article = this.querySelector(
      `[data-feed-id="${CSS.escape(feedID)}"] .rss-article[data-article-id="${CSS.escape(articleID)}"]`
    );
    if (!article) {
      this._selectedArticle = null;
      return;
    }

    this._selectedArticle = { feedID, articleID };
    article.classList.add('rss-article-selected');
    article.focus();
    article.scrollIntoView({ block: 'nearest' });
  }

  /**
   * Re-apply the selected class after a fresh render.
   *
   * In windowed views the selected row may live outside the rendered
   * window; it is materialized first (re-centering the window) and then
   * scrolled minimally into view.
   *
   * @returns {void}
   */
  _restoreSelection() {
    if (!this._selectedArticle) {
      return;
    }
    const { feedID, articleID } = this._selectedArticle;
    const selector = `[data-feed-id="${CSS.escape(feedID)}"] .rss-article[data-article-id="${CSS.escape(articleID)}"]`;
    let article = this.querySelector(selector);
    if (!article && this._windowedEnsureArticleRendered(feedID, articleID)) {
      article = this.querySelector(selector);
      article?.scrollIntoView({ block: 'nearest' });
    }
    if (article) {
      article.classList.add('rss-article-selected');
    } else {
      this._selectedArticle = null;
    }
  }

  /**
   * Remove the selected class from the currently selected article.
   *
   * @returns {void}
   */
  _clearSelection() {
    const selected = this.querySelector('.rss-article-selected');
    if (selected) {
      selected.classList.remove('rss-article-selected');
    }
  }

  /**
   * Select the first visible unread article.
   *
   * @returns {void}
   */
  _selectFirstArticle() {
    const articles = this._getVisibleArticles();
    if (articles.length === 0) {
      this._selectedArticle = null;
      return;
    }
    const { feedID, articleID } = articles[0];
    this._selectArticle(feedID, articleID);
  }

  /**
   * Re-sort the feed list, scroll to the top, and select the first article.
   *
   * The selection is dropped before the re-render on purpose: the
   * windowed render re-centers its window around the selected article,
   * which materializes a top spacer as tall as everything above it. With
   * the old selection kept, that spacer would sit above the feed at the
   * top of the page and read as a huge blank band.
   *
   * @returns {void}
   */
  _goToTopOfFeed() {
    this._selectedArticle = null;
    this.feeds = sortFeedsByUnreadCount(this.feeds);
    this.renderFeeds();
    this._selectFirstArticle();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  /**
   * Select the first visible article only when nothing is currently selected.
   *
   * Skips selection while a modal is open so the feed list does not steal
   * focus from an active viewer or dialog.
   *
   * @returns {void}
   */
  _ensureFirstArticleSelected() {
    if (this._selectedArticle || this.activeModal) {
      return;
    }
    this._selectFirstArticle();
  }

  /**
   * Select the next visible article.
   *
   * In windowed views, stepping past the last rendered row first extends
   * the window so navigation can continue into unrendered items.
   *
   * @returns {void}
   */
  _selectNextArticle() {
    let articles = this._getVisibleArticles();
    if (articles.length === 0) {
      this._selectedArticle = null;
      return;
    }

    let index = 0;
    if (this._selectedArticle) {
      const found = articles.findIndex(
        (a) =>
          a.feedID === this._selectedArticle.feedID &&
          a.articleID === this._selectedArticle.articleID
      );
      if (found >= 0) {
        index = found;
      }
    }

    if (
      index >= articles.length - 1 &&
      this._windowedEnsureNavRoom('next')
    ) {
      articles = this._getVisibleArticles();
      if (articles.length === 0) {
        this._selectedArticle = null;
        return;
      }
      index = articles.findIndex(
        (a) =>
          a.feedID === this._selectedArticle?.feedID &&
          a.articleID === this._selectedArticle?.articleID
      );
      if (index < 0) {
        index = articles.length - 1;
      }
    }

    const nextIndex = Math.min(index + 1, articles.length - 1);
    const { feedID, articleID } = articles[nextIndex];
    this._selectArticle(feedID, articleID);
  }

  /**
   * Select the previous visible article.
   *
   * In windowed views, stepping above the first rendered row first
   * prepends a chunk so navigation can continue into unrendered items.
   *
   * @returns {void}
   */
  _selectPreviousArticle() {
    let articles = this._getVisibleArticles();
    if (articles.length === 0) {
      this._selectedArticle = null;
      return;
    }

    let index = articles.length - 1;
    if (this._selectedArticle) {
      const found = articles.findIndex(
        (a) =>
          a.feedID === this._selectedArticle.feedID &&
          a.articleID === this._selectedArticle.articleID
      );
      if (found >= 0) {
        index = found;
      }
    }

    if (index === 0 && this._selectedArticle && this._windowedEnsureNavRoom('prev')) {
      const first = articles[0];
      articles = this._getVisibleArticles();
      const found = articles.findIndex(
        (a) => a.feedID === first.feedID && a.articleID === first.articleID
      );
      index = found >= 0 ? found : 0;
    }

    const prevIndex = Math.max(index - 1, 0);
    const { feedID, articleID } = articles[prevIndex];
    this._selectArticle(feedID, articleID);
  }

  /**
   * Select the first visible article of the next feed.
   *
   * @returns {void}
   */
  _selectNextFeed() {
    const feeds = Array.from(this.querySelectorAll('.rss-feed'));
    if (feeds.length === 0) {
      return;
    }

    let startIndex = -1;
    if (this._selectedArticle) {
      startIndex = feeds.findIndex(
        (f) => f.getAttribute('data-feed-id') === this._selectedArticle.feedID
      );
    }

    for (let i = startIndex + 1; i < feeds.length; i++) {
      const feed = feeds[i];
      const details = feed.querySelector('.rss-feed-details');
      let firstArticle = feed.querySelector('.rss-article');
      if (!firstArticle) {
        // Windowed grouped view: the feed's rows may still be deferred.
        this._windowedEnsureFeedRendered(feed.getAttribute('data-feed-id'));
        firstArticle = feed.querySelector('.rss-article');
      }
      if (firstArticle) {
        if (details) {
          details.open = true;
        }
        const feedID = feed.getAttribute('data-feed-id');
        const articleID = firstArticle.getAttribute('data-article-id');
        this._selectArticle(feedID, articleID);
        return;
      }
    }
  }

  /**
   * Select the first visible article of the previous feed.
   *
   * @returns {void}
   */
  _selectPreviousFeed() {
    const feeds = Array.from(this.querySelectorAll('.rss-feed'));
    if (feeds.length === 0) {
      return;
    }

    let startIndex = feeds.length;
    if (this._selectedArticle) {
      startIndex = feeds.findIndex(
        (f) => f.getAttribute('data-feed-id') === this._selectedArticle.feedID
      );
    }

    for (let i = startIndex - 1; i >= 0; i--) {
      const feed = feeds[i];
      const details = feed.querySelector('.rss-feed-details');
      let firstArticle = feed.querySelector('.rss-article');
      if (!firstArticle) {
        // Windowed grouped view: the feed's rows may still be deferred.
        this._windowedEnsureFeedRendered(feed.getAttribute('data-feed-id'));
        firstArticle = feed.querySelector('.rss-article');
      }
      if (firstArticle) {
        if (details) {
          details.open = true;
        }
        const feedID = feed.getAttribute('data-feed-id');
        const articleID = firstArticle.getAttribute('data-article-id');
        this._selectArticle(feedID, articleID);
        return;
      }
    }
  }

  /**
   * Open the currently selected article in the viewer.
   *
   * @returns {Promise<void>}
   */
  async _openSelectedArticle() {
    if (!this._selectedArticle) {
      return;
    }
    const { feedID, articleID } = this._selectedArticle;
    const feed = this.feeds.find((f) => f.feedID === feedID);
    const article = this.findArticle(feedID, articleID);
    if (!feed || !article) {
      return;
    }

    this._lastViewedArticle = { feedID, articleID };
    this._nextArticleAfterViewed = this._findNextVisibleArticle(feedID, articleID);

    await this.openArticleViewer(article, feed);
  }

  /**
   * Return the article that follows the given article in the visible list.
   *
   * In windowed views, when the given article is the last rendered row,
   * the window is extended first so the survivor can be found.
   *
   * @param {string} feedID
   * @param {string} articleID
   * @returns {{feedID: string, articleID: string}|null}
   */
  _findNextVisibleArticle(feedID, articleID) {
    const find = () => {
      const articles = this._getVisibleArticles();
      const index = articles.findIndex(
        (a) => a.feedID === feedID && a.articleID === articleID
      );
      if (index >= 0 && index < articles.length - 1) {
        const next = articles[index + 1];
        return { feedID: next.feedID, articleID: next.articleID };
      }
      return null;
    };

    let result = find();
    if (!result && this._windowedEnsureNavRoom('next')) {
      result = find();
    }
    return result;
  }

  /**
   * Move the selection to the article that follows the given article,
   * falling back to the previous article when the given article is the
   * last visible one. This keeps a selection alive after the given
   * article is removed from the unread list.
   *
   * @param {string} feedID
   * @param {string} articleID
   * @returns {void}
   */
  _selectSurvivingArticle(feedID, articleID) {
    const nextArticle = this._findNextVisibleArticle(feedID, articleID);
    if (nextArticle) {
      this._selectedArticle = nextArticle;
    } else {
      const prevArticle = this._findPreviousVisibleArticle(feedID, articleID);
      this._selectedArticle = prevArticle;
    }
  }

  /**
   * Mark the currently selected article as read and move the selection
   * to the next unread article (or the previous one if it was the last).
   *
   * @returns {Promise<void>}
   */
  async _markSelectedArticleAsRead() {
    if (!this._selectedArticle) {
      return;
    }
    const { feedID, articleID } = this._selectedArticle;
    this._selectSurvivingArticle(feedID, articleID);
    await this.markAsRead(feedID, articleID);
  }

  /**
   * Return the article that precedes the given article in the visible list.
   *
   * @param {string} feedID
   * @param {string} articleID
   * @returns {{feedID: string, articleID: string}|null}
   */
  _findPreviousVisibleArticle(feedID, articleID) {
    const articles = this._getVisibleArticles();
    const index = articles.findIndex(
      (a) => a.feedID === feedID && a.articleID === articleID
    );
    if (index > 0) {
      const prev = articles[index - 1];
      return { feedID: prev.feedID, articleID: prev.articleID };
    }
    return null;
  }

  /**
   * Close the article viewer and select the next unread article.
   *
   * @returns {void}
   */
  _closeArticleViewerAndSelectNext() {
    this.closeModal();
    if (this._nextArticleAfterViewed) {
      const { feedID, articleID } = this._nextArticleAfterViewed;
      const details = this.querySelector(
        `.rss-feed[data-feed-id="${CSS.escape(feedID)}"] .rss-feed-details`
      );
      if (details) {
        details.open = true;
      }
      this._selectArticle(feedID, articleID);
    } else {
      this._selectFirstArticle();
    }
    this._nextArticleAfterViewed = null;
  }

  /**
   * Clean up timers and event listeners when the element is removed.
   *
   * @async
   * @returns {Promise<void>}
   */
  async disconnect() {
    this._stopAutoRefresh();

    if (this._visibilityHandler) {
      document.removeEventListener('visibilitychange', this._visibilityHandler);
      this._visibilityHandler = null;
    }

    if (this._keyboardHandler) {
      document.removeEventListener('keydown', this._keyboardHandler, true);
      this._keyboardHandler = null;
    }

    if (this._fullScreenChangeHandler) {
      document.removeEventListener('fullscreenchange', this._fullScreenChangeHandler);
      this._fullScreenChangeHandler = null;
    }

    if (this._originalEmbedMessageHandler) {
      window.removeEventListener('message', this._originalEmbedMessageHandler);
      this._originalEmbedMessageHandler = null;
    }
    if (this._escapeCaptured) {
      navigator.keyboard?.unlock();
      this._escapeCaptured = false;
    }

    if (this._documentClickHandler) {
      document.removeEventListener('click', this._documentClickHandler);
      this._documentClickHandler = null;
    }

    if (this.contentArea && this._contentClickHandler) {
      this.contentArea.removeEventListener('click', this._contentClickHandler);
      this._contentClickHandler = null;
      this.contentArea.innerHTML = '';
    }

    if (this._imageContextMenuHandler) {
      this.removeEventListener('contextmenu', this._imageContextMenuHandler);
      this._imageContextMenuHandler = null;
    }
    if (this._imageCtrlClickHandler) {
      this.removeEventListener('click', this._imageCtrlClickHandler);
      this._imageCtrlClickHandler = null;
    }

    this.closeModal();
    this.feeds = [];

    this._removeFindRail();
    if (this._findBar) {
      this._findBar.remove();
      this._findBar = null;
    }
  }
}

if (!customElements.get('rss-feed-component')) {
  customElements.define('rss-feed-component', RSSFeedComponent);
}
