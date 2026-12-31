/**
 * SettingsGlyph stories: the full glyph set and a size override.
 */
import type { Meta, StoryObj } from '@storybook/react-vite';
import type { CSSProperties } from 'react';
import { SettingsGlyph } from '../../index';
import type { SettingsGlyphName } from '../../index';

const meta: Meta = { title: 'Components/SettingsGlyph', component: SettingsGlyph, tags: ['autodocs'] };
export default meta;
type Story = StoryObj;

const names: SettingsGlyphName[] = ['sliders', 'coins', 'pin', 'route', 'document', 'users', 'tag', 'mail', 'send', 'key', 'window', 'chart', 'sparkle', 'blocklist'];
const row: CSSProperties = { display: 'flex', flexWrap: 'wrap', gap: 16, alignItems: 'center' };

export const AllGlyphs: Story = {
  render: () => (
    <div style={row}>
      {names.map((n) => (
        <span key={n} title={n}>
          <SettingsGlyph name={n} />
        </span>
      ))}
    </div>
  ),
};
export const Large: Story = { render: () => <SettingsGlyph name="coins" size={40} /> };
