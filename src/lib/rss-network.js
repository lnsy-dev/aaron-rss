/**
 * RSS Network Helpers
 *
 * Thin wrapper around HTTP requests for RSS discovery and parsing.
 * In Electron the renderer loads from the custom `app://` origin, so
 * renderer-side fetch() is subject to CORS. The app therefore uses the
 * preload bridge (window.electron.fetchText) for all network requests in
 * Electron; the main process answers over Chromium's network stack
 * (net.fetch) and handles Cloudflare-protected sites by clearing their
 * challenge in a window once (see electron/challenge-bypass.js).
 * Outside Electron (e.g. webpack dev server or tests) it falls back to
 * the standard fetch() API.
 */

/**
 * Cloudflare challenge detection shared with the main process.
 *
 * Imported from electron/challenge-detect.js so renderer and main use
 * one sniffing implementation — the previous byte-identical twin
 * drifted the moment either copy changed. Re-exported so existing
 * imports of these names from this module keep working.
 */
import { isCloudflareChallenge, describeFailureReason } from '../../electron/challenge-detect.js';

export { isCloudflareChallenge, describeFailureReason };

/**
 * Detect whether the current runtime is Electron.
 *
 * @returns {boolean}
 */
function isElectron() {
  return typeof navigator !== 'undefined' && navigator.userAgent.includes('Electron');
}

/**
 * Normalize a user-supplied URL for fetching.
 *
 * Trims whitespace and prepends `https://` when the input has no
 * scheme, so entries like "example.com/feed" do not get resolved as
 * relative URLs (which would 404 against the app origin) or rejected
 * outright by main-process fetch.
 *
 * @param {string} url - Raw URL, possibly scheme-less
 * @returns {string} Absolute URL when parsable, otherwise the input
 */
export function normalizeFeedURL(url) {
  const trimmed = (url || '').trim();
  if (!trimmed) {
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    return parsed.href;
  } catch {
    return `https://${trimmed}`;
  }
}

/**
 * Read the content-type header off a fetch response.
 *
 * @param {Response|object} response - A fetch Response (or test mock)
 * @returns {string} The content-type, or '' when unavailable
 */
function responseContentType(response) {
  return response.headers?.get?.('content-type') || '';
}

/**
 * Bridge-backed fetch with Cloudflare challenge retry.
 *
 * Subclasses of behavior shared by fetchText and fetchBytes: when the
 * main-process bridge reports a challenge response, ask it to clear the
 * challenge by visiting the URL in a window (usually hidden; sometimes
 * interactive), then retry the original request once. Clearance cookies
 * persist in the session, so the retry — and all later requests —
 * succeed.
 *
 * Pass `{ clearChallenges: false }` for callers that must stay fast and
 * window-free (article extraction): the bridge then skips its hidden
 * auto-solve too, and no resolveFeedChallenge retry happens — the
 * challenge response comes back as-is for the caller to react to.
 *
 * @param {string} url - Absolute URL to fetch.
 * @param {'fetchText'|'fetchBytes'} bridgeMethod - Bridge call to make.
 * @param {{clearChallenges?: boolean}} [options] - Fetch behavior flags.
 * @returns {Promise<{ok: boolean, status: number, text?: string, buffer?: Uint8Array, contentType?: string}>}
 *   The response from the bridge, or a failed stub when unavailable.
 */
async function bridgeFetchWithChallengeRetry(url, bridgeMethod, { clearChallenges = true } = {}) {
  const electron = typeof window !== 'undefined' ? window.electron : null;
  if (!electron || typeof electron[bridgeMethod] !== 'function') {
    throw new Error('Electron fetch bridge is not available. Cannot fetch from the renderer.');
  }

  let response = await electron[bridgeMethod](url, { clearChallenges });

  if (clearChallenges && isCloudflareChallenge(response) && typeof electron.resolveFeedChallenge === 'function') {
    const { cleared } = await resolveChallengeOnce(electron, url);
    if (cleared) {
      response = await electron[bridgeMethod](url, { clearChallenges });
    }
  }

  return response;
}

/**
 * How long a failed interactive solve suppresses further interactive
 * solves for the same origin (see resolveChallengeOnce).
 */
const INTERACTIVE_SOLVE_FAILURE_COOLDOWN_MS = 60000;

