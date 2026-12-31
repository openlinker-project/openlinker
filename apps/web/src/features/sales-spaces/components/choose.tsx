/**
 * Choose
 *
 * The short list that changes who serves an account, opened in place on the map
 * bar and on the list. A refused choice keeps the old value and says why.
 *
 * @module features/sales-spaces/components
 */
import { useState, type ReactElement, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Popover, PopoverContent, PopoverTrigger, Select } from '@openlinker/ui';
import { describeApiError } from '../../../shared/api/describe-api-error';
import { interpolate } from '../../../shared/i18n';
import type { ServiceChoice } from '../api/sales-spaces.types';
import { optionNote, useSalesSpaceCopy, type SalesSpaceCopy } from '../hooks/use-sales-space-copy';
import {
  answerTo,
  CHOICES_OF,
  fixedBy,
  inPlace,
  isBroken,
  otherShops,
  type Account,
  type Cell,
} from '../lib/sales-space-view';
import { PlatformMark } from './bits';
import { useSalesSpacesPage } from './sales-spaces-page-context';

export interface ChoiceOption {
  id: string;
  label: string;
  platformType?: string;
  note?: string;
}
interface ChoiceGroup {
  choice: ServiceChoice;
  title: string;
  options: ChoiceOption[];
}

export function askOf({ copy }: SalesSpaceCopy, cell: Cell): string {
  const { askProducts, askShipping, askInvoices } = copy.choose;
  return { products: askProducts, shipping: askShipping, invoices: askInvoices }[cell];
}

export function choiceGroups(
  texts: SalesSpaceCopy,
  list: readonly Account[],
  accounts: readonly Account[],
  cell: Cell,
  salesSpaceId: string
): ChoiceGroup[] {
  const { copy } = texts;
  const option = (a: Account): ChoiceOption => ({
    id: a.id,
    label: a.name,
    platformType: a.platformType,
    note: optionNote(copy, a, salesSpaceId),
  });
  // A connection that is turned off is no choice, unless it is the one chosen now.
  const offered = (place: Cell): Account[] =>
    inPlace(list, place).filter(
      (a) =>
        a.live !== 'off' ||
        accounts.some((of) => CHOICES_OF[cell].some((choice) => answerTo(of, choice) === a.id))
    );
  if (cell === 'products') {
    const options = [
      ...offered('products').map(option),
      { id: 'none', label: copy.choose.noShop, note: copy.choose.noShopNote },
    ];
    return [{ choice: 'shop', title: copy.guide.askProducts, options }];
  }
  if (cell === 'shipping') {
    const [first] = accounts;
    const ownLabels = accounts.every(
      (a) =>
        a.platformType === first?.platformType && a.capabilities.includes('ShippingProviderManager')
    );
    const platform = first ? texts.platformName(first.platformType) : '';
    const options: ChoiceOption[] = [
      ...offered('shipping').map(option),
      ...(ownLabels && first
        ? [
            {
              id: 'self',
              label: interpolate(copy.map.ownLabels, { platform }),
              platformType: first.platformType,
              note: interpolate(copy.choose.ownLabelsNote, { platform }),
            },
          ]
        : []),
      { id: 'none', label: copy.choose.elsewhere, note: copy.choose.elsewhereNote },
    ];
    return [
      { choice: 'locker', title: copy.choose.lockers, options },
      { choice: 'courier', title: copy.choose.courier, options },
    ];
  }
  const programs = offered('invoices');
  const none = { id: 'none', label: copy.choose.noDocuments };
  const issues = (a: Account): boolean => a.capabilities.includes('Invoicing');
  // A program that issues invoices makes its receipts by itself.
  return [
    {
      choice: 'invoice' as const,
      title: copy.choose.invoices,
      options: [...programs.filter(issues).map(option), none],
    },
    {
      choice: 'receipt' as const,
      title: copy.choose.receipts,
      options: [...programs.filter((a) => !issues(a)).map(option), none],
    },
  ].filter((group) => group.options.length > 1);
}

interface ChooseProps {
  /** The accounts of the row; the list can answer for all of them at once. */
  accounts: readonly Account[];
  cell: Cell;
  /** Only this one of the cell's choices; without it, all of them. */
  choice?: ServiceChoice;
  children: ReactNode;
}

