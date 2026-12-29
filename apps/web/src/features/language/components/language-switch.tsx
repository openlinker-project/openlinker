/**
 * LanguageSwitch
 *
 * The operator's language picker (ADR-081), built from the shared switch
 * primitives (#4029): a `PeekButton` showing the current flag that slides out
 * the language's native name on hover, opening a `MotionPopover` with an
 * `OptionList` of every shipped language (flag, native name, code). The list
 * opens upward in the sidebar footer and downward in a top bar (`placement`);
 * inside the mobile drawer's `<dialog>` it renders into that dialog.
 *
 * The list itself (`LanguageOptionList`) is shared with the account menu
 * (`LanguageMenuList`, #4021), so the language rows look and behave the same
 * in both places.
 *
 * @module features/language/components
 */
import { useEffect, useId, type KeyboardEvent, type ReactElement } from 'react';
import { interpolate } from '../../../shared/i18n/interpolate';
import type { SupportedLocale } from '../../../shared/i18n/i18n.types';
import { useMessages } from '../../../shared/i18n/use-messages';
import { useOptionalLocale } from '../../../shared/i18n/use-locale';
import { LanguageFlag, MotionPopover, OptionList, PeekButton, useAnchoredPopover } from '@openlinker/ui';
import type { OptionListItem } from '@openlinker/ui';
import { LANGUAGE_OPTIONS } from '../hooks/use-language-options';

const POPOVER_WIDTH = 200;

/**
 * A language change remounts the routed tree (`LocaleKeyed`), and the switch
 * is part of that tree, so the focused trigger disappears. The choice leaves a
 * short-lived note; the switch that mounts next takes focus back, so a
 * keyboard user is not dropped on <body>.
 */
const REFOCUS_WINDOW_MS = 1500;
let refocusRequestedAt: number | null = null;

function requestRefocus(): void {
  refocusRequestedAt = Date.now();
}

/**
 * Focuses `element` when a language change was just made, and clears the note
 * once something took focus. A hidden element cannot take focus and leaves
 * the note for one that can. Call from a mount effect; the account-menu
 * trigger uses it too (#4021).
 */
export function restoreFocusAfterLanguageChange(element: HTMLElement | null): void {
  if (refocusRequestedAt === null) return;
  if (Date.now() - refocusRequestedAt >= REFOCUS_WINDOW_MS) {
    refocusRequestedAt = null;
    return;
  }
  element?.focus();
  if (element !== null && document.activeElement === element) refocusRequestedAt = null;
}

export interface LanguageSwitchProps {
  /** `down` below the trigger (the login top bar), `up` above it. */
  placement?: 'up' | 'down';
  /**
   * Which way the hover pill grows: `start` (the default) widens leftwards and
   * suits a right-hand edge; `end` widens rightwards, for a switch with a
   * neighbour on its left it must not cover.
   */
  reveal?: 'start' | 'end';
  /** A 40px capsule on touch screens. */
  touchSize?: boolean;
  className?: string;
}

export function LanguageSwitch({
  placement = 'up',
  reveal = 'start',
  touchSize = false,
  className,
}: LanguageSwitchProps): ReactElement | null {
  const localeContext = useOptionalLocale();
  const locale = localeContext?.locale ?? 'en';
  const copy = useMessages('ui').languageSwitch;
  const popover = useAnchoredPopover({ width: POPOVER_WIDTH, placement });
  const listId = useId();
  const headId = useId();
  const { anchorRef } = popover;

  const current = LANGUAGE_OPTIONS.find((option) => option.code === locale) ?? LANGUAGE_OPTIONS[0];

  useEffect(() => {
    restoreFocusAfterLanguageChange(anchorRef.current);
  }, [anchorRef]);

  if (localeContext === null || !current) return null;

  function choose(code: SupportedLocale): void {
    if (code !== locale) requestRefocus();
    localeContext?.setLocale(code);
    popover.close();
  }

  return (
    <>
      <PeekButton
        ref={anchorRef}
        className={['language-switch', className].filter(Boolean).join(' ')}
        icon={<LanguageFlag code={current.code} />}
        iconKey={current.code}
        iconSwap="flip"
        label={current.name}
        labelLang={current.code}
        reveal={reveal}
        open={popover.open}
        placement={placement}
        touchSize={touchSize}
        aria-haspopup="listbox"
        aria-expanded={popover.open}
        aria-controls={popover.open ? listId : undefined}
        aria-label={interpolate(copy.current, { name: current.name })}
        onClick={popover.toggle}
      />
      <MotionPopover
        ref={popover.popoverRef}
        open={popover.open}
        position={popover.position}
        host={popover.host}
        placement={placement}
        width={POPOVER_WIDTH}
        title={copy.label}
        titleId={headId}
      >
        <LanguageOptionList
          id={listId}
          value={current.code}
          onSelect={choose}
          onDismiss={popover.close}
          aria-labelledby={headId}
        />
      </MotionPopover>
    </>
  );
}

