/**
 * CustomerNoteForm (#3609): for a channel that passes no messages but keeps a
 * note for the buyer on the order. In `append` mode each save adds a note; in
 * `replace` mode there is one public note that a save overwrites.
 *
 * @module apps/web/src/features/buyer-messages/components
 */
import { zodResolver } from '@hookform/resolvers/zod';
import type { ReactElement } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { Button, Textarea } from '@openlinker/ui';

import { interpolate, useFormat } from '../../../shared/i18n';
import type { OrderCustomerNotes } from '../api/buyer-messages.types';
import { useWriteCustomerNoteMutation } from '../hooks/use-buyer-message-mutations';
import { describeSendFailure } from '../lib/refusal-message';
import { useCanWriteBuyerMessages, useContactCopy } from './buyer-contact-parts';

const NOTE_MAX_LENGTH = 5000;
const noteSchema = z.object({ text: z.string().max(NOTE_MAX_LENGTH) });
type NoteValues = z.input<typeof noteSchema>;

export interface CustomerNoteFormProps {
  internalOrderId: string;
  notes: OrderCustomerNotes | null;
  channel: string;
}

export function CustomerNoteForm({
  internalOrderId,
  notes,
  channel,
}: CustomerNoteFormProps): ReactElement {
  const copy = useContactCopy();
  const format = useFormat();
  const { canWrite } = useCanWriteBuyerMessages();
  const replace = notes?.mode === 'replace';
  const current = replace ? notes?.notes[0]?.text ?? '' : '';
  const form = useForm<NoteValues>({ defaultValues: { text: current }, resolver: zodResolver(noteSchema) });
  const save = useWriteCustomerNoteMutation(internalOrderId);
  const text = form.watch('text');
  const dirty = replace ? text !== current : text.trim() !== '';

  const onSubmit = form.handleSubmit((v) => {
    save.mutate(v.text.trim(), { onSuccess: () => (replace ? undefined : form.reset({ text: '' })) });
  });

  return (
    <>
      {!replace && notes && notes.notes.length > 0 && (
        <ul className="bm-sent">
          {notes.notes.map((n, i) => (
            <li key={`${n.createdAt ?? ''}-${i}`}>
              <span lang="und">{n.text}</span>
              {n.createdAt && (
                <span className="bm-quiet bm-small tabular">
                  {interpolate(copy.savedAt, { date: format.dateTime(n.createdAt) })}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      <form className="bm-composer" data-testid="message-composer" onSubmit={(e) => void onSubmit(e)} noValidate>
        <label className="bm-composer__label" htmlFor="bm-note">
          {replace ? copy.publicNoteLabel : copy.customerNoteLabel}
        </label>
        <Textarea
          id="bm-note"
          rows={replace ? 2 : 3}
          maxLength={NOTE_MAX_LENGTH}
          disabled={!canWrite || save.isPending}
          {...form.register('text')}
        />
        <div className="bm-composer__row">
          <span className="bm-quiet bm-small">
            {interpolate(replace ? copy.publicNoteHint : copy.customerNoteHint, { channel })}
          </span>
          <span className="bm-composer__count" />
          <Button
            type="submit"
            tone={replace ? 'secondary' : 'primary'}
            className="button--sm"
            disabled={!canWrite || !dirty || save.isPending}
          >
            {replace ? interpolate(copy.saveInChannel, { channel }) : copy.saveNote}
          </Button>
        </div>
        <div className="bm-composer__foot">
          {save.isError ? (
            <p className="bm-error" role="alert">
              {describeSendFailure(save.error, channel, copy, interpolate(copy.saveFailed, { channel }))}
            </p>
          ) : save.isSuccess ? (
            <p className="bm-quiet bm-small">{interpolate(copy.saved, { channel })}</p>
          ) : !canWrite ? (
            <p className="bm-quiet bm-small">{copy.viewer}</p>
          ) : null}
        </div>
      </form>
      {replace && notes?.privateNote && (
        <div className="bm-quote">
          <span className="bm-eyebrow">{copy.privateNote}</span>
          <p>{notes.privateNote}</p>
          <span className="bm-quiet bm-small">{copy.readOnly}</span>
        </div>
      )}
    </>
  );
}
