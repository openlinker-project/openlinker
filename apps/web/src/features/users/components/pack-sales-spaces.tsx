/**
 * Pack Sales Spaces (#4667)
 *
 * The sales spaces a packer packs for, in words, with the way to change them for
 * an admin. The same on the Users page and on the fulfilment board. Nothing with
 * one sales space: there is nothing to choose.
 *
 * @module apps/web/src/features/users/components
 */
import { useState, type ReactElement } from 'react';
import { Button } from '@openlinker/ui';
import { useWriteAccess } from '../../../shared/auth/use-permission';
import { demoReadOnlyActionMessage } from '../../../shared/config/demo-mode';
import { interpolate, useMessages } from '../../../shared/i18n';
import { ReadOnlyLock } from '../../../shared/ui/read-only-lock';
import { useSalesSpaceNames } from '../../sales-spaces';
import { useDemoMode } from '../../system';
import { PackSalesSpacesDialog, type PackSalesSpacesOf } from './pack-sales-spaces-dialog';

export interface PackSalesSpacesProps {
  readonly packer: PackSalesSpacesOf;
  /** Says "Packs for:" first, where no column heading does. */
  readonly labelled?: boolean;
}

export function PackSalesSpaces({ packer, labelled = false }: PackSalesSpacesProps): ReactElement | null {
  const { packSalesSpaces: copy, columns } = useMessages('users');
  const salesSpaces = useSalesSpaceNames();
  const write = useWriteAccess('users:write', useDemoMode());
  const [open, setOpen] = useState(false);
  if (salesSpaces.length < 2) return null;
  const ids = packer.packSalesSpaceIds ?? null;
  const names = salesSpaces.filter(({ id }) => ids?.includes(id)).map(({ name }) => name);
  return (
    <div className="table-actions">
      <span className="cell-meta">
        {labelled && `${columns.salesSpaces}: `}
        {ids === null ? copy.all : names.join(', ') || copy.none}
      </span>
      {write.visible ? (
        <ReadOnlyLock active={write.demoReadOnly} message={demoReadOnlyActionMessage()}>
          <Button
            tone="ghost"
            className="button--sm"
            disabled={write.demoReadOnly}
            aria-label={interpolate(copy.title, { username: packer.username })}
            onClick={() => {
              setOpen(true);
            }}
          >
            {copy.change}
          </Button>
        </ReadOnlyLock>
      ) : null}
      {open ? (
        <PackSalesSpacesDialog
          target={packer}
          salesSpaces={salesSpaces}
          onClose={() => {
            setOpen(false);
          }}
        />
      ) : null}
    </div>
  );
}
