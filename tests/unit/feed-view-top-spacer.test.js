/**
 * Feed View Top Spacer Unit Tests
 *
 * The windowed timeline stands in for rows above the rendered window
 * with a top spacer. When the window is re-centered around a selected
 * article far down the list, that spacer can grow to tens of thousands
 * of pixels — if the page stays scrolled to the top at that moment, the
 * feed appears to start below a huge blank band. These tests guard the
 * source contracts that keep the feed starting immediately:
 *
 * 1. `_flatResetWindow` scrolls the target row into view after
 *    re-centering the window, so the estimated spacer is never left
 *    visible above the viewport.
 * 2. `_goToTopOfFeed` drops the selection before re-rendering, so the
 *    fresh window starts at item 0 with an empty spacer.
 *
 * The scroll behavior itself is covered end-to-end in
 * tests/e2e/feed-view-top-spacer.spec.js.
 */

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const componentPath = fileURLToPath(new URL('../../src/rss-feed-component.js', import.meta.url));
const componentSource = readFileSync(componentPath, 'utf8');

describe('windowed render re-centering', () => {
  it('scrolls the target row into view after re-centering the window', () => {
    const resetBody = componentSource.match(
      /_flatResetWindow\(centerIndex\) \{[\s\S]*?\n  \}/
    );
    expect(resetBody).toBeTruthy();
    // The scroll must reference the rendered wrapper for the target
    // index and happen synchronously (behavior: 'auto'), so the
    // estimated top spacer is never left visible at the old position.
    expect(resetBody[0]).toContain('flat.wrappers[centerIndex - flat.start]');
    expect(resetBody[0]).toContain("scrollIntoView({ block: 'center', behavior: 'auto' })");
  });

  it('go-to-top drops the selection before the re-render', () => {
    const goToTopBody = componentSource.match(/_goToTopOfFeed\(\) \{[\s\S]*?\n  \}/);
    expect(goToTopBody).toBeTruthy();
    // The selection must be cleared before renderFeeds(): the windowed
    // render re-centers around the selected article and would
    // materialize a top spacer as tall as everything above it.
    const clearIndex = goToTopBody[0].indexOf('this._selectedArticle = null;');
    const renderIndex = goToTopBody[0].indexOf('this.renderFeeds();');
    expect(clearIndex).toBeGreaterThanOrEqual(0);
    expect(renderIndex).toBeGreaterThan(clearIndex);
  });
});
