import { describe, expect, it } from 'vitest';
import { UI_ICON_NAMES, uiIcon } from '../../src/ui/Icons';

describe('Alpine Toy Gloss vector icon library', () => {
  it('renders crisp aria-hidden SVG markup for every icon with zero emojis', () => {
    expect(UI_ICON_NAMES.length).toBeGreaterThanOrEqual(24);
    for (const name of UI_ICON_NAMES) {
      const svg = uiIcon(name, 'md');
      expect(svg).toMatch(/^<svg class="ui-ico ui-ico-md" viewBox="0 0 24 24" fill="none" aria-hidden="true">.*<\/svg>$/);
      expect(svg).not.toMatch(/[\u{1F300}-\u{1FAFF}]/u);
    }
  });
});
