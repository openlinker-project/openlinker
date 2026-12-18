/**
 * Pack policy rules (#4387, 4.3)
 *
 * The three rules that live in `config.packPolicy` on the OMS connection:
 * before "Mark as done", after it, and when a product cannot be found. Each
 * card write is one request through `useSetPackPolicyMutation` (fresh read,
 * replace `packPolicy` only). The bench applies them from the next parcel it
 * opens, which the line under each group says.
 *
 * @module features/packing-rules/components
 */
import { useState, type ReactElement } from 'react';

import { describeApiError } from '../../../shared/api/describe-api-error';
import { useMessages } from '../../../shared/i18n';
import { useSetPackPolicyMutation } from '../hooks/use-set-pack-policy-mutation';
import {
  DEFAULT_PACK_POLICY,
  PackAfterDoneValues,
  PackDoneCheckValues,
  PackShelfValues,
  readPackPolicy,
  type PackPolicy,
} from '../lib/pack-policy';
import { PackingGlyph } from './packing-rules-icons';
import { PackingRuleGroup, type PackingRuleOption } from './packing-rule-group';
import type { PackingRulesContext } from './packing-rules';

export function PackPolicyRules({ context }: { context: PackingRulesContext }): ReactElement {
  const copy = useMessages('packing-rules').policy;
  const mutation = useSetPackPolicyMutation();
  const [failure, setFailure] = useState<Error | null>(null);
  const policy = readPackPolicy(context.connection.config);

  const change = <K extends keyof PackPolicy>(key: K, value: PackPolicy[K]): void => {
    if (policy[key] === value) return;
    setFailure(null);
    mutation.mutate(
      { kind: 'set', connectionId: context.connection.id, patch: { [key]: value } },
      { onSuccess: () => context.onSaved(), onError: (error) => setFailure(error) }
    );
  };

  const disabled = context.disabled || mutation.isPending;
  const tagFor = (key: keyof PackPolicy, value: string, tag: string): string | undefined =>
    DEFAULT_PACK_POLICY[key] === value ? tag : undefined;

  const doneCheckOptions: PackingRuleOption<PackPolicy['doneCheck']>[] = PackDoneCheckValues.map((value) => ({
    value,
    title: copy.doneCheck[value].title,
    hint: copy.doneCheck[value].hint,
    tag: tagFor('doneCheck', value, copy.asToday),
  }));
  const afterDoneOptions: PackingRuleOption<PackPolicy['afterDone']>[] = PackAfterDoneValues.map((value) => ({
    value,
    title: copy.afterDone[value].title,
    hint: copy.afterDone[value].hint,
    tag: tagFor('afterDone', value, copy.asToday),
  }));
  const shelfOptions: PackingRuleOption<PackPolicy['shelf']>[] = PackShelfValues.map((value) => ({
    value,
    title: copy.shelf[value].title,
    hint: copy.shelf[value].hint,
    tag: tagFor('shelf', value, copy.default),
  }));

  return (
    <>
      <PackingRuleGroup
        name="rule-doneCheck"
        title={copy.doneCheck.title}
        description={copy.doneCheck.description}
        options={doneCheckOptions}
        value={policy.doneCheck}
        onChange={(value) => change('doneCheck', value)}
        disabled={disabled}
        disabledTitle={context.disabledTitle}
        when={copy.when}
      />
      <PackingRuleGroup
        name="rule-afterDone"
        title={copy.afterDone.title}
        description={copy.afterDone.description}
        options={afterDoneOptions}
        value={policy.afterDone}
        onChange={(value) => change('afterDone', value)}
        disabled={disabled}
        disabledTitle={context.disabledTitle}
        when={copy.when}
      />
      <PackingRuleGroup
        name="rule-shelf"
        title={copy.shelf.title}
        description={copy.shelf.description}
        options={shelfOptions}
        value={policy.shelf}
        onChange={(value) => change('shelf', value)}
        disabled={disabled}
        disabledTitle={context.disabledTitle}
        when={copy.when}
      />
      {failure !== null ? (
        <p className="packing-rule__note packing-rule__note--err" role="alert">
          <PackingGlyph name="alert" />
          <span>
            {copy.saveFailed} {describeApiError(failure)}
          </span>
        </p>
      ) : null}
    </>
  );
}
