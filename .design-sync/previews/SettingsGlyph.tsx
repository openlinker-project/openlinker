// Ported from libs/ui/src/components/settings-glyph/settings-glyph.stories.tsx (the design book) for design-sync.
import type { CSSProperties } from 'react';
import { SettingsGlyph } from '@openlinker/ui';
import type { SettingsGlyphName } from '@openlinker/ui';


const names: SettingsGlyphName[] = ['sliders', 'coins', 'pin', 'route', 'document', 'users', 'tag', 'mail', 'send', 'key', 'window', 'chart', 'sparkle', 'blocklist'];
const row: CSSProperties = { display: 'flex', flexWrap: 'wrap', gap: 16, alignItems: 'center' };

export const AllGlyphs = () => (
    <div style={row}>
      {names.map((n) => (
        <span key={n} title={n}>
          <SettingsGlyph name={n} />
        </span>
      ))}
    </div>
  );
export const Large = () => <SettingsGlyph name="coins" size={40} />;
