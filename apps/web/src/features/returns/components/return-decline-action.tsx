/**
 * Return Decline Action
 *
 * The one write OpenLinker performs against a return: ask the source to decline
 * the refund.
 *
 * Five rules shape it, and each exists because its opposite tells the operator
 * something false.
 *
 * **The button is always visible.** When it cannot be used it is disabled and
 * carries the reason (returns spec §5.5) — a missing button is indistinguishable
 * from a bug, and an operator who cannot see the action assumes the feature is
 * broken rather than that this return is not eligible. The one case where it is
 * genuinely hidden is a session without write access, which is the house
 * `useWriteAccess` policy (hidden for a plain unauthorized session, disabled
 * with a lock for a demo viewer) — a different axis from the record's own state,
 * and not this component's to reinvent.
 *
 * **Availability is CONSUMED, never re-derived.** `declineAvailability` is
 * resolved server-side from adapter metadata; deriving it here would fail in the
 * wrong direction, offering an action the source cannot perform. The orphan case
 * is deliberately absent from `reason` (it is `bucket`, and a second spelling
 * would be a second definition of orphan), so this component composes the two.
 *
 * **`supported: true` is a declaration, not a promise.** The connection can
 * still fail to resolve at call time, so the 400 error path is live even when
 * the button is enabled.
 *
 * **A 2xx alone never displays as declined.** The outcome panel distinguishes
 * `declined` from `decline-sent`, which is the whole point of the write's
 * result shape (returns spec §5.6 / US-3).
 *
 * **The request cannot be sent twice by accident.** The submit is guarded by
 * `isPending` and the dialog's own disabled confirm. The real guarantee is the
 * backend's ADR-044 proposal row — a second call resolves `in-flight` — but an
 * operator must not be left wondering whether they sent two.
 *
 * @module apps/web/src/features/returns/components
 */
import { createPortal } from 'react-dom';
import { useState, type FormEvent, type ReactElement } from 'react';
import { Alert, Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle, Input, Textarea } from '@openlinker/ui';
import { Choice } from './receive/receive-shared';
import { ReadOnlyLock } from '../../../shared/ui/read-only-lock';
import { useDeclineReturnMutation } from '../hooks/use-decline-return-mutation';
import { describeDeclineError } from '../lib/decline-error';
import { interpolate, useMessages, type Messages, type ResolvedCopy } from '../../../shared/i18n';
import type { DeclineReturnResult, ReturnDeclineReason, ReturnDetail } from '../api/returns.types';

type DeclineCopy = ResolvedCopy<Messages['returns']>['detail']['decline'];
type DeclineOutcomeCopy = ResolvedCopy<Messages['returns']>['detail']['declineOutcome'];

/** Mirrors the request DTO's `@MaxLength(500)` so a long comment is caught here. */
const COMMENT_MAX_LENGTH = 500;

/** A refusal of the money, in the order the mockup lists them (#4624 E4). */
const REFUSE_REASONS = ['damaged', 'wrong_item', 'business_buyer', 'late', 'other'] as const satisfies readonly ReturnDeclineReason[];
/** A remedy that replaces the money; the channel records it as a decline. */
const RESOLUTIONS = ['replacement_sent', 'repaired', 'part_sent'] as const satisfies readonly ReturnDeclineReason[];

interface ReturnDeclineActionProps {
  detail: ReturnDetail;
  /**
   * The session's write posture for this action, resolved by the page via
   * `useWriteAccess('orders:write', demoMode)` — the permission `admin` and
   * `operator` hold, matching the endpoint's own `@Roles('admin', 'operator')`.
   * No `returns:*` permission is introduced (returns spec §9).
   */
  writeAccess: { canWrite: boolean; demoReadOnly: boolean; visible: boolean };
  /**
   * `section` (default) is the page section with its explanation and outcome
   * alert. `header` is the button alone for the page's action slot (#3935); its
   * blocked reason and outcome alert are portalled into `notesTarget` so they
   * stay readable next to the content rather than inside the header.
   */
  placement?: 'section' | 'header';
  /** Where a `header` placement renders its reason and outcome. */
  notesTarget?: HTMLElement | null;
  /**
   * Controlled open state (#4624): the return page opens this dialog from its
   * own "Odmów" button. When `hideTrigger` is set, no button is rendered.
   */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  hideTrigger?: boolean;
  /**
   * `refuse` asks why the money is refused; `resolve` records what was done
   * instead (a new item, a repair, a missing part). Both decline at the channel.
   */
  mode?: 'refuse' | 'resolve';
  /** One line naming the return under the title, e.g. "Zwrot #A-1, Allegro, 99,00 zł". */
  summary?: string;
}