export function Choose({ accounts, cell, choice: only, children }: ChooseProps): ReactElement {
  const page = useSalesSpacesPage();
  const texts = useSalesSpaceCopy();
  const { copy } = texts;
  const [who, setWho] = useState('');
  const [saving, setSaving] = useState<{ choice: ServiceChoice; id: string } | null>(null);
  const [error, setError] = useState<{ choice: ServiceChoice; text: string } | null>(null);
  const targets = who ? accounts.filter((a) => a.id === who) : accounts;
  const first = targets[0] ?? accounts[0];
  const ask = only ? copy.story[only] : askOf(texts, cell);
  const groups = choiceGroups(texts, page.list, targets, cell, page.salesSpace.id).filter(
    ({ choice }) => only === undefined || choice === only
  );
  const exceptions =
    cell === 'shipping'
      ? first.way?.rules.shipping
      : cell === 'invoices' && first.way?.rules.documents;

  const save = async (choice: ServiceChoice, id: string): Promise<void> => {
    setSaving({ choice, id });
    setError(null);
    try {
      await page.actions.choose(
        targets.map((a) => a.id),
        { [choice]: id }
      );
    } catch (cause) {
      setError({ choice, text: describeApiError(cause, 'connections') });
    } finally {
      setSaving(null);
    }
  };

  return (
    <Popover
      onOpenChange={(open) => {
        if (open) return;
        setWho('');
        setError(null);
      }}
    >
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent
        align="start"
        sideOffset={6}
        className="r-pop"
        aria-label={ask}
      >
        <b>
          {ask}
          {accounts.length === 1 && `: ${accounts[0].name}`}
        </b>
        <p className="r-pop__why">
          {
            {
              products: copy.choose.hintProducts,
              shipping: copy.choose.hintShipping,
              invoices: copy.choose.hintInvoices,
            }[cell]
          }
        </p>
        {accounts.length > 1 && (
          <Select
            aria-label={copy.choose.forWhom}
            value={who}
            onChange={(e) => setWho(e.target.value)}
          >
            <option value="">
              {interpolate(copy.choose.forAll, { count: texts.count(accounts.length) })}
            </option>
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {interpolate(copy.choose.only, { name: a.name })}
              </option>
            ))}
          </Select>
        )}
        {/* Opened from the account's card, the card's scroll lock would swallow the scrolling here. */}
        <div
          className="r-pop__g"
          onWheel={(event) => event.stopPropagation()}
          onTouchMove={(event) => event.stopPropagation()}
        >
          {groups.map(({ choice, title, options }) => {
            const chosen = saving?.choice === choice ? saving.id : answerTo(first, choice) ?? '';
            return (
              <fieldset key={choice} disabled={saving !== null}>
                <legend className={groups.length > 1 ? undefined : 'sr-only'}>{title}</legend>
                {options.map((o) => (
                  <label key={o.id}>
                    <input
                      type="radio"
                      name={`${first.id}-${choice}`}
                      checked={chosen === o.id}
                      onChange={() => void save(choice, o.id)}
                    />
                    <span>
                      {o.label}
                      {o.note && <small>{o.note}</small>}
                    </span>
                    {o.platformType && <PlatformMark platformType={o.platformType} />}
                  </label>
                ))}
                {error?.choice === choice && (
                  <p role="alert" className="is-bad">
                    {error.text}
                  </p>
                )}
              </fieldset>
            );
          })}
        </div>
        {cell === 'products' && <OneShop accounts={targets} />}
        {exceptions && (
          <Link
            className="c-link"
            to={
              cell === 'shipping'
                ? `/connections/${first.id}/mappings`
                : '/settings/sales-documents'
            }
          >
            {cell === 'shipping' ? copy.choose.shippingRules : copy.choose.documentRules}
          </Link>
        )}
        <button
          type="button"
          className="c-link"
          onClick={() => {
            page.showDetails(undefined);
            page.add(cell);
          }}
        >
          {copy.places[cell].pick}
        </button>
      </PopoverContent>
    </Popover>
  );
}

