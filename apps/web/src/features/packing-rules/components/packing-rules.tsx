/**
 * Packing Rules
 *
 * Settings -> Packing: the company's rules for every bench of one OMS
 * connection (#4387). This is the shell: header with the connection selector and
 * the save indicator, the read-only note, and the two-column layout the rule
 * groups and the "how a packer works" aside fill. It owns no data fetching: the
 * page hands down the resolved connection.
 *
 * Access: every write control is gated by `useWriteAccess('connections:write')`,
 * the same permission `PATCH /connections/:id` demands (admin). Without it the
 * groups render disabled with the lock note, and a demo viewer sees them
 * disabled with the read-only tooltip.
 *
 * @module features/packing-rules/components
 */
import { useCallback, useState, type ReactElement } from 'react';
import { Link } from 'react-router-dom';

import { useWriteAccess } from '../../../shared/auth/use-permission';
import { demoReadOnlyActionMessage } from '../../../shared/config/demo-mode';
import { interpolate, useFormat, useMessages } from '../../../shared/i18n';
import type { Connection } from '../../connections';
import { useDemoMode } from '../../system';
import { readAutoDispatch } from '../../oms-onboarding';
import type { LabelWhen } from '../lib/label-rule';
import { readPackPolicy } from '../lib/pack-policy';
import { LabelRule } from './label-rule';
import { RuleFlow } from './rule-flow';
import { PackedAutomations } from './packed-automations';
import { PackingDeviceNote } from './packing-device-note';
import { PackPolicyRules } from './pack-policy-rules';
import { PackingGlyph } from './packing-rules-icons';
import '../packing-rules.css';

/** What a rule group needs from the shell: whether it may write, and how to report a save. */
export interface PackingRulesContext {
  readonly connection: Connection;
  readonly disabled: boolean;
  /** Tooltip for a control a demo viewer sees disabled. */
  readonly disabledTitle: string | undefined;
  readonly onSaved: () => void;
}

export interface PackingRulesProps {
  /** The OMS connections to choose from, oldest first. */
  readonly connections: readonly Connection[];
  readonly connection: Connection;
  readonly onSelectConnection: (connectionId: string) => void;
}

export function PackingRules({
  connections,
  connection,
  onSelectConnection,
}: PackingRulesProps): ReactElement {
  const copy = useMessages('packing-rules').page;
  const format = useFormat();
  const demoMode = useDemoMode();
  const write = useWriteAccess('connections:write', demoMode);
  const [savedAt, setSavedAt] = useState<string | null>(null);

  const onSaved = useCallback((): void => setSavedAt(new Date().toISOString()), []);
  const labelWhen: LabelWhen = readAutoDispatch(connection.config)?.enabled === true ? 'accept' : 'office';
  const disabled = !write.canWrite;
  const context: PackingRulesContext = {
    connection,
    disabled,
    disabledTitle: write.demoReadOnly ? demoReadOnlyActionMessage() : undefined,
    onSaved,
  };

  return (
    <main className="packing-rules" aria-labelledby="packing-rules-title">
      <p className="packing-rules__back">
        <Link to="/settings" className="back-link">
          <PackingGlyph name="back" />
          {copy.back}
        </Link>
      </p>
      <header className="packing-rules__head">
        <div>
          <h1 id="packing-rules-title">{copy.title}</h1>
          <p>{copy.lead}</p>
          <label className="packing-rules__scope">
            <span>{copy.connection}</span>
            <select
              className="packing-rules__select"
              value={connection.id}
              onChange={(event) => onSelectConnection(event.target.value)}
            >
              {connections.map((entry) => (
                <option key={entry.id} value={entry.id}>
                  {entry.name}
                </option>
              ))}
            </select>
          </label>
        </div>
        <span className="packing-rules__saved" aria-live="polite">
          {savedAt ? (
            <span key={savedAt} className="packing-rules__saved-in">
              <PackingGlyph name="check" />
              {interpolate(copy.saved, { time: format.time(savedAt) })}
            </span>
          ) : (
            copy.idleSave
          )}
        </span>
      </header>
      {disabled ? (
        <p className="packing-rules__locknote">
          <PackingGlyph name="lock" size={15} />
          {copy.readOnly}
        </p>
      ) : null}
      <div className="packing-rules__grid">
        <div className="packing-rules__list" aria-label={copy.listLabel}>
          <LabelRule context={context} />
          <PackPolicyRules context={context} />
          <PackedAutomations context={context} />
          <PackingDeviceNote context={context} />
        </div>
        <aside className="packing-rules__aside" data-tour="packing-rules-flow">
          <RuleFlow labelWhen={labelWhen} policy={readPackPolicy(connection.config)} />
        </aside>
      </div>
    </main>
  );
}
