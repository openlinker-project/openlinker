/**
 * "Od kiedy": the window a rule applies in (#4402, #4404)
 *
 * A new rule acts from the moment it is saved; an existing one from the day it
 * was created, which neither an edit nor switching it off and on moves. The
 * "until" date is exclusive, and the hint says so.
 *
 * @module apps/web/src/features/automation/components
 */
import type { ReactElement } from 'react';
import type { UseFormRegister } from 'react-hook-form';
import { interpolate, useFormat, useMessages } from '../../../shared/i18n';
import type { AutomationComposerValues } from '../lib/automation-composer.schema';

export interface AutomationComposerFromProps {
  register: UseFormRegister<AutomationComposerValues>;
  effectiveTo: string;
  /** ISO creation instant of the rule being edited; undefined for a new rule. */
  createdAt?: string;
  fromError?: string;
}

export function AutomationComposerFrom({
  register,
  effectiveTo,
  createdAt,
  fromError,
}: AutomationComposerFromProps): ReactElement {
  const copy = useMessages('automation').composer;
  const fmt = useFormat();

  return (
    <div className="auto-sent__body">
      <div className="auto-step__row">
        <label className="auto-f auto-f--inline">
          <span>{copy.appliesFrom}</span>
          <input type="date" aria-invalid={fromError ? true : undefined} {...register('effectiveFrom')} />
        </label>
        <label className="auto-f auto-f--inline">
          <span>{copy.until}</span>
          <input type="date" {...register('effectiveTo')} />
        </label>
      </div>
      <small className="auto-fine">
        {createdAt === undefined
          ? copy.fromHintNew
          : interpolate(copy.fromHintExisting, { date: fmt.date(createdAt) })}
        {effectiveTo.length > 0 ? copy.untilNote : ''}
      </small>
      {fromError ? (
        <small className="auto-err" role="alert">
          {fromError}
        </small>
      ) : null}
    </div>
  );
}
