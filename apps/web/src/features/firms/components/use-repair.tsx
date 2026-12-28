/**
 * useRepair
 *
 * Starts the repair of a fault from any place on the page.
 *
 * @module features/firms/components
 */
import { useState, type FormEvent, type ReactElement } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button, FormField, Select, SidePanel } from '@openlinker/ui';
import { describeApiError } from '../../../shared/api/describe-api-error';
import { interpolate } from '../../../shared/i18n';
import { useToast } from '../../../shared/ui/toast-provider';
import { useFirmCopy } from '../hooks/use-firm-copy';
import type { FirmActions } from '../hooks/use-firms-overview';
import type { Account, FirmView, Trouble } from '../lib/firm-view';

export interface Repair {
  repairing: string | null;
  start: (trouble: Trouble) => void;
  panel: ReactElement;
}

export function useRepair(firms: readonly FirmView[], actions: FirmActions): Repair {
  const navigate = useNavigate();
  const [homeless, setHomeless] = useState<Account | null>(null);
  return {
    repairing: null,
    start: ({ account, kind }) => {
      if (kind === 'no-firm') setHomeless(account);
      else void navigate(`/connections/${account.id}`);
    },
    panel: (
      <FirmPicker
        key={homeless?.id}
        account={homeless}
        firms={firms}
        onAssign={actions.assign}
        onClose={() => setHomeless(null)}
      />
    ),
  };
}

interface FirmPickerProps {
  account: Account | null;
  firms: readonly FirmView[];
  onAssign: FirmActions['assign'];
  onClose: () => void;
}

/** Whose account is this? */
function FirmPicker({ account, firms, onAssign, onClose }: FirmPickerProps): ReactElement {
  const { copy, firmName } = useFirmCopy();
  const { showToast } = useToast();
  const [firmId, setFirmId] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const save = async (event?: FormEvent): Promise<void> => {
    event?.preventDefault();
    const firm = firms.find((f) => f.id === firmId);
    if (!account || !firm) {
      setError(copy.faults.whoseMissing);
      return;
    }
    setSaving(true);
    try {
      await onAssign(account.id, firm.id);
      showToast({
        tone: 'success',
        title: copy.page.saved,
        description: interpolate(copy.faults.assigned, {
          name: account.name,
          firm: firmName(firm),
        }),
      });
      onClose();
    } catch (cause) {
      setError(describeApiError(cause, 'connections'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <SidePanel
      open={account !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={account?.name ?? ''}
      description={copy.faults.noFirmText}
      width={440}
      footer={
        <div className="c-row">
          <Button tone="primary" disabled={saving} onClick={() => void save()}>
            {copy.faults.save}
          </Button>
          <Button tone="ghost" onClick={onClose}>
            {copy.faults.cancel}
          </Button>
        </div>
      }
    >
      <form className="c-form" onSubmit={(event) => void save(event)}>
        <p className="c-lead">{copy.faults.whoseHint}</p>
        <FormField name="firm" label={copy.faults.whose} error={error || undefined}>
          <Select
            value={firmId}
            onChange={(event) => {
              setFirmId(event.target.value);
              setError('');
            }}
          >
            <option value="">{copy.faults.fixFirm}</option>
            {firms.map((firm) => (
              <option key={firm.id} value={firm.id}>
                {firmName(firm)}
              </option>
            ))}
          </Select>
        </FormField>
      </form>
    </SidePanel>
  );
}