/**
 * Why the action cannot be taken, in the order the operator would ask.
 *
 * Returns `null` when it can. Ordering matters: an orphan is blocked whatever
 * the source supports, and an already-declined return has nothing left to ask,
 * so naming the source's capability first would answer a question the operator
 * did not have.
 */
function resolveBlockedReason(detail: ReturnDetail, copy: DeclineCopy): string | null {
  if (detail.bucket === 'orphan') {
    return copy.blockedOrphan;
  }
  if (detail.declinedAt !== null) {
    return copy.blockedAlreadyDeclined;
  }
  if (detail.declineAvailability.supported) {
    return null;
  }
  if (detail.declineAvailability.reason === 'no-source-return-id') {
    return copy.blockedNoSourceReturnId;
  }
  if (detail.declineAvailability.reason === 'source-declares-no-decline') {
    return copy.blockedSourceDeclaresNoDecline;
  }
  // A reason this build does not recognise, or none reported at all. It must not
  // read as "this channel has no decline" — that is a claim about the channel
  // that OpenLinker cannot make from a value it could not interpret.
  return copy.blockedUnknownReason;
}

/** The outcome copy for a result, falling back for a value this build predates. */
function resolveOutcomeCopy(
  result: DeclineReturnResult,
  outcomes: DeclineOutcomeCopy,
): { title: string; body: string } {
  const known = (
    outcomes as Readonly<Record<string, { title: string; body: string } | undefined>>
  )[result.outcome];
  return known ?? outcomes.unknown;
}

