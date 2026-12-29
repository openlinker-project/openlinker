/**
 * Returns Rules Dialog (#4624 E7)
 *
 * The automation rules that act on returns, opened from the returns list. They
 * are ordinary automation rules on the two return events (a parcel received, a
 * return settled), so this dialog reads and switches the same rules the
 * Automations page does - there is no second rule store. New rules are written
 * in the automation composer, which "Dodaj regułę" opens.
 *
 * @module apps/web/src/features/returns/components/list
 */
import { useState, type ReactElement } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle, Switch } from '@openlinker/ui';
import { interpolate, useFormat, useMessages } from '../../../../shared/i18n';
import {
  AUTOMATION_ACTION_LABELS,
  describeTrigger,
  readRuleConditions,
  readRuleSteps,
  useAutomationRulesQuery,
  useConditionText,
  useRuleDisplayName,
  useSetAutomationActiveMutation,
  type AutomationRule,
} from '../../../automation';

export function ReturnsRulesDialog({ open, onClose, canWrite }: { open: boolean; onClose: () => void; canWrite: boolean }): ReactElement {
  const copy = useMessages('returns').rmaRules;
  const fmt = useFormat();
  const navigate = useNavigate();
  const received = useAutomationRulesQuery('return.received', open);
  const disposed = useAutomationRulesQuery('return.disposed', open);
  const setActive = useSetAutomationActiveMutation();
  const conditionText = useConditionText();
  const displayName = useRuleDisplayName();
  const [pending, setPending] = useState<Record<string, boolean>>({});
  const [saving, setSaving] = useState(false);

  const rules: AutomationRule[] = [...(received.data?.items ?? []), ...(disposed.data?.items ?? [])];
  const isOn = (rule: AutomationRule): boolean => pending[rule.id] ?? rule.isActive;
  const loading = received.isPending || disposed.isPending;

  async function save(): Promise<void> {
    setSaving(true);
    for (const rule of rules) {
      if (pending[rule.id] !== undefined && pending[rule.id] !== rule.isActive) {
        await setActive.mutateAsync({ rule, isActive: pending[rule.id] });
      }
    }
    setSaving(false);
    setPending({});
    onClose();
  }

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next && !saving) { setPending({}); onClose(); } }}>
      <DialogContent className="rv-dialog rv-dialog--wide" onOpenAutoFocus={(e) => e.preventDefault()}>
        <DialogTitle>{copy.title}</DialogTitle>
        <DialogDescription>{copy.description}</DialogDescription>
        {rules.length > 0 ? (
          <ol className="rv-rules">
            {rules.map((rule) => {
              const conditions = readRuleConditions(rule.conditions).conditions.map(conditionText);
              const when = [describeTrigger(rule.trigger).label, ...conditions].join(', ');
              const then = readRuleSteps(rule.actions)
                .map((step) => AUTOMATION_ACTION_LABELS[step.action] ?? step.action)
                .join(', ');
              const on = isOn(rule);
              return (
                <li key={rule.id} data-off={!on || undefined}>
                  <span className="rv-rules__text">
                    <span><span className="rv-muted">{copy.when}</span> {when}</span>
                    <span><span className="rv-muted">{copy.then}</span> <b>{then}</b></span>
                    <small>
                      {!on
                        ? copy.off
                        : rule.lastRun
                          ? interpolate(copy.lastRun, { time: fmt.relativeTime(rule.lastRun.firedAt) })
                          : copy.neverRan}
                    </small>
                  </span>
                  <Switch
                    checked={on}
                    disabled={!canWrite}
                    onCheckedChange={(v) => setPending({ ...pending, [rule.id]: v })}
                    aria-label={interpolate(copy.switchLabel, { name: displayName(rule.name) ?? then })}
                  />
                </li>
              );
            })}
          </ol>
        ) : (
          <p className="rv-muted">{loading ? copy.loading : copy.empty}</p>
        )}
        <DialogFooter>
          {canWrite ? (
            <Button tone="ghost" onClick={() => void navigate('/automations/return.disposed')}>{copy.add}</Button>
          ) : null}
          <Button tone="primary" disabled={saving || !canWrite} onClick={() => void save()}>{copy.save}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
