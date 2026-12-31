/**
 * Sales space Scope
 *
 * Which connections may work with a given one (ADR-093): those of its sales space, and
 * carriers shared with it. With fewer than two sales spaces nothing is separated, so
 * every connection may.
 *
 * It answers about ONE connection at a time on purpose: a caller applies it to
 * the list it already has, so "nothing configured", "nothing active" and
 * "belongs to another sales space" stay different answers.
 *
 * @module libs/core/src/sales-spaces/domain/types
 */
import type { Connection } from '@openlinker/core/identifier-mapping';
import { INSTALL_WIDE_PLATFORM_TYPE } from './sales-space.types';

export type SalesSpaceScopeSubject = Pick<Connection, 'id' | 'salesSpaceId' | 'platformType'>;

export class SalesSpaceScope {
  constructor(
    /** The connection the scope belongs to. `null` when it no longer exists. */
    public readonly source: Connection | null,
    private readonly severalSalesSpaces: boolean,
    /** Carriers another sales space shares with this one. */
    private readonly sharedConnectionIds: ReadonlySet<string>
  ) {}

  /** Nobody knows whose the source is, so it may work with nothing. */
  get unassigned(): boolean {
    return (
      this.severalSalesSpaces && !this.source?.salesSpaceId && !this.isInstallWide(this.source)
    );
  }

  allows(other: SalesSpaceScopeSubject): boolean {
    if (!this.severalSalesSpaces || other.id === this.source?.id) return true;
    if (this.isInstallWide(this.source) || this.isInstallWide(other)) return true;
    const salesSpaceId = this.source?.salesSpaceId;
    if (!salesSpaceId) return false;
    return other.salesSpaceId === salesSpaceId || this.sharedConnectionIds.has(other.id);
  }

  private isInstallWide(connection: Pick<Connection, 'platformType'> | null): boolean {
    return connection?.platformType === INSTALL_WIDE_PLATFORM_TYPE;
  }
}
