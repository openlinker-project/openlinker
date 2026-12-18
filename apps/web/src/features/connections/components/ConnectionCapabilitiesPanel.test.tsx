import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createAuthenticatedSessionAdapter,
  createMockApiClient,
  renderWithProviders,
  sampleConnection,
} from '../../../test/test-utils';
import { ConnectionCapabilitiesPanel, capabilityToggleTestId } from './ConnectionCapabilitiesPanel';
import type { Connection } from '../api/connections.types';
import { getMessages } from '../../../shared/i18n';

describe('ConnectionCapabilitiesPanel', () => {
  afterEach(cleanup);

  it('renders one switch per supported capability, checked when enabled', () => {
    const connection: Connection = {
      ...sampleConnection,
      supportedCapabilities: ['ProductMaster', 'OrderSource'],
      enabledCapabilities: ['ProductMaster'],
    };
    renderWithProviders(<ConnectionCapabilitiesPanel connection={connection} />);

    expect(screen.getByRole('switch', { name: /^Product catalog$/ })).toBeChecked();
    expect(screen.getByRole('switch', { name: /^Order source$/ })).not.toBeChecked();
    expect(screen.getByText(/1 of 2 enabled/)).toBeInTheDocument();
  });

  it('says the catalogue comes from elsewhere when a shop that brings in orders has the catalogue role off (#4452)', () => {
    const connection: Connection = {
      ...sampleConnection,
      name: 'My Shoper',
      supportedCapabilities: ['ProductMaster', 'OrderSource'],
      enabledCapabilities: ['OrderSource'],
    };
    renderWithProviders(<ConnectionCapabilitiesPanel connection={connection} />);

    expect(screen.getByTestId('capability-catalogue-elsewhere')).toHaveTextContent(
      'Off: products, prices and descriptions do not come from My Shoper.'
    );
  });

  it('does not say the catalogue comes from elsewhere while the catalogue role is on (#4452)', () => {
    const connection: Connection = {
      ...sampleConnection,
      supportedCapabilities: ['ProductMaster', 'OrderSource'],
      enabledCapabilities: ['ProductMaster', 'OrderSource'],
    };
    renderWithProviders(<ConnectionCapabilitiesPanel connection={connection} />);

    expect(screen.queryByTestId('capability-catalogue-elsewhere')).not.toBeInTheDocument();
  });

  it('disables ProductPublisher while ProductMaster is on and explains why (#3985)', () => {
    const connection: Connection = {
      ...sampleConnection,
      supportedCapabilities: ['ProductMaster', 'ProductPublisher'],
      enabledCapabilities: ['ProductMaster'],
    };
    renderWithProviders(<ConnectionCapabilitiesPanel connection={connection} />);

    expect(screen.getByRole('switch', { name: /^Shop listings$/ })).toBeDisabled();
    expect(screen.getByText(/published products would be read back/)).toBeInTheDocument();
    expect(screen.queryByTestId('capability-legacy-conflict')).not.toBeInTheDocument();
  });

  it('disables the catalogue role while offers are on for a marketplace that creates offers (#4182)', () => {
    const connection: Connection = {
      ...sampleConnection,
      supportedCapabilities: ['ProductMaster', 'OfferManager', 'OfferCreator'],
      enabledCapabilities: ['OfferManager'],
    };
    renderWithProviders(<ConnectionCapabilitiesPanel connection={connection} />);

    expect(screen.getByRole('switch', { name: /^Product catalog$/ })).toBeDisabled();
    expect(
      screen.getByText(/Unavailable while Marketplace offers is selected/)
    ).toBeInTheDocument();
  });

  it('warns once on a connection that already holds both, and keeps both toggleable (#3985)', () => {
    const connection: Connection = {
      ...sampleConnection,
      supportedCapabilities: ['ProductMaster', 'ProductPublisher'],
      enabledCapabilities: ['ProductMaster', 'ProductPublisher'],
    };
    renderWithProviders(<ConnectionCapabilitiesPanel connection={connection} />);

    expect(screen.getByTestId('capability-legacy-conflict')).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: /^Shop listings$/ })).toBeEnabled();
    expect(screen.getByRole('switch', { name: /^Product catalog$/ })).toBeEnabled();
  });

  it('does not show the master/publisher warning for a legacy InventoryMaster + OfferManager pair', () => {
    const connection: Connection = {
      ...sampleConnection,
      supportedCapabilities: ['InventoryMaster', 'OfferManager'],
      enabledCapabilities: ['InventoryMaster', 'OfferManager'],
    };
    renderWithProviders(<ConnectionCapabilitiesPanel connection={connection} />);

    expect(screen.queryByTestId('capability-legacy-conflict')).not.toBeInTheDocument();
  });

  it('calls update mutation with new set when a capability is toggled', async () => {
    const update = vi.fn().mockResolvedValue({ ...sampleConnection });
    const apiClient = createMockApiClient({ connections: { update } });

    const connection: Connection = {
      ...sampleConnection,
      supportedCapabilities: ['ProductMaster', 'OrderSource'],
      enabledCapabilities: ['ProductMaster'],
    };
    renderWithProviders(<ConnectionCapabilitiesPanel connection={connection} />, {
      apiClient,
    });

    fireEvent.click(screen.getByRole('switch', { name: /^Order source$/ }));
    // Enabling order reading asks where to start first.
    fireEvent.click(await screen.findByRole('button', { name: 'Enable order reading' }));

    await waitFor(() =>
      expect(update).toHaveBeenCalledWith(
        connection.id,
        expect.objectContaining({
          enabledCapabilities: expect.arrayContaining(['ProductMaster', 'OrderSource']),
          orderSyncStart: { mode: 'now' },
        })
      )
    );
  });

  it('sends the chosen start when order reading is switched on', async () => {
    const update = vi.fn().mockResolvedValue({ ...sampleConnection });
    const apiClient = createMockApiClient({
      connections: { update },
      adapters: {
        list: vi.fn().mockResolvedValue([
          {
            adapterKey: sampleConnection.adapterKey,
            platformType: sampleConnection.platformType,
            isDefault: true,
            orderSyncStartModes: ['now', 'all'],
          },
        ]),
      },
    });
    const connection: Connection = {
      ...sampleConnection,
      supportedCapabilities: ['ProductMaster', 'OrderSource'],
      enabledCapabilities: ['ProductMaster'],
    };
    renderWithProviders(<ConnectionCapabilitiesPanel connection={connection} />, { apiClient });

    fireEvent.click(screen.getByRole('switch', { name: /^Order source$/ }));
    fireEvent.click(await screen.findByRole('radio', { name: /Every order the shop has/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Enable order reading' }));

    await waitFor(() =>
      expect(update).toHaveBeenCalledWith(
        connection.id,
        expect.objectContaining({ orderSyncStart: { mode: 'all' } })
      )
    );
  });

  it('enables order reading at once when the adapter offers no start choice', async () => {
    const update = vi.fn().mockResolvedValue({ ...sampleConnection });
    const apiClient = createMockApiClient({
      connections: { update },
      adapters: {
        list: vi.fn().mockResolvedValue([
          {
            adapterKey: sampleConnection.adapterKey,
            platformType: sampleConnection.platformType,
            isDefault: true,
            orderSyncStartModes: [],
          },
        ]),
      },
    });
    const connection: Connection = {
      ...sampleConnection,
      supportedCapabilities: ['ProductMaster', 'OrderSource'],
      enabledCapabilities: ['ProductMaster'],
    };
    renderWithProviders(<ConnectionCapabilitiesPanel connection={connection} />, { apiClient });

    await waitFor(() => expect(apiClient.adapters.list).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 0));
    fireEvent.click(screen.getByRole('switch', { name: /^Order source$/ }));

    await waitFor(() => expect(update).toHaveBeenCalled());
    expect(update.mock.calls[0][1]).not.toHaveProperty('orderSyncStart');
  });

  it('names each role once as a switch, with no separate badge row (#4451)', () => {
    const connection: Connection = {
      ...sampleConnection,
      supportedCapabilities: ['ProductMaster', 'InventoryMaster'],
      enabledCapabilities: ['ProductMaster'],
    };
    renderWithProviders(<ConnectionCapabilitiesPanel connection={connection} />);

    expect(screen.queryByLabelText('Supported capabilities')).toBeNull();
    expect(screen.getAllByRole('switch')).toHaveLength(2);
    expect(screen.getByRole('switch', { name: /^Product catalog$/ })).toBeChecked();
  });

  it('shows a warning when no capabilities are enabled', () => {
    const connection: Connection = {
      ...sampleConnection,
      supportedCapabilities: ['ProductMaster'],
      enabledCapabilities: [],
    };
    renderWithProviders(<ConnectionCapabilitiesPanel connection={connection} />);

    expect(screen.getByText(/No capabilities enabled/)).toBeInTheDocument();
  });

  it('renders the mutation error in an Alert when update fails', async () => {
    const update = vi.fn().mockRejectedValue(new Error('API update failed'));
    const apiClient = createMockApiClient({ connections: { update } });

    const connection: Connection = {
      ...sampleConnection,
      supportedCapabilities: ['ProductMaster', 'OrderSource'],
      enabledCapabilities: ['ProductMaster'],
    };
    renderWithProviders(<ConnectionCapabilitiesPanel connection={connection} />, {
      apiClient,
    });

    fireEvent.click(screen.getByRole('switch', { name: /^Order source$/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Enable order reading' }));

    expect(await screen.findByText(/Unable to update capabilities/)).toBeInTheDocument();
    expect(screen.getByText(getMessages('errors').status.other)).toBeInTheDocument();
  });

  it('shows a notice when there are no supported capabilities', () => {
    const connection: Connection = {
      ...sampleConnection,
      supportedCapabilities: [],
      enabledCapabilities: [],
    };
    renderWithProviders(<ConnectionCapabilitiesPanel connection={connection} />);

    expect(screen.getByText(/no capabilities available to toggle/)).toBeInTheDocument();
  });

  it('renders a switch for an Invoicing-only connection instead of the fallback notice', () => {
    const connection: Connection = {
      ...sampleConnection,
      supportedCapabilities: ['Invoicing'],
      enabledCapabilities: ['Invoicing'],
    };
    renderWithProviders(<ConnectionCapabilitiesPanel connection={connection} />);

    expect(screen.getByRole('switch', { name: /^Invoice issuing$/ })).toBeChecked();
    expect(screen.getByText(/1 of 1 enabled/)).toBeInTheDocument();
    expect(screen.queryByText(/no capabilities available to toggle/)).not.toBeInTheDocument();
  });

  it('names the role in operator words in the confirmation toast', async () => {
    const update = vi.fn().mockResolvedValue({ ...sampleConnection });
    const connection: Connection = {
      ...sampleConnection,
      supportedCapabilities: ['ProductMaster', 'InventoryMaster'],
      enabledCapabilities: ['InventoryMaster'],
    };
    renderWithProviders(<ConnectionCapabilitiesPanel connection={connection} />, {
      apiClient: createMockApiClient({ connections: { update } }),
    });

    fireEvent.click(screen.getByRole('switch', { name: /^Product catalog$/ }));

    expect(await screen.findByText('Product catalog enabled.')).toBeInTheDocument();
  });

  it('disables OfferManager with an explanation while InventoryMaster is enabled', () => {
    const connection: Connection = {
      ...sampleConnection,
      supportedCapabilities: ['ProductMaster', 'InventoryMaster', 'OfferManager'],
      enabledCapabilities: ['ProductMaster', 'InventoryMaster'],
    };
    renderWithProviders(<ConnectionCapabilitiesPanel connection={connection} />);

    expect(screen.getByRole('switch', { name: /^Marketplace offers$/ })).toBeDisabled();
    expect(screen.getByText(/Unavailable while Stock levels is selected/)).toBeInTheDocument();
    // The non-conflicting switches stay operable.
    expect(screen.getByRole('switch', { name: /^Product catalog$/ })).toBeEnabled();
  });

  it('disables InventoryMaster with an explanation while OfferManager is enabled', () => {
    const connection: Connection = {
      ...sampleConnection,
      supportedCapabilities: ['InventoryMaster', 'OfferManager'],
      enabledCapabilities: ['OfferManager'],
    };
    renderWithProviders(<ConnectionCapabilitiesPanel connection={connection} />);

    expect(screen.getByRole('switch', { name: /^Stock levels$/ })).toBeDisabled();
    expect(screen.getByText(/Unavailable while Marketplace offers is selected/)).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: /^Marketplace offers$/ })).toBeEnabled();
  });

  it('keeps both pair members enabled for unchecking when neither is enabled', () => {
    const connection: Connection = {
      ...sampleConnection,
      supportedCapabilities: ['InventoryMaster', 'OfferManager'],
      enabledCapabilities: [],
    };
    renderWithProviders(<ConnectionCapabilitiesPanel connection={connection} />);

    expect(screen.getByRole('switch', { name: /^Stock levels$/ })).toBeEnabled();
    expect(screen.getByRole('switch', { name: /^Marketplace offers$/ })).toBeEnabled();
  });

  it('renders togglable switches for ProductPublisher and CategoryProvisioner (shop-listing caps)', () => {
    const connection: Connection = {
      ...sampleConnection,
      supportedCapabilities: ['ProductPublisher', 'CategoryProvisioner'],
      enabledCapabilities: ['ProductPublisher'],
    };
    renderWithProviders(<ConnectionCapabilitiesPanel connection={connection} />);

    expect(screen.getByRole('switch', { name: /^Shop listings$/ })).toBeChecked();
    expect(screen.getByRole('switch', { name: /^Category setup$/ })).not.toBeChecked();
    expect(screen.getByText(/1 of 2 enabled/)).toBeInTheDocument();
    expect(screen.queryByText(/no capabilities available to toggle/)).not.toBeInTheDocument();
  });

  // #3192 - the hooks and the note a sales-document connection's edit page is
  // driven by. `renderWithProviders` defaults to an ANONYMOUS session; none of
  // these is permission-gated, and the two that would be (the switches) are
  // already exercised ungated by the tests above.
  describe('sales-document surfaces (#3192)', () => {
    const dualRoleConnection: Connection = {
      ...sampleConnection,
      supportedCapabilities: ['Fiscalization', 'Invoicing'],
      enabledCapabilities: ['Fiscalization', 'Invoicing'],
    };

    it('names each toggle by its capability, lowercased', () => {
      renderWithProviders(<ConnectionCapabilitiesPanel connection={dualRoleConnection} />);

      expect(screen.getByTestId('capability-toggle-fiscalization')).toBeChecked();
      expect(screen.getByTestId('capability-toggle-invoicing')).toBeChecked();
      // The helper and the rendered attribute are one rule, not two.
      expect(capabilityToggleTestId('Invoicing')).toBe('capability-toggle-invoicing');
    });

    it('carries the enabled count under a stable hook', () => {
      renderWithProviders(<ConnectionCapabilitiesPanel connection={dualRoleConnection} />);

      expect(screen.getByTestId('capability-count')).toHaveTextContent('2 of 2 enabled');
    });

    it('drives the toggle it names', async () => {
      const update = vi.fn().mockResolvedValue({ ...sampleConnection });
      const apiClient = createMockApiClient({ connections: { update } });
      renderWithProviders(
        <ConnectionCapabilitiesPanel
          connection={{ ...dualRoleConnection, enabledCapabilities: ['Fiscalization'] }}
        />,
        { apiClient }
      );

      fireEvent.click(screen.getByTestId('capability-toggle-invoicing'));

      await waitFor(() =>
        expect(update).toHaveBeenCalledWith(
          dualRoleConnection.id,
          expect.objectContaining({
            enabledCapabilities: expect.arrayContaining(['Fiscalization', 'Invoicing']),
          })
        )
      );
    });

    it('states that enabling a role routes nothing to it', () => {
      renderWithProviders(<ConnectionCapabilitiesPanel connection={dualRoleConnection} />);

      const note = screen.getByTestId('capability-routing-note');
      expect(note).toHaveTextContent('Enabling a role does not route anything to it');
      expect(note).toHaveTextContent('per country');
      expect(within(note).getByRole('link', { name: 'Sales documents routing' })).toHaveAttribute(
        'href',
        '/settings/sales-documents'
      );
    });

    // Keyed on SUPPORTED, not ENABLED: the note answers "what does turning
    // this on do", which is asked before it is turned on.
    it('shows the note on a connection that supports the role but has it off', () => {
      renderWithProviders(
        <ConnectionCapabilitiesPanel
          connection={{ ...dualRoleConnection, enabledCapabilities: [] }}
        />
      );

      expect(screen.getByTestId('capability-routing-note')).toBeInTheDocument();
    });

    // "issue invoices" would be plainly false on a receipts-only connection,
    // which is what a fiscalization provider's connection is until an operator
    // enables its second role.
    it('names what the connection would actually issue', () => {
      renderWithProviders(
        <ConnectionCapabilitiesPanel
          connection={{
            ...sampleConnection,
            supportedCapabilities: ['Fiscalization'],
            enabledCapabilities: ['Fiscalization'],
          }}
        />
      );

      const note = screen.getByTestId('capability-routing-note');
      expect(note).toHaveTextContent('eligible to issue fiscal receipts');
      expect(note.textContent).not.toMatch(/eligible to issue invoices/);
    });

    it('names invoices on an invoicing-only connection', () => {
      renderWithProviders(
        <ConnectionCapabilitiesPanel
          connection={{
            ...sampleConnection,
            supportedCapabilities: ['Invoicing'],
            enabledCapabilities: ['Invoicing'],
          }}
        />
      );

      expect(screen.getByTestId('capability-routing-note')).toHaveTextContent(
        'eligible to issue invoices'
      );
    });

    it('withholds the note from a connection that holds no sales-document role', () => {
      renderWithProviders(
        <ConnectionCapabilitiesPanel
          connection={{
            ...sampleConnection,
            supportedCapabilities: ['ProductMaster', 'OrderSource'],
            enabledCapabilities: ['ProductMaster'],
          }}
        />
      );

      expect(screen.queryByTestId('capability-routing-note')).toBeNull();
    });
  });

  // The hint is behind `AccessGate` on `connections:write` (#1993), so these
  // tests must supply a session that holds it: `renderWithProviders` defaults to
  // `createNoopSessionAdapter()`, i.e. an ANONYMOUS session with no permissions
  // at all, under which the hint is correctly never rendered. Assertions are
  // awaited because the gate renders nothing until the session has hydrated --
  // "not known yet" is deliberately not "denied".
  describe('MCP tool-staleness hint (#1949)', () => {
    const writeSession = createAuthenticatedSessionAdapter({
      id: 'admin-user',
      username: 'admin',
      email: null,
      role: 'admin',
      permissions: ['connections:read', 'connections:write'],
    });

    it('should show the reconnect hint when the connection supports an MCP-backing capability', async () => {
      const connection: Connection = {
        ...sampleConnection,
        supportedCapabilities: ['ProductMaster', 'OfferManager'],
        enabledCapabilities: ['ProductMaster'],
      };
      renderWithProviders(<ConnectionCapabilitiesPanel connection={connection} />, {
        sessionAdapter: writeSession,
      });

      expect(await screen.findByText(/MCP tools follow these capabilities/)).toBeInTheDocument();
    });

    it('should hide the reconnect hint when no supported capability backs an MCP tool', async () => {
      const connection: Connection = {
        ...sampleConnection,
        supportedCapabilities: ['OfferManager', 'CategoryProvisioner'],
        enabledCapabilities: ['OfferManager'],
      };
      renderWithProviders(<ConnectionCapabilitiesPanel connection={connection} />, {
        sessionAdapter: writeSession,
      });

      // Permitted session + settled panel, so the absence can only be
      // `backsMcpTools` being false -- not a missing permission and not the
      // pre-hydration state that every branch shares.
      expect(await screen.findByText(/1 of 2 enabled/)).toBeInTheDocument();
      expect(screen.queryByText(/MCP tools follow these capabilities/)).not.toBeInTheDocument();
    });

    // The gate is keyed on SUPPORTED, not ENABLED: the hint must survive the
    // toggle that causes the staleness, or it disappears exactly when it matters.
    it('should keep the hint visible when the MCP-backing capability is supported but disabled', async () => {
      const connection: Connection = {
        ...sampleConnection,
        supportedCapabilities: ['ProductMaster', 'OfferManager'],
        enabledCapabilities: ['OfferManager'],
      };
      renderWithProviders(<ConnectionCapabilitiesPanel connection={connection} />, {
        sessionAdapter: writeSession,
      });

      expect(await screen.findByText(/MCP tools follow these capabilities/)).toBeInTheDocument();
    });

    // The hint explains the consequence of CHANGING capabilities, so it is
    // gated on `connections:write` (#1993). A read-only session -- a public-demo
    // viewer holds `connections:read` alone -- must not be told to reconnect an
    // agent it cannot have, over a control it cannot operate.
    describe('permission gate', () => {
      const mcpBackingConnection: Connection = {
        ...sampleConnection,
        supportedCapabilities: ['ProductMaster', 'OfferManager'],
        enabledCapabilities: ['ProductMaster'],
      };

      it('should hide the hint from a session without connections:write', async () => {
        renderWithProviders(<ConnectionCapabilitiesPanel connection={mcpBackingConnection} />, {
          sessionAdapter: createAuthenticatedSessionAdapter({
            id: 'demo-viewer',
            username: 'demo-viewer',
            email: null,
            role: 'viewer',
            permissions: ['connections:read'],
          }),
        });

        // The panel itself still renders -- only the hint is gated, so this
        // also pins that the gate did not swallow the surrounding read-only
        // content a viewer is entitled to.
        expect(await screen.findByText(/1 of 2 enabled/)).toBeInTheDocument();
        expect(screen.queryByText(/MCP tools follow these capabilities/)).not.toBeInTheDocument();
      });

      it('should hide the hint from an anonymous session', async () => {
        // `renderWithProviders`' default adapter. Called out explicitly so the
        // three tests above cannot silently revert to it and pass for the wrong
        // reason -- an absent hint would then prove nothing about the gate.
        renderWithProviders(<ConnectionCapabilitiesPanel connection={mcpBackingConnection} />);

        expect(await screen.findByText(/1 of 2 enabled/)).toBeInTheDocument();
        expect(screen.queryByText(/MCP tools follow these capabilities/)).not.toBeInTheDocument();
      });
    });
  });

  describe('switching a role off (#4460)', () => {
    const live: Connection = {
      ...sampleConnection,
      supportedCapabilities: ['ProductMaster', 'OrderSource', 'OfferManager', 'Invoicing'],
      enabledCapabilities: ['ProductMaster', 'OrderSource', 'OfferManager', 'Invoicing'],
    };

    it('should ask in a dialog and send nothing when the operator keeps it on', async () => {
      const update = vi.fn().mockResolvedValue({ ...sampleConnection });
      renderWithProviders(<ConnectionCapabilitiesPanel connection={live} />, {
        apiClient: createMockApiClient({ connections: { update } }),
      });

      fireEvent.click(screen.getByRole('switch', { name: /^Order source$/ }));
      const dialog = await screen.findByRole('dialog');
      expect(within(dialog).getByText(/Stop reading orders from/)).toBeInTheDocument();
      fireEvent.click(within(dialog).getByRole('button', { name: 'Keep it on' }));

      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      expect(screen.getByRole('switch', { name: /^Order source$/ })).toBeChecked();
      expect(update).not.toHaveBeenCalled();
    });

    it('should send the update only after the operator confirms', async () => {
      const update = vi.fn().mockResolvedValue({ ...sampleConnection });
      renderWithProviders(<ConnectionCapabilitiesPanel connection={live} />, {
        apiClient: createMockApiClient({ connections: { update } }),
      });

      fireEvent.click(screen.getByRole('switch', { name: /^Order source$/ }));
      const dialog = await screen.findByRole('dialog');
      expect(update).not.toHaveBeenCalled();
      fireEvent.click(within(dialog).getByRole('button', { name: 'Turn off' }));

      await waitFor(() =>
        expect(update).toHaveBeenCalledWith(
          live.id,
          expect.objectContaining({
            enabledCapabilities: ['ProductMaster', 'OfferManager', 'Invoicing'],
          })
        )
      );
    });

    it('should ask before turning offers off and report the removed queued jobs', async () => {
      const update = vi.fn().mockResolvedValue({ ...sampleConnection, removedQueuedJobs: 170 });
      renderWithProviders(<ConnectionCapabilitiesPanel connection={live} />, {
        apiClient: createMockApiClient({ connections: { update } }),
      });

      fireEvent.click(screen.getByRole('switch', { name: /^Marketplace offers$/ }));
      const dialog = await screen.findByRole('dialog');
      expect(within(dialog).getByText(/Turn off offers on/)).toBeInTheDocument();
      fireEvent.click(within(dialog).getByRole('button', { name: 'Turn off' }));

      expect(
        await screen.findByText('Marketplace offers disabled. Queued jobs removed: 170.')
      ).toBeInTheDocument();
    });

    it('should keep the dialog open with the error when the save fails', async () => {
      const update = vi.fn().mockRejectedValue(new Error('boom'));
      renderWithProviders(<ConnectionCapabilitiesPanel connection={live} />, {
        apiClient: createMockApiClient({ connections: { update } }),
      });

      fireEvent.click(screen.getByRole('switch', { name: /^Marketplace offers$/ }));
      const dialog = await screen.findByRole('dialog');
      fireEvent.click(within(dialog).getByRole('button', { name: 'Turn off' }));

      expect(await within(dialog).findByText('Unable to update capabilities')).toBeInTheDocument();
      expect(screen.getByRole('dialog')).toBeInTheDocument();
    });

    it('should clear the failed save when the operator then keeps it on', async () => {
      const update = vi.fn().mockRejectedValue(new Error('boom'));
      renderWithProviders(<ConnectionCapabilitiesPanel connection={live} />, {
        apiClient: createMockApiClient({ connections: { update } }),
      });

      fireEvent.click(screen.getByRole('switch', { name: /^Marketplace offers$/ }));
      const dialog = await screen.findByRole('dialog');
      fireEvent.click(within(dialog).getByRole('button', { name: 'Turn off' }));
      expect(await within(dialog).findByText('Unable to update capabilities')).toBeInTheDocument();
      fireEvent.click(within(dialog).getByRole('button', { name: 'Keep it on' }));

      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      expect(screen.queryByText('Unable to update capabilities')).not.toBeInTheDocument();
    });

    it('should not ask when a role with no scheduled work is switched off', async () => {
      const update = vi.fn().mockResolvedValue({ ...sampleConnection });
      renderWithProviders(<ConnectionCapabilitiesPanel connection={live} />, {
        apiClient: createMockApiClient({ connections: { update } }),
      });

      fireEvent.click(screen.getByRole('switch', { name: /^Invoice issuing$/ }));

      await waitFor(() => expect(update).toHaveBeenCalled());
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    it('should say an off role has nothing planned', () => {
      renderWithProviders(
        <ConnectionCapabilitiesPanel
          connection={{ ...live, enabledCapabilities: ['ProductMaster', 'OrderSource'] }}
        />,
        { apiClient: createMockApiClient({ connections: { update: vi.fn() } }) }
      );

      expect(
        screen.getByText('Off. OpenLinker plans no offer jobs for this connection.')
      ).toBeInTheDocument();
    });
  });
});
