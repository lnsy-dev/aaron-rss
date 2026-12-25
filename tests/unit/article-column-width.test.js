/**
 * Article Reading Column Width CSS Unit Tests
 *
 * Ctrl+Plus / Ctrl+Minus (article font size) scale the reader body's
 * font-size through the data-article-font-step rules. The reading
 * column must grow and shrink with them: the `max-width: 66ch` cap and
 * the scaled font-size must live on the SAME element, because a ch unit
 * is resolved against the element's own font.
 *
 * That coupling is what went wrong in the social viewer before the
 * full-width root post fix: its cap sat on an ancestor whose font never
 * scaled, so the text grew inside a pinned narrow column. These tests
 * guard the article reader against the same regression.
 */

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const cssPath = fileURLToPath(new URL('../../styles/rss-feed-component.css', import.meta.url));
const css = readFileSync(cssPath, 'utf8');

/** Selector prefix every font-step scaling rule must carry. */
const STEP_PREFIX = 'rss-feed-component[data-article-font-step]:not([data-article-font-step="step0"])';

/**
 * Extract a rule block by its selector from the stylesheet.
 *
 * @param {string} selector The full selector text, ending in " {".
 * @returns {string} The rule text including braces, or '' when missing.
 */
function ruleFor(selector) {
  const start = css.indexOf(`${selector} {`);
  if (start === -1) {
    return '';
  }
  const end = css.indexOf('\n}', start);
  return end === -1 ? '' : css.slice(start, end + 2);
}

describe('article reading column width CSS', () => {
  it('caps the reader column in ch units on the reader element itself', () => {
    const rule = ruleFor('.rss-markdown-content');
    expect(rule).toBeTruthy();
    // ch is resolved against the element's own font, so a ch cap is the
    // only measure that follows the font steps automatically.
    expect(rule).toContain('max-width: 66ch');
  });

  it('scales the reader font on the same element that carries the ch cap', () => {
    // The scaling selector must end at .rss-markdown-content — if the
    // font-size moved to a descendant, the element's own font (and with
    // it the 66ch column) would stop following the zoom.
    const rule = ruleFor(`${STEP_PREFIX} .rss-markdown-content`);
    expect(rule).toBeTruthy();
    expect(rule).toContain('font-size: calc(var(--article-font-scale) * var(--font-size-body))');
  });

  it('keeps every heading scaling rule inside the column element', () => {
    // Headings scale within the column too; none of the font-step rules
    // may restyle a wrapper that would re-anchor the ch measure.
    for (const level of ['h1', 'h2', 'h3']) {
      const rule = ruleFor(`${STEP_PREFIX} .rss-markdown-content ${level}`);
      expect(rule).toBeTruthy();
      expect(rule).toContain('--article-font-scale');
    }
  });

  it('scales the social comment font on the same element as its ch cap', () => {
    // The reply thread uses the same pattern: cap and scaled font on
    // one element, so its column grows with the zoom as well.
    const capRule = ruleFor('.rss-social-comment');
    expect(capRule).toContain('max-width: 66ch');

    const scaleRule = ruleFor(`${STEP_PREFIX} .rss-social-comment`);
    expect(scaleRule).toBeTruthy();
    expect(scaleRule).toContain('font-size: calc(var(--article-font-scale) * var(--font-size-body) * 0.8)');
  });
});
