/**
 * The package's English labels and the app's English `ui` catalog are one text
 *
 * `@openlinker/ui` prints `DEFAULT_UI_LABELS` when no provider is mounted
 * (Storybook, other projects), and the app feeds its own `ui` translations to
 * the provider. If the two drift, a component reads one way in the design book
 * and another way in the product, so every group the package declares must
 * match `locales/en/ui.json` key for key and word for word.
 */
import { DEFAULT_UI_LABELS } from '@openlinker/ui';
import { describe, expect, it } from 'vitest';

import enUi from '../../locales/en/ui.json';

const catalog = enUi as Record<string, unknown>;

describe('DEFAULT_UI_LABELS', () => {
  it.each(Object.keys(DEFAULT_UI_LABELS))('should match locales/en/ui.json for the "%s" group', (group) => {
    expect(catalog[group]).toEqual(DEFAULT_UI_LABELS[group as keyof typeof DEFAULT_UI_LABELS]);
  });
});
