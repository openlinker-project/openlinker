/**
 * Packing rule group
 *
 * One rule of the packing page: a fieldset with a legend and a row of radio
 * cards. Native radios inside labels, so the keyboard and the accessible name
 * come for free; the card look is CSS. The fieldset is `disabled` for a role
 * that may not write, which fades the cards that are not selected and keeps the
 * chosen one readable.
 *
 * @module features/packing-rules/components
 */
import type { CSSProperties, ReactElement, ReactNode } from 'react';

export interface PackingRuleOption<V extends string> {
  readonly value: V;
  readonly title: string;
  readonly hint: string;
  /** The small mono tag beside the title ("as today", "default"). */
  readonly tag?: string;
}

export interface PackingRuleGroupProps<V extends string> {
  readonly name: string;
  readonly title: string;
  readonly description: string;
  readonly options: readonly PackingRuleOption<V>[];
  readonly value: V;
  readonly onChange: (value: V) => void;
  readonly disabled: boolean;
  /** Tooltip while disabled (demo viewers). */
  readonly disabledTitle?: string;
  /** The "applies from ..." line under the cards. */
  readonly when?: string;
  /** Extra content under the cards (the label rule's fields). */
  readonly children?: ReactNode;
}

export function PackingRuleGroup<V extends string>({
  name,
  title,
  description,
  options,
  value,
  onChange,
  disabled,
  disabledTitle,
  when,
  children,
}: PackingRuleGroupProps<V>): ReactElement {
  return (
    <fieldset className="packing-rule" disabled={disabled} title={disabled ? disabledTitle : undefined}>
      <legend className="packing-rule__legend">
        <b>{title}</b>
        <small>{description}</small>
      </legend>
      <div className="packing-rule__opts" style={{ '--n': options.length } as CSSProperties}>
        {options.map((option) => {
          const on = option.value === value;
          return (
            <label key={option.value} className={on ? 'packing-opt is-on' : 'packing-opt'}>
              <input
                type="radio"
                name={name}
                value={option.value}
                checked={on}
                onChange={() => onChange(option.value)}
              />
              <span className="packing-opt__mark" aria-hidden="true" />
              <span className="packing-opt__txt">
                <b>
                  {option.title}
                  {option.tag ? <em>{option.tag}</em> : null}
                </b>
                <small>{option.hint}</small>
              </span>
            </label>
          );
        })}
      </div>
      {children}
      {when ? <p className="packing-rule__when">{when}</p> : null}
    </fieldset>
  );
}
