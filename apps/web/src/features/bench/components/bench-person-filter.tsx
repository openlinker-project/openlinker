/**
 * Narrow the Assigned tab to one person (#4346, staff only)
 *
 * Lists the roster with each person's assigned-parcel count. Shows the role
 * only: the mockup's "stanowisko 1" sub-label has no backing, since ADR-071
 * gives the bench no station principal.
 *
 * Mounted for staff only, so its roster read is never made for a packer.
 *
 * @module apps/web/src/features/bench/components
 */
import type { ReactElement } from 'react';

import { useMessages } from '../../../shared/i18n';
import { usePackersQuery } from '../../users';
import { BenchIcon } from './bench-icons';
import { BenchPickFilter } from './bench-pick-filter';

export interface BenchPersonFilterProps {
  readonly value: string | null;
  readonly onChange: (userId: string | null) => void;
  /** Assigned parcels per user id. */
  readonly counts: Readonly<Record<string, number>>;
}

export function initialsOf(username: string): string {
  const parts = username.trim().split(/[\s._-]+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

export function BenchPersonFilter({ value, onChange, counts }: BenchPersonFilterProps): ReactElement {
  const copy = useMessages('bench').queue.person;
  const roster = usePackersQuery().data?.packers ?? [];
  return (
    <BenchPickFilter
      value={value}
      onChange={onChange}
      options={roster.map(({ id, username }) => ({
        id,
        name: username,
        hint: copy.role,
        mark: <span className="bench-pf__av">{initialsOf(username)}</span>,
        count: counts[id] ?? 0,
      }))}
      total={Object.values(counts).reduce((sum, n) => sum + n, 0)}
      allMark={<BenchIcon.User size={14} />}
      copy={copy}
      testId="bench-person-filter"
    />
  );
}
