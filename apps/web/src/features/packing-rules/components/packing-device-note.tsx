/**
 * Device note and restore defaults (#4387, 4.3)
 *
 * Print mode, printing when the box closes and sound stay per bench (ADR-071:
 * two stations of one company legitimately differ), so this card only says so.
 * Beside it, an admin may restore the company rules to the defaults while any
 * of the four differs. The restore keeps the label size, weight and box.
 *
 * @module features/packing-rules/components
 */
import { useState, type ReactElement } from 'react';

import { describeApiError } from '../../../shared/api/describe-api-error';
import { useMessages } from '../../../shared/i18n';
import { readAutoDispatch } from '../../oms-onboarding';
import { useSetPackPolicyMutation } from '../hooks/use-set-pack-policy-mutation';
import { differsFromDefaults } from '../lib/pack-policy';
import { PackingGlyph } from './packing-rules-icons';
import type { PackingRulesContext } from './packing-rules';

export function PackingDeviceNote({ context }: { context: PackingRulesContext }): ReactElement {
  const copy = useMessages('packing-rules').device;
  const mutation = useSetPackPolicyMutation();
  const [failure, setFailure] = useState<Error | null>(null);
  const labelAtAcceptance = readAutoDispatch(context.connection.config)?.enabled === true;
  const showRestore = !context.disabled && differsFromDefaults(context.connection.config, labelAtAcceptance);

  const restore = (): void => {
    setFailure(null);
    mutation.mutate(
      { kind: 'restore', connectionId: context.connection.id },
      { onSuccess: () => context.onSaved(), onError: (error) => setFailure(error) }
    );
  };

  return (
    <section className="packing-rule packing-rule--device">
      <div className="packing-rule__legend">
        <b>{copy.title}</b>
        <small>{copy.body}</small>
      </div>
      {showRestore ? (
        <button type="button" className="packing-rules__quiet-button" disabled={mutation.isPending} onClick={restore}>
          {copy.restore}
        </button>
      ) : null}
      {failure !== null ? (
        <p className="packing-rule__note packing-rule__note--err" role="alert">
          <PackingGlyph name="alert" />
          <span>
            {copy.restoreFailed} {describeApiError(failure)}
          </span>
        </p>
      ) : null}
    </section>
  );
}
