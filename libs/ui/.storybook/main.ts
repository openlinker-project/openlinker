/**
 * Storybook for @openlinker/ui: the design book.
 *
 * Stories sit next to their component (`src/components/<name>/<name>.stories.tsx`).
 * `staticDirs` serves the app's self-hosted IBM Plex faces at `/fonts`, the same
 * url the app uses.
 */
import type { StorybookConfig } from '@storybook/react-vite';

const config: StorybookConfig = {
  framework: { name: '@storybook/react-vite', options: {} },
  stories: ['../src/**/*.stories.@(ts|tsx)', '../src/**/*.mdx'],
  addons: ['@storybook/addon-docs', '@storybook/addon-a11y'],
  staticDirs: [{ from: '../../../apps/web/public/fonts', to: '/fonts' }],
  typescript: { reactDocgen: 'react-docgen-typescript' },
};

export default config;
