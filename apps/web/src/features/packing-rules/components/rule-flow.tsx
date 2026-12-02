/**
 * Rule flow (#4387, 4.4)
 *
 * The aside "How a packer works": four steps that rewrite themselves from the
 * rules as they stand. It reads the SAME values the groups show, so the aside
 * can never describe a rule the radio cards do not hold. The line under a step
 * re-keys on its value, which replays the short highlight when it changes.
 *
 * @module features/packing-rules/components
 */
import type { ReactElement } from 'react';
import { Link } from 'react-router-dom';

import { useMessages } from '../../../shared/i18n';
import type { PackPolicy } from '../lib/pack-policy';
import type { LabelWhen } from '../lib/label-rule';
import { PackingGlyph, type PackingGlyphName } from './packing-rules-icons';

export interface RuleFlowProps {
  readonly labelWhen: LabelWhen;
  readonly policy: PackPolicy;
}

export function RuleFlow({ labelWhen, policy }: RuleFlowProps): ReactElement {
  const copy = useMessages('packing-rules').flow;
  const steps: { icon: PackingGlyphName; title: string; text: string; key: string }[] = [
    { icon: 'box', title: copy.open.title, text: copy.open[labelWhen === 'accept' ? 'accept' : 'office'], key: `o${labelWhen}` },
    { icon: 'scan', title: copy.scan.title, text: copy.scan[policy.shelf], key: `s${policy.shelf}` },
    { icon: 'check', title: copy.last.title, text: copy.last.body, key: 'c' },
    {
      icon: 'flag',
      title: copy.done.title,
      text:
        policy.doneCheck === 'printed'
          ? `${copy.done.printed} ${copy.done[policy.afterDone]}`
          : copy.done[policy.afterDone],
      key: `d${policy.doneCheck}${policy.afterDone}`,
    },
  ];
  return (
    <>
      <h2>{copy.title}</h2>
      <ol className="packing-flow" aria-label={copy.label}>
        {steps.map((step) => (
          <li key={step.title} className="packing-flow__step">
            <span className="packing-flow__ic" aria-hidden="true">
              <PackingGlyph name={step.icon} size={15} />
            </span>
            <span>
              <b>{step.title}</b>
              <small key={step.key} className="packing-flow__t">
                {step.text}
              </small>
            </span>
          </li>
        ))}
      </ol>
      <Link className="packing-rules__link" to="/bench">
        <PackingGlyph name="back" />
        {copy.tryAtBench}
      </Link>
    </>
  );
}
