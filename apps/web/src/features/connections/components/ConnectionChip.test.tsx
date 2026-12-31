import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CSSProperties } from 'react';
import { ConnectionChip } from './ConnectionChip';
import { salesSpaceColorVars } from '../lib/sales-space-color';
import { SalesSpaceTagsContext } from '../lib/sales-space-tags';
import { SYSTEM_CONNECTION_ID } from '../api/connections.types';
import { createAuthenticatedSessionAdapter, renderWithProviders } from '../../../test/test-utils';

const CONNECTION_ID = 'aa966882-0d21-4e2f-9d5a-71c4a5f14cfb';
const CHANNEL = { platformType: 'erli', label: 'Erli' };

describe('ConnectionChip', () => {
  afterEach(() => {
    cleanup();
  });

  it('should render the connection name on the face and the platform in the slide-out of one link', () => {
    renderWithProviders(
      <ConnectionChip connectionId={CONNECTION_ID} name="Erli Demo" channel={CHANNEL} />,
    );

    const link = screen.getByRole('link', { name: 'Erli Demo, Erli' });
    expect(link).toHaveAttribute('href', `/connections/${CONNECTION_ID}`);
    expect(link).toHaveClass('connection-chip--name-first');
    expect(link.querySelector('.connection-chip__face')).toHaveTextContent(/^Erli Demo$/);
    // The platform stays in the DOM; only its visibility is animated on hover.
    expect(link.querySelector('.connection-chip__reveal')).toHaveTextContent(/^Erli$/);
    expect(link).toHaveAttribute('data-channel', 'erli');
    // The slide-out says it on hover; a native title would stack a second tooltip on top.
    expect(link).not.toHaveAttribute('title');
  });

  it('should show the registry short label in the slide-out and the full label in the accessible name when one is declared', () => {
    renderWithProviders(
      <ConnectionChip
        connectionId={CONNECTION_ID}
        name="Subiekt GT Demo"
        channel={{
          platformType: 'subiekt-gt',
          label: 'Subiekt GT (Sfera GT bridge)',
          shortLabel: 'Subiekt GT',
        }}
      />,
    );

    const link = screen.getByRole('link', { name: 'Subiekt GT Demo, Subiekt GT (Sfera GT bridge)' });
    expect(link.querySelector('.connection-chip__reveal')).toHaveTextContent(/^Subiekt GT$/);
  });

  it('should keep the full label in the slide-out when no short label is declared', () => {
    renderWithProviders(
      <ConnectionChip
        connectionId={CONNECTION_ID}
        name="KSeF Demo"
        channel={{ platformType: 'ksef', label: 'KSeF (e-invoicing)' }}
      />,
    );

    expect(screen.getByRole('link').querySelector('.connection-chip__reveal')).toHaveTextContent(
      /^KSeF \(e-invoicing\)$/,
    );
  });

  it('should not mark a sandbox connection on the chip, so a list row keeps its name (#4564)', () => {
    // A caller still holding the old `environment` field: the chip ignores it.
    const legacyChannel = { platformType: 'allegro', label: 'Allegro', environment: 'sandbox' };
    renderWithProviders(
      <ConnectionChip connectionId={CONNECTION_ID} name="Allegro test" channel={legacyChannel} />,
    );

    const link = screen.getByRole('link', { name: 'Allegro test, Allegro' });
    expect(link.querySelector('.connection-chip__face')).toHaveTextContent(/^Allegro test$/);
    expect(link.querySelector('.connection-chip__reveal')).toHaveTextContent(/^Allegro$/);
    expect(link).not.toHaveTextContent(/sandbox/i);
  });

  it('should keep the platform on the face when the surface already prints the name', () => {
    renderWithProviders(
      <ConnectionChip
        connectionId={CONNECTION_ID}
        name="Erli Demo"
        channel={CHANNEL}
        lead="platform"
      />,
    );

    const link = screen.getByRole('link', { name: 'Erli Demo, Erli' });
    expect(link).not.toHaveClass('connection-chip--name-first');
    expect(link.querySelector('.connection-chip__platform')).toHaveTextContent(/^Erli$/);
    expect(link.querySelector('.connection-chip__reveal')).toHaveTextContent(/^Erli Demo$/);
  });

  it('should not render a link when already on the connection page', () => {
    renderWithProviders(
      <ConnectionChip connectionId={CONNECTION_ID} name="Erli Demo" channel={CHANNEL} />,
      { route: `/connections/${CONNECTION_ID}` },
    );

    expect(screen.queryByRole('link')).toBeNull();
    expect(screen.getByText('Erli Demo')).toBeInTheDocument();
  });

  it('should render Unknown with the raw id in the title when the connection did not resolve', () => {
    renderWithProviders(
      <ConnectionChip connectionId={CONNECTION_ID} name={null} channel={CHANNEL} />,
    );

    const link = screen.getByRole('link');
    expect(link).toHaveTextContent('Unknown');
    expect(link.querySelector('.connection-chip__face')).toHaveTextContent(/^Unknown$/);
    expect(link).toHaveAttribute('title', CONNECTION_ID);
    expect(link).toHaveClass('connection-chip--unknown');
  });

  it('should render a busy placeholder instead of Unknown while loading', () => {
    renderWithProviders(
      <ConnectionChip connectionId={CONNECTION_ID} name={null} loading channel={CHANNEL} />,
    );

    expect(screen.queryByText('Unknown')).toBeNull();
    expect(screen.getByText('…')).toHaveAttribute('aria-busy', 'true');
    expect(screen.getByText('…')).toHaveClass('connection-chip__label');
  });

  it('should render System without a link for the placeholder connection id', () => {
    renderWithProviders(
      <ConnectionChip connectionId={SYSTEM_CONNECTION_ID} name={null} channel={CHANNEL} />,
    );

    expect(screen.queryByRole('link')).toBeNull();
    expect(screen.getByText('System')).toBeInTheDocument();
  });

  it('should show the name on the face with no slide-out when no platform label is known', () => {
    renderWithProviders(
      <ConnectionChip
        connectionId={CONNECTION_ID}
        name="Erli Demo"
        channel={{ platformType: undefined, label: undefined }}
      />,
    );

    const link = screen.getByRole('link', { name: 'Erli Demo' });
    expect(link).toHaveClass('connection-chip--name-only');
    expect(link.querySelector('.connection-chip__reveal')).toBeNull();
    expect(link).not.toHaveAttribute('data-channel');
  });

  it('should render the face alone as a plain element when static, with no slide-out and no link', () => {
    renderWithProviders(
      <ConnectionChip static connectionId={CONNECTION_ID} name="Erli Demo" channel={CHANNEL} />,
    );

    expect(screen.queryByRole('link')).toBeNull();
    const chip = screen.getByText('Erli Demo').closest('.connection-chip');
    expect(chip).toHaveClass('connection-chip--static');
    expect(chip?.querySelector('.connection-chip__reveal')).toBeNull();
    expect(chip).toHaveAttribute('data-channel', 'erli');
  });

  it('should show the name and the platform side by side with no link when expanded', () => {
    renderWithProviders(
      <ConnectionChip expanded connectionId={CONNECTION_ID} name="Erli Demo" channel={CHANNEL} />,
    );

    expect(screen.queryByRole('link')).toBeNull();
    const chip = screen.getByText('Erli Demo').closest('.connection-chip');
    expect(chip).toHaveClass('connection-chip--expanded');
    expect(chip).not.toHaveClass('connection-chip--link');
    expect(chip?.querySelector('.connection-chip__reveal')).toHaveTextContent('Erli');
  });

  it('should link to the given path with the given label and report the navigation', async () => {
    const onNavigate = vi.fn();
    renderWithProviders(
      <ConnectionChip
        connectionId={CONNECTION_ID}
        name="Erli Demo"
        channel={CHANNEL}
        to="/x?scope=1"
        linkLabel="Open Erli Demo"
        onNavigate={onNavigate}
      />,
    );

    const link = screen.getByRole('link', { name: 'Open Erli Demo' });
    expect(link).toHaveAttribute('href', '/x?scope=1');
    await userEvent.click(link);
    expect(onNavigate).toHaveBeenCalledTimes(1);
  });

  // #4340: a packer has no dashboard to open, so the chip is a plain label for it.
  it('should render a static face with no link when the session is bench-only', async () => {
    renderWithProviders(
      <ConnectionChip connectionId={CONNECTION_ID} name="InPost (sandbox)" channel={CHANNEL} />,
      {
        sessionAdapter: createAuthenticatedSessionAdapter({
          id: 'user_2',
          username: 'packer',
          email: 'packer@example.com',
          role: 'packer',
          permissions: ['bench:write'],
          analyticsConsent: false,
        }),
      },
    );

    // The session hydrates asynchronously; until then the chip cannot know the role.
    await waitFor(() => {
      expect(screen.queryByRole('link')).toBeNull();
    });
    expect(screen.getByText('InPost (sandbox)').closest('.connection-chip')).toHaveClass(
      'connection-chip--static',
    );
  });

  it('should place the floating slide-out against the face in zoomed CSS pixels', () => {
    renderWithProviders(
      <ConnectionChip connectionId={CONNECTION_ID} name="InPost" channel={CHANNEL} floatReveal />,
    );
    const link = screen.getByRole('link');
    const face = link.querySelector<HTMLElement>('.connection-chip__face')!;
    const reveal = link.querySelector<HTMLElement>('.connection-chip__reveal')!;
    const box = (left: number, top: number, width: number, height: number): DOMRect =>
      ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top }) as DOMRect;
    face.getBoundingClientRect = (): DOMRect => box(200, 100, 90, 22);
    // At --reveal-x/y 0 the reveal lands at its containing block's origin (40, 10); zoom 1.125.
    reveal.getBoundingClientRect = (): DOMRect => box(40, 10, 60, 22);
    Object.defineProperty(reveal, 'currentCSSZoom', { value: 1.125 });

    fireEvent.pointerEnter(link);

    expect(link.dataset.side).toBe('right');
    // Face right 290 - 12 overlap = 278 on screen, (278 - 40) / 1.125 in CSS px.
    expect(link.style.getPropertyValue('--reveal-x')).toBe(`${(278 - 40) / 1.125}px`);
    expect(link.style.getPropertyValue('--reveal-y')).toBe(`${(100 - 10) / 1.125}px`);
  });

  it('should stay a link for an admin session', async () => {
    renderWithProviders(
      <ConnectionChip connectionId={CONNECTION_ID} name="InPost (sandbox)" channel={CHANNEL} />,
      { sessionAdapter: createAuthenticatedSessionAdapter() },
    );

    expect(await screen.findByRole('link')).toHaveAttribute('href', `/connections/${CONNECTION_ID}`);
  });

  describe('with a sales space', () => {
    const TAGS = new Map([
      [CONNECTION_ID, { name: 'Sklep Ani', style: salesSpaceColorVars('#c2416b') as CSSProperties }],
    ]);
    const chip = (onNavigate?: () => void): HTMLElement => {
      renderWithProviders(
        <SalesSpaceTagsContext.Provider value={TAGS}>
          <ConnectionChip connectionId={CONNECTION_ID} name="Erli Demo" channel={CHANNEL} onNavigate={onNavigate} />
        </SalesSpaceTagsContext.Provider>,
      );
      return screen.getByRole('link', { name: 'Sklep Ani, Erli Demo, Erli' });
    };

    it('should carry the colour and the name of the sales space', () => {
      const link = chip();
      expect(link.style.getPropertyValue('--sales-space-hue-light')).toBe('#c2416b');
      expect(link.querySelector('.connection-chip__tab')).toHaveTextContent('Sklep Ani');
    });

    it('should show the names on the first tap and follow the link on the second', () => {
      const onNavigate = vi.fn();
      const link = chip(onNavigate);
      const tap = (): void => {
        fireEvent.pointerDown(link, { pointerType: 'touch' });
        fireEvent.click(link);
      };
      tap();
      expect(link).toHaveClass('is-open');
      fireEvent.pointerDown(document.body, { pointerType: 'touch' });
      expect(link).not.toHaveClass('is-open');
      tap();
      expect(onNavigate).not.toHaveBeenCalled();
      tap();
      expect(onNavigate).toHaveBeenCalledTimes(1);
    });

    it('should follow the link at once with a mouse', () => {
      const onNavigate = vi.fn();
      const link = chip(onNavigate);
      fireEvent.pointerDown(link, { pointerType: 'mouse' });
      fireEvent.click(link);
      expect(onNavigate).toHaveBeenCalledTimes(1);
    });
  });
});