// Origin -> shared in-flight interactive solve, and origin ->
// timestamp (ms) of the last failed interactive solve.
const inFlightInteractiveSolves = new Map();
const lastFailedInteractiveSolveAt = new Map();

/**
 * Ask the main process to clear a challenge, once per origin at a time.
 *
 * The main process already dedupes concurrent solves, but its
 * single-flight ends as soon as a solve finishes — so the many
 * sequential probes of feed discovery (homepage check, HTML link
 * validation, common-path guesses, subdomain variations) each
 * re-triggered a full interactive solve, visibly opening the site in
 * windows again and again when the challenge would not clear.
 * Concurrent calls for one origin now share a single solve, and
 * probes after a failed solve wait out a short cooldown before the
 * windows are offered again; the challenge response is returned
 * as-is meanwhile so discovery can move on to its next candidate.
 * A later user-initiated retry (after the cooldown) solves normally,
 * and a successful solve clears the failure record.
 *
 * @param {object} electron - The preload bridge (window.electron).
 * @param {string} url - Absolute URL whose challenge should be cleared.
 * @returns {Promise<{cleared: boolean}>} The shared solve outcome.
 */
async function resolveChallengeOnce(electron, url) {
  let origin = url;
  try {
    origin = new URL(url).origin;
  } catch {
    // Keep the raw URL as the dedupe key for unparsable input.
  }

  const lastFailedAt = lastFailedInteractiveSolveAt.get(origin);
  if (lastFailedAt && Date.now() - lastFailedAt < INTERACTIVE_SOLVE_FAILURE_COOLDOWN_MS) {
    return { cleared: false };
  }

  if (inFlightInteractiveSolves.has(origin)) {
    return inFlightInteractiveSolves.get(origin);
  }

  const job = (async () => {
    const { cleared } = await electron.resolveFeedChallenge(url).catch(() => ({ cleared: false }));
    if (cleared) {
      lastFailedInteractiveSolveAt.delete(origin);
    } else {
      lastFailedInteractiveSolveAt.set(origin, Date.now());
    }
    return { cleared };
  })().finally(() => {
    inFlightInteractiveSolves.delete(origin);
  });
  inFlightInteractiveSolves.set(origin, job);
  return job;
}

/**
 * Fetch the raw bytes of a URL.
 *
 * In Electron this goes through the main-process bridge to avoid CORS
 * (article images rarely carry CORS headers). Outside Electron it falls
 * back to the standard fetch() API in the renderer.
 *
 * @param {string} url - The URL to fetch
 * @returns {Promise<{ok: boolean, status: number, buffer?: Uint8Array, contentType?: string}>}
 */
export async function fetchBytes(url) {
  url = normalizeFeedURL(url);
  if (isElectron()) {
    return bridgeFetchWithChallengeRetry(url, 'fetchBytes');
  }

  try {
    const response = await fetch(normalizeFeedURL(url));
    const buffer = new Uint8Array(await response.arrayBuffer());
    return {
      ok: response.ok,
      status: response.status,
      buffer,
      contentType: responseContentType(response),
    };
  } catch (error) {
    return { ok: false, status: 0, contentType: '' };
  }
}

/**
 * Fetch the text body of a URL.
 *
 * In Electron this always goes through the main-process bridge to avoid
 * CORS. It never uses the renderer's fetch() in Electron. When the
 * response is a Cloudflare challenge, the challenge is cleared in a
 * window once and the request retried (see bridgeFetchWithChallengeRetry)
 * — unless `options.clearChallenges` is false, which fetches as-is with
 * no solver involvement at all.
 *
 * @param {string} url - The URL to fetch
 * @param {{clearChallenges?: boolean}} [options] - Fetch behavior flags.
 * @returns {Promise<{ok: boolean, status: number, text: string, contentType: string}>}
 */
export async function fetchText(url, options = {}) {
  url = normalizeFeedURL(url);
  if (isElectron()) {
    return bridgeFetchWithChallengeRetry(url, 'fetchText', options);
  }

  try {
    const response = await fetch(normalizeFeedURL(url));
    const text = await response.text();
    return {
      ok: response.ok,
      status: response.status,
      text,
      contentType: responseContentType(response),
    };
  } catch (error) {
    return { ok: false, status: 0, text: error.message, contentType: '' };
  }
}
