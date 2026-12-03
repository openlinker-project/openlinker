/**
 * Every story renders inside the same providers the app gives a component: a router
 * (six components use router hooks) and the English labels.
 */
import type { Preview } from '@storybook/react-vite';
import { MemoryRouter } from 'react-router-dom';

import { DEFAULT_UI_LABELS, UiLabelsProvider } from '../src';
import './preview.css';

const preview: Preview = {
  decorators: [
    (Story) => (
      <MemoryRouter>
        <UiLabelsProvider labels={DEFAULT_UI_LABELS}>
          <div style={{ padding: 24, background: 'var(--bg-canvas)' }}>
            <Story />
          </div>
        </UiLabelsProvider>
      </MemoryRouter>
    ),
  ],
  parameters: {
    layout: 'fullscreen',
    controls: { expanded: true },
    a11y: { test: 'error' },
  },
};

export default preview;
