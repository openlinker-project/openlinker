/**
 * ConnectionLogo tests (#4437, round 11): an issuer is a circle, a channel a rounded square, and
 * the letter never drops below 11 px.
 */
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { ConnectionLogo } from './connection-name';

afterEach(cleanup);

const INFAKT = { name: 'Biuro Nowak', platformType: 'infakt', platformLabel: 'inFakt' };
const ALLEGRO = { name: 'Sklep główny', platformType: 'allegro', platformLabel: 'Allegro' };

describe('ConnectionLogo', () => {
  it('should draw an issuer as a circle and a channel as a square tile', () => {
    const { container } = render(
      <>
        <ConnectionLogo connection={INFAKT} prov />
        <ConnectionLogo connection={ALLEGRO} />
      </>
    );
    const [issuer, channel] = container.querySelectorAll('.sd-logo');
    expect(issuer).toHaveClass('sd-logo--prov');
    expect(channel).not.toHaveClass('sd-logo--prov');
  });

  it('should keep the letter at 11 px or more on the smallest tile', () => {
    const { container } = render(<ConnectionLogo connection={INFAKT} size={16} />);
    expect((container.querySelector('.sd-logo') as HTMLElement).style.fontSize).toBe('11px');
  });
});