/** Several shops can take the orders: whether they go to all of them or to the chosen one. */
function OneShop({ accounts }: { accounts: readonly Account[] }): ReactElement | null {
  const page = useSalesSpacesPage();
  const { copy, names } = useSalesSpaceCopy();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  // A source of products that takes no orders (Amazon) cannot be the only one to get them.
  const chosen = accounts.every((a) => {
    const shop = page.list.find(({ id }) => id === answerTo(a, 'shop'));
    return shop?.capabilities.includes('OrderProcessorManager') === true;
  });
  const others = [...new Set(accounts.flatMap((a) => otherShops(page.list, a)))];
  if (!chosen || others.length === 0) return null;
  const save = async (onlyToShop: boolean): Promise<void> => {
    setSaving(true);
    setError('');
    try {
      await page.actions.choose(
        accounts.map((a) => a.id),
        { onlyToShop }
      );
    } catch (cause) {
      setError(describeApiError(cause, 'connections'));
    } finally {
      setSaving(false);
    }
  };
  return (
    <div className="r-pop__one">
      <label>
        <input
          type="checkbox"
          checked={accounts.every((a) => a.way?.orders.onlyToShop === true)}
          disabled={saving}
          onChange={(event) => void save(event.target.checked)}
        />
        <span>
          {copy.choose.oneShop}
          <small>{interpolate(copy.choose.oneShopNote, { names: names(others) })}</small>
        </span>
      </label>
      {error && (
        <p role="alert" className="is-bad">
          {error}
        </p>
      )}
    </div>
  );
}

/** The steps of the card: one row for each thing somebody can choose. */
export function storyOf(
  texts: SalesSpaceCopy,
  list: readonly Account[],
  account: Account,
  salesSpaceId: string
): { cell: Cell; choice: ServiceChoice; title: string }[] {
  const { story } = texts.copy;
  const row = (cell: Cell, choice: ServiceChoice, title = story[choice]) => ({ cell, choice, title });
  const papers = choiceGroups(texts, list, [account], 'invoices', salesSpaceId).map((g) => g.choice);
  const documents = CHOICES_OF.invoices.filter(
    (choice) => papers.includes(choice) || answerTo(account, choice) !== undefined
  );
  return [
    row('products', 'shop'),
    ...(fixedBy(account, 'shipping') === null
      ? CHOICES_OF.shipping.map((choice) => row('shipping', choice))
      : [row('shipping', 'locker', story.label)]),
    ...(documents.length > 0 ? documents : (['invoice'] as const)).map((choice) =>
      row('invoices', choice)
    ),
  ];
}

interface AnswerFieldProps {
  account: Account;
  cell: Cell;
  choice: ServiceChoice;
}

/** Who does one step for the account: a field to change it, or plain words when it cannot be. */
export function AnswerField({ account, cell, choice }: AnswerFieldProps): ReactElement {
  const page = useSalesSpacesPage();
  const texts = useSalesSpaceCopy();
  const { copy, alsoTo, platformName, still } = texts;
  const id = answerTo(account, choice);
  const by = page.list.find((a) => a.id === id);
  const words: Record<string, string> = {
    none: {
      products: copy.choose.noShop,
      shipping: copy.choose.elsewhere,
      invoices: copy.choose.noDocuments,
    }[cell],
    self: interpolate(copy.map.ownLabels, { platform: platformName(account.platformType) }),
    rules: copy.choose.byRules,
  };
  const line = by?.name ?? (id === undefined ? undefined : words[id]);
  const fixed = cell === 'products' && fixedBy(account, cell) ? copy.story.stays : still(account, cell);
  const notes =
    cell === 'products'
      ? [by || fixed ? (fixed ? copy.story.ownProducts : copy.story.shopProducts) : undefined, alsoTo(page.list, account)]
      : [];
  const note = (
    <>
      {isBroken(by) && <small className="c-also is-bad">{copy.choose.broken}</small>}
      {by?.live === 'off' && <small className="c-also is-bad">{copy.story.off}</small>}
      {notes.map((text) => text && <small key={text} className="c-also">{text}</small>)}
    </>
  );
  if (fixed !== null || !page.canWrite) {
    return (
      <>
        <span>{fixed ?? line ?? copy.panel.notChosen}</span>
        {note}
      </>
    );
  }
  return (
    <>
      <Choose accounts={[account]} cell={cell} choice={choice}>
        <button
          type="button"
          className="g-swap"
          aria-label={interpolate(copy.choose.change, {
            ask: copy.story[choice],
            answer: line ?? copy.choose.notChosen,
          })}
        >
          {line ?? copy.choose.pick}
          <i className="c-chev" aria-hidden="true" />
        </button>
      </Choose>
      {note}
    </>
  );
}