export function ReturnDeclineAction({
  detail,
  writeAccess,
  placement = 'section',
  notesTarget = null,
  open,
  onOpenChange,
  hideTrigger = false,
  mode = 'refuse',
  summary,
}: ReturnDeclineActionProps): ReactElement | null {
  const [isOpenState, setIsOpenState] = useState(false);
  const isOpen = open ?? isOpenState;
  const setIsOpen = (next: boolean): void => {
    onOpenChange?.(next);
    if (open === undefined) setIsOpenState(next);
  };
  const [reason, setReason] = useState<ReturnDeclineReason>(mode === 'refuse' ? 'damaged' : 'replacement_sent');
  const [comment, setComment] = useState('');
  const [waybill, setWaybill] = useState('');
  const [commentError, setCommentError] = useState<string | undefined>(undefined);
  const [result, setResult] = useState<DeclineReturnResult | null>(null);

  const returnsCopy = useMessages('returns');
  const copy = returnsCopy.detail.decline;
  const mutation = useDeclineReturnMutation(detail.id);

  if (!writeAccess.visible) {
    return null;
  }

  const blockedReason = resolveBlockedReason(detail, copy);
  const isBlocked = blockedReason !== null;
  const isDisabled = isBlocked || writeAccess.demoReadOnly || mutation.isPending;

  function openDialog(): void {
    setResult(null);
    setCommentError(undefined);
    setIsOpen(true);
  }

  function handleSubmit(event?: FormEvent<HTMLFormElement>): void {
    event?.preventDefault();

    // Belt to the disabled confirm button's braces: a form can also be submitted
    // with Enter, and the in-flight request must not be duplicated from there.
    if (mutation.isPending) return;

    const note = comment.trim();
    const number = waybill.trim();
    // The waybill rides in the comment: no channel takes it as a field of its own.
    const text = [note, mode === 'resolve' && reason !== 'repaired' && number !== '' ? interpolate(copy.waybillInComment, { waybill: number }) : '']
      .filter((part) => part !== '')
      .join(' ');
    const nextCommentError =
      mode === 'refuse' && note === ''
        ? copy.justificationRequired
        : text.length > COMMENT_MAX_LENGTH
          ? copy.commentTooLong
          : undefined;

    setCommentError(nextCommentError);
    if (nextCommentError !== undefined) return;

    mutation.mutate(
      { reason, comment: text },
      {
        onSuccess: (declineResult) => {
          setResult(declineResult);
          setIsOpen(false);
        },
        // The dialog deliberately STAYS OPEN on failure: the channel's refusal
        // names what it accepts, and closing would discard what was typed.
      },
    );
  }

  const outcomeCopy = result === null ? null : resolveOutcomeCopy(result, returnsCopy.detail.declineOutcome);

  const Wrapper = placement === 'header' ? 'span' : 'section';

  return (
    <Wrapper
      className={placement === 'header' ? 'returns-decline--header' : 'returns-decline'}
      // Without its button the wrapper holds only portalled content; as an inline
      // box it would still open an empty line under the page (#4624 E7).
      style={hideTrigger ? { display: 'contents' } : undefined}
    >
      {placement === 'header' ? null : <h2 className="section-title">{copy.sectionTitle}</h2>}

      {/* Independent parts, never one ternary (#2100): the reason renders
          beside the button rather than replacing it, so a disabled action
          always carries its explanation. */}
      {blockedReason !== null && placement !== 'header' ? <p className="text-muted">{blockedReason}</p> : null}
      {placement === 'header' && notesTarget !== null
        ? createPortal(
            <>
              {blockedReason !== null ? <p className="text-muted">{blockedReason}</p> : null}
              {outcomeCopy !== null && result !== null ? (
                <Alert tone={result.outcome === 'refused' ? 'warning' : 'info'} title={outcomeCopy.title}>
                  <p>{outcomeCopy.body}</p>
                  {result.refusalReason !== null ? <p className="mono-text">{result.refusalReason}</p> : null}
                </Alert>
              ) : null}
            </>,
            notesTarget,
          )
        : null}

      {hideTrigger ? null : (
      <ReadOnlyLock active={writeAccess.demoReadOnly} message={copy.readOnly}>
        <Button
          tone={placement === 'header' ? 'secondary' : 'danger'}
          className={placement === 'header' ? 'button--sm' : undefined}
          disabled={isDisabled}
          title={placement === 'header' ? (blockedReason ?? undefined) : undefined}
          onClick={openDialog}
        >
          {copy.action}
        </Button>
      </ReadOnlyLock>
      )}

      {placement !== 'header' && outcomeCopy !== null && result !== null ? (
        <Alert
          tone={result.outcome === 'refused' ? 'warning' : 'info'}
          title={outcomeCopy.title}
        >
          <p>{outcomeCopy.body}</p>
          {result.refusalReason !== null ? (
            // The channel's own words, verbatim — OpenLinker adds nothing.
            <p className="mono-text">{result.refusalReason}</p>
          ) : null}
        </Alert>
      ) : null}

      <Dialog
        open={isOpen}
        onOpenChange={(open) => {
          // A close request while the request is in flight is ignored rather
          // than obeyed: the dialog is where the outcome will be explained.
          if (!mutation.isPending) setIsOpen(open);
        }}
      >
        <DialogContent className="rv-dialog" onOpenAutoFocus={(event) => event.preventDefault()}>
          <DialogTitle>{mode === 'refuse' ? copy.refuseTitle : copy.resolveTitle}</DialogTitle>
          <DialogDescription>
            {mode === 'refuse' ? (summary ?? copy.confirmBody) : `${summary ?? ''}${copy.resolveLead}`.trim()}
          </DialogDescription>
          <Choice
            name={`decline-${mode}`}
            label={mode === 'refuse' ? copy.reasonLabel : copy.resolveLabel}
            options={(mode === 'refuse' ? REFUSE_REASONS : RESOLUTIONS).map((value) => ({ value, label: copy.reasons[value] }))}
            value={reason}
            onChange={setReason}
            cols={1}
          />
          {mode === 'resolve' && reason !== 'repaired' ? (
            <label className="rv-field">
              <span>{copy.waybillLabel}</span>
              <Input value={waybill} placeholder={copy.waybillPlaceholder} onChange={(event) => setWaybill(event.target.value)} />
            </label>
          ) : null}
          <label className="rv-field">
            <span>{mode === 'refuse' ? copy.justificationLabel : copy.messageLabel}</span>
            <Textarea
              rows={3}
              value={comment}
              aria-invalid={commentError !== undefined || undefined}
              onChange={(event) => setComment(event.target.value)}
            />
            {commentError !== undefined ? <small className="rv-field__error">{commentError}</small> : null}
          </label>
          {mutation.isError ? <Alert tone="error">{describeDeclineError(mutation.error)}</Alert> : null}
          <DialogFooter>
            <Button type="button" tone="ghost" disabled={mutation.isPending} onClick={() => setIsOpen(false)}>
              {copy.cancel}
            </Button>
            <Button
              type="button"
              tone={mode === 'refuse' ? 'danger' : 'primary'}
              disabled={mutation.isPending}
              onClick={() => handleSubmit()}
            >
              {mutation.isPending ? copy.submitting : mode === 'refuse' ? copy.refuseAction : copy.save}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Wrapper>
  );
}
