/**
 * Firm Scope
 *
 * Which connections may work with a given one (ADR-093): those of its firm, and
 * carriers shared with it. With fewer than two firms nothing is separated, so
 * every connection may.
 *
 * It answers about ONE connection at a time on purpose: a caller applies it to
 * the list it already has, so "nothing configured", "nothing active" and
 * "belongs to another firm" stay different answers.
 *
 * @module libs/core/src/firms/domain/types
 */
import type { Connection } from '@openlinker/core/identifier-mapping';
import { INSTALL_WIDE_PLATFORM_TYPE } from './firm.types';

export type FirmScopeSubject = Pick<Connection, 'id' | 'firmId' | 'platformType'>;

export class FirmScope {
  constructor(
    /** The connection the scope belongs to. `null` when it no longer exists. */
    public readonly source: Connection | null,
    private readonly severalFirms: boolean,
    /** Carriers another firm shares with this one. */
    private readonly sharedConnectionIds: ReadonlySet<string>
  ) {}

  /** Nobody knows whose the source is, so it may work with nothing. */
  get unassigned(): boolean {
    return this.severalFirms && !this.source?.firmId && !this.isInstallWide(this.source);
  }

  allows(other: FirmScopeSubject): boolean {
    if (!this.severalFirms || other.id === this.source?.id) return true;
    if (this.isInstallWide(this.source) || this.isInstallWide(other)) return true;
    const firmId = this.source?.firmId;
    if (!firmId) return false;
    return other.firmId === firmId || this.sharedConnectionIds.has(other.id);
  }

  private isInstallWide(connection: Pick<Connection, 'platformType'> | null): boolean {
    return connection?.platformType === INSTALL_WIDE_PLATFORM_TYPE;
  }
}
