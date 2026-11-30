/**
 * Switch and delete a rule, with their confirms (#4400)
 *
 * Shared by the index and the trigger page so the two cannot confirm
 * differently. Arming a money rule asks first and sends `moneyAcknowledged`
 * (the backend refuses every arming save without it); switching off never asks,
 * because a disarmed rule spends nothing. Both confirms land on the safe button.
 *
 * @module apps/web/src/features/automation/hooks
 */
import { useState, type ReactElement } from 'react';
import { ConfirmDialog } from '../../../shared/ui/confirm-dialog';
import { Alert } from '../../../shared/ui/alert';
import { describeApiError } from '../../../shared/api/describe-api-error';
import { interpolate, useMessages } from '../../../shared/i18n';
import type { AutomationRule } from '../api/automation.types';
import { useDeleteAutomationMutation } from './use-delete-automation-mutation';
import { useSetAutomationActiveMutation } from './use-set-automation-active-mutation';

export interface AutomationRuleActions {
  toggle: (rule: AutomationRule) => void;
  requestDelete: (rule: AutomationRule) => void;
  pendingRuleId: string | null;
  /** Dialogs and the failure note; render once, anywhere in the page. */
  dialogs: ReactElement;
}

export function useAutomationRuleActions(): AutomationRuleActions {
  const copy = useMessages('automation').ruleActions;
  const setActive = useSetAutomationActiveMutation();
  const remove = useDeleteAutomationMutation();
  const [arming, setArming] = useState<AutomationRule | null>(null);
  const [deleting, setDeleting] = useState<AutomationRule | null>(null);

  function toggle(rule: AutomationRule): void {
    if (!rule.isActive && rule.hasIrreversibleAction) {
      setArming(rule);
      return;
    }
    setActive.mutate({ rule, isActive: !rule.isActive });
  }

  const error = setActive.error ?? remove.error;

  const dialogs = (
    <>
      {error ? (
        <Alert tone="error" title={copy.failed}>
          {describeApiError(error, 'automation')}
        </Alert>
      ) : null}
      <ConfirmDialog
        open={arming !== null}
        onOpenChange={(open) => {
          if (!open) setArming(null);
        }}
        title={copy.armTitle}
        description={interpolate(copy.armBody, { name: arming?.name ?? '' })}
        confirmLabel={copy.armConfirm}
        cancelLabel={copy.cancel}
        tone="danger"
        initialFocus="cancel"
        onConfirm={() => {
          const rule = arming;
          setArming(null);
          if (rule !== null) setActive.mutate({ rule, isActive: true, moneyAcknowledged: true });
        }}
      />
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => {
          if (!open) setDeleting(null);
        }}
        title={copy.deleteTitle}
        description={interpolate(copy.deleteBody, { name: deleting?.name ?? '' })}
        confirmLabel={copy.deleteConfirm}
        cancelLabel={copy.cancel}
        tone="danger"
        initialFocus="cancel"
        onConfirm={() => {
          const rule = deleting;
          setDeleting(null);
          if (rule !== null) remove.mutate(rule);
        }}
      />
    </>
  );

  return {
    toggle,
    requestDelete: setDeleting,
    pendingRuleId: setActive.isPending ? (setActive.variables?.rule.id ?? null) : null,
    dialogs,
  };
}
