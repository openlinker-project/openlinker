import { fireEvent, render as renderInRouter, screen, waitFor } from '@testing-library/react';
import type { ReactElement } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import type { Connection } from '../../../features/connections';
import { ShoperConnectionActions } from './shoper-connection-actions';

const mutateAsync = vi.hoisted(() => vi.fn());
const showToast = vi.hoisted(() => vi.fn());
vi.mock('../../../features/connections', () => ({
  useConfigureWebhooksMutation: () => ({ isPending: false, mutateAsync }),
}));
vi.mock('../../../shared/ui/toast-provider', () => ({ useToast: () => ({ showToast }) }));

// The row navigates from its error toast, so it needs a router.
function render(ui: ReactElement): ReturnType<typeof renderInRouter> {
  return renderInRouter(<MemoryRouter>{ui}</MemoryRouter>);
}

function connection(enabledCapabilities: string[], config: Record<string, unknown> = {}): Connection {
  return { id: 'c1', enabledCapabilities, config } as unknown as Connection;
}

describe('ShoperConnectionActions', () => {
  it('should disable the button when neither Order source nor Product master is enabled', () => {
    render(<ShoperConnectionActions connection={connection(['InventoryMaster'])} />);
    expect(screen.getByRole('button', { name: 'Configure webhooks' })).toBeDisabled();
  });

  it('should enable the button when only Product master is enabled, for product webhooks', () => {
    render(<ShoperConnectionActions connection={connection(['ProductMaster'])} />);
    expect(screen.getByRole('button', { name: 'Configure webhooks' })).toBeEnabled();
  });

  it('should enable the button when Order source is enabled', () => {
    render(<ShoperConnectionActions connection={connection(['OrderSource'])} />);
    expect(screen.getByRole('button', { name: 'Configure webhooks' })).toBeEnabled();
  });

  it('should offer re-configuring when webhooks are already configured', () => {
    render(
      <ShoperConnectionActions
        connection={connection(['OrderSource'], { webhooksConfigured: true })}
      />,
    );
    expect(screen.getByRole('button', { name: 'Re-configure webhooks' })).toBeEnabled();
  });

  it('should name the missing callback URL and offer a way to the field when setup fails without it (#4451)', async () => {
    showToast.mockClear();
    mutateAsync.mockRejectedValueOnce(new Error('Set the OpenLinker callback URL on the connection-edit page before configuring webhooks.'));
    render(<ShoperConnectionActions connection={connection(['OrderSource'])} />);

    fireEvent.click(screen.getByRole('button', { name: 'Configure webhooks' }));

    await waitFor(() => expect(showToast).toHaveBeenCalled());
    const toast = showToast.mock.calls[0][0] as { description: string; action?: { label: string } };
    expect(toast.description).toMatch(/no saved OL callback URL/);
    expect(toast.action?.label).toBe('Go to the field');
  });

  it('should keep the server message and offer no shortcut when setup fails for another reason', async () => {
    showToast.mockClear();
    mutateAsync.mockRejectedValueOnce(new Error('Shoper answered 401 Unauthorized'));
    render(<ShoperConnectionActions connection={connection(['OrderSource'])} />);

    fireEvent.click(screen.getByRole('button', { name: 'Configure webhooks' }));

    await waitFor(() => expect(showToast).toHaveBeenCalled());
    const toast = showToast.mock.calls[0][0] as { description: string; action?: unknown };
    expect(toast.description).not.toMatch(/no saved OL callback URL/);
    expect(toast.action).toBeUndefined();
  });

  it('should show where Shoper will send events once the callback URL is saved (#4451)', () => {
    render(
      <ShoperConnectionActions
        connection={connection(['OrderSource'], { openlinkerCallbackBaseUrl: 'https://api.shop.example/' })}
      />,
    );
    expect(screen.getByText('POST https://api.shop.example/webhooks/shoper/c1')).toBeInTheDocument();
  });

  it('should say the callback URL is missing and link to the field', () => {
    render(<ShoperConnectionActions connection={connection(['OrderSource'])} />);
    expect(screen.getByText(/OL callback URL is missing/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Go to the field' })).toHaveAttribute('href', '/connections/c1/edit');
  });
});
