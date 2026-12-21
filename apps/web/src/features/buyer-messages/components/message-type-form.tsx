/**
 * MessageTypeForm (#3609): for a channel that passes no conversations but lets
 * the seller send a message from its own list for this order (Amazon). The
 * list, its text limit and its coverage dates all come from the channel.
 *
 * @module apps/web/src/features/buyer-messages/components
 */
import { zodResolver } from '@hookform/resolvers/zod';
import { useMemo, type ReactElement } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { Button, Select, Textarea } from '@openlinker/ui';

import { interpolate } from '../../../shared/i18n';
import type { OrderMessageType } from '../api/buyer-messages.types';
import { useSendOrderMessageTypeMutation } from '../hooks/use-buyer-message-mutations';
import { describeSendFailure } from '../lib/refusal-message';
import { useCanWriteBuyerMessages, useContactCopy } from './buyer-contact-parts';

// OpenLinker sends no files to the channel, so a type that needs one is sent in the channel's panel.
const needsFile = (t: OrderMessageType | undefined): boolean => (t?.files?.minCount ?? 0) > 0;

interface MessageTypeValues {
  typeId: string;
  text: string;
  start: string;
  end: string;
}

function messageTypeSchema(types: OrderMessageType[]): z.ZodType<MessageTypeValues, MessageTypeValues> {
  return z
    .object({ typeId: z.string(), text: z.string(), start: z.string(), end: z.string() })
    .superRefine((v, ctx) => {
      const t = types.find((x) => x.id === v.typeId);
      if (!t || needsFile(t)) ctx.addIssue({ code: 'custom', path: ['typeId'], message: '' });
      if (t?.needsCoverageDates && (v.start === '' || v.end === '')) {
        ctx.addIssue({ code: 'custom', path: ['start'], message: '' });
      }
      if (t?.text && v.text.trim().length > t.text.maxLength) {
        ctx.addIssue({ code: 'custom', path: ['text'], message: '' });
      }
    });
}

export interface MessageTypeFormProps {
  internalOrderId: string;
  types: OrderMessageType[];
  channel: string;
  /** Where the channel keeps the messages it does not pass on. */
  panel: string;
}

export function MessageTypeForm({
  internalOrderId,
  types,
  channel,
  panel,
}: MessageTypeFormProps): ReactElement {
  const copy = useContactCopy();
  const { canWrite } = useCanWriteBuyerMessages();
  const schema = useMemo(() => messageTypeSchema(types), [types]);
  const form = useForm<MessageTypeValues>({
    defaultValues: { typeId: '', text: '', start: '', end: '' },
    resolver: zodResolver(schema),
  });
  const send = useSendOrderMessageTypeMutation(internalOrderId);
  const [typeId, start, end] = form.watch(['typeId', 'start', 'end']);
  const t = types.find((x) => x.id === typeId);
  const ready = Boolean(t) && !needsFile(t) && (!t?.needsCoverageDates || (start !== '' && end !== ''));
  const typeName = (id: string): string => (copy.messageTypeNames as Record<string, string>)[id] ?? id;

  const onSubmit = form.handleSubmit((v) => {
    send.mutate({
      typeId: v.typeId,
      text: v.text.trim() || null,
      files: [],
      coverage: t?.needsCoverageDates ? { startDate: v.start, endDate: v.end } : null,
    });
  });

  if (types.length === 0)
    return <p className="bm-quiet bm-small">{interpolate(copy.noMessageTypes, { channel })}</p>;
  return (
    <form className="bm-composer" data-testid="message-composer" onSubmit={(e) => void onSubmit(e)} noValidate>
      <label className="bm-composer__label" htmlFor="bm-type">
        {copy.messageTypeLabel}
      </label>
      <Select id="bm-type" disabled={!canWrite} {...form.register('typeId')}>
        <option value="">{interpolate(copy.messageTypePlaceholder, { channel })}</option>
        {types.map((x) => (
          <option key={x.id} value={x.id}>
            {typeName(x.id)}
          </option>
        ))}
      </Select>
      <div className="bm-type-slot">
        {t?.text && (
          <Textarea
            rows={3}
            maxLength={t.text.maxLength}
            disabled={!canWrite}
            placeholder={copy.messageTypeText}
            aria-label={copy.messageTypeText}
            {...form.register('text')}
          />
        )}
        {t?.needsCoverageDates && (
          <div className="bm-composer__row">
            <label className="bm-small">
              {copy.coverageStart} <input type="date" disabled={!canWrite} {...form.register('start')} />
            </label>
            <label className="bm-small">
              {copy.coverageEnd} <input type="date" disabled={!canWrite} {...form.register('end')} />
            </label>
          </div>
        )}
        {needsFile(t) && (
          <p className="bm-quiet bm-small">{interpolate(copy.messageTypeNeedsFile, { panel })}</p>
        )}
        {!t && (
          <p className="bm-quiet bm-small">{interpolate(copy.messageTypeHint, { channel })}</p>
        )}
      </div>
      <div className="bm-composer__row">
        <span className="bm-composer__count" />
        <Button
          type="submit"
          tone="primary"
          className="button--sm"
          disabled={!ready || !canWrite || send.isPending}
        >
          {send.isPending ? copy.sending : interpolate(copy.sendVia, { channel })}
        </Button>
      </div>
      <div className="bm-composer__foot">
        {send.isError ? (
          <p className="bm-error" role="alert">
            {describeSendFailure(send.error, channel, copy, copy.sendFailed)}
          </p>
        ) : send.isSuccess ? (
          <p className="bm-quiet bm-small">{interpolate(copy.messageTypeSent, { channel })}</p>
        ) : !canWrite ? (
          <p className="bm-quiet bm-small">{copy.viewer}</p>
        ) : null}
      </div>
    </form>
  );
}