interface LanguageOptionListProps {
  value: SupportedLocale;
  onSelect: (code: SupportedLocale) => void;
  /** Escape or Tab. */
  onDismiss: () => void;
  /** Focus the list on mount; true in a freshly opened popover. */
  autoFocus?: boolean;
  /** Rows come in one after another on mount; off in the account menu. */
  entrance?: boolean;
  id?: string;
  'aria-labelledby'?: string;
  'aria-label'?: string;
}

/**
 * Every shipped language as an `OptionList` row: flag, native name and code.
 * The one list both the popover and the account menu render.
 */
function LanguageOptionList({
  value,
  onSelect,
  onDismiss,
  autoFocus = true,
  entrance = true,
  id,
  ...aria
}: LanguageOptionListProps): ReactElement {
  const options: OptionListItem<SupportedLocale>[] = LANGUAGE_OPTIONS.map((option) => ({
    value: option.code,
    label: option.name,
    icon: <LanguageFlag code={option.code} />,
    meta: option.code.toUpperCase(),
    lang: option.code,
  }));

  return (
    <OptionList
      id={id}
      options={options}
      value={value}
      onSelect={onSelect}
      onDismiss={onDismiss}
      autoFocus={autoFocus}
      entrance={entrance}
      {...aria}
    />
  );
}

const MENU_LIST_KEYS = new Set(['ArrowDown', 'ArrowUp', 'Home', 'End', 'Enter', ' ']);

export interface LanguageMenuListProps {
  className?: string;
}

/**
 * The language list in place, for the account menu (#4021): the same rows as
 * the popover (`LanguageOptionList`), not a look-alike. A popover opened from
 * inside a Radix menu would close the menu on its first click, so the menu
 * gets the list itself. Its own navigation keys stop here so the menu's arrow
 * roving does not take over; Escape still reaches the menu and closes it. A
 * change remounts the app (`LocaleKeyed`), so the choice leaves a note for the
 * menu trigger to take focus back (`restoreFocusAfterLanguageChange`). The
 * rows do not come in one after another here: the rest of the menu is on
 * screen at once, and only this section would appear late.
 */
export function LanguageMenuList({ className }: LanguageMenuListProps): ReactElement | null {
  const localeContext = useOptionalLocale();
  const copy = useMessages('ui').languageSwitch;
  if (localeContext === null) return null;
  const { locale, setLocale } = localeContext;

  function choose(code: SupportedLocale): void {
    if (code === locale) return;
    requestRefocus();
    setLocale(code);
  }

  function stopMenuKeys(event: KeyboardEvent<HTMLDivElement>): void {
    if (MENU_LIST_KEYS.has(event.key)) event.stopPropagation();
  }

  return (
    <div className={['language-menu-list', className].filter(Boolean).join(' ')} onKeyDown={stopMenuKeys}>
      <LanguageOptionList
        value={locale}
        onSelect={choose}
        onDismiss={() => undefined}
        autoFocus={false}
        entrance={false}
        aria-label={copy.label}
      />
    </div>
  );
}
