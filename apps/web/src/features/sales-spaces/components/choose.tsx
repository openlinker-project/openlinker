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
import { answerTo, inPlace, otherShops, type Account, type Cell } from '../lib/sales-space-view';
import { PlatformMark } from './bits';
import { useSalesSpacesPage } from './sales-spaces-page-context';

export interface ChoiceOption {
  id: string;
  label: string;
  platformType?: string;
  note?: string;
  disabled?: boolean;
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
    disabled: a.live === 'off',
  });
  if (cell === 'products') {
    const options = [
      ...inPlace(list, 'products').map(option),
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
      ...inPlace(list, 'shipping').map(option),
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
      { id: 'none', label: copy.choose.elsewhere },
    ];
    return [
      { choice: 'locker', title: copy.choose.lockers, options },
      { choice: 'courier', title: copy.choose.courier, options },
    ];
  }
  const programs = inPlace(list, 'invoices');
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
  children: ReactNode;
}

export function Choose({ accounts, cell, children }: ChooseProps): ReactElement {
  const page = useSalesSpacesPage();
  const texts = useSalesSpaceCopy();
  const { copy } = texts;
  const [who, setWho] = useState('');
  const [saving, setSaving] = useState<{ choice: ServiceChoice; id: string } | null>(null);
  const [error, setError] = useState<{ choice: ServiceChoice; text: string } | null>(null);
  const targets = who ? accounts.filter((a) => a.id === who) : accounts;
  const first = targets[0] ?? accounts[0];
  const groups = choiceGroups(texts, page.list, targets, cell, page.salesSpace.id);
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
        aria-label={askOf(texts, cell)}
      >
        <b>
          {askOf(texts, cell)}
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
                      disabled={o.disabled}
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
            {copy.choose.exceptions}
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
  const chosen = accounts.every((a) => !['none', undefined].includes(answerTo(a, 'shop')));
  const others = otherShops(page.list, accounts[0]);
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

/** Who serves the account in one place: a field to change it, or plain words when it cannot be. */
export function AnswerField({ account, cell }: { account: Account; cell: Cell }): ReactElement {
  const page = useSalesSpacesPage();
  const texts = useSalesSpaceCopy();
  const { copy, alsoTo, answer, answerLine, still } = texts;
  const line = answerLine(page.list, account, cell);
  const fixed = still(account, cell);
  const also = cell === 'products' ? alsoTo(page.list, account) : undefined;
  const note = also && <small className="c-also">{also}</small>;
  if (fixed !== null || !page.canWrite) {
    return (
      <>
        <span>{fixed ?? line}</span>
        {note}
      </>
    );
  }
  const { by, none } = answer(page.list, account, cell);
  const chosen = by.length > 0 || none !== undefined;
  return (
    <>
      <Choose accounts={[account]} cell={cell}>
        <button
          type="button"
          className="g-swap"
          aria-label={interpolate(copy.choose.change, {
            ask: askOf(texts, cell),
            answer: chosen ? line : copy.choose.notChosen,
          })}
        >
          {chosen ? line : copy.choose.pick}
          <i className="c-chev" aria-hidden="true" />
        </button>
      </Choose>
      {note}
    </>
  );
}
