/**
 * BuyerReplyForm (#3609): the reply box under a conversation or claim, for a
 * channel whose API takes replies. Text plus the files the channel accepts;
 * a refused reply keeps the text and says why.
 *
 * @module apps/web/src/features/buyer-messages/components
 */
import { zodResolver } from '@hookform/resolvers/zod';
import { useMemo, useRef, type ReactElement, type ReactNode } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { Button, Textarea } from '@openlinker/ui';

import { interpolate } from '../../../shared/i18n';
import type { BuyerReplyLimits } from '../api/buyer-messages.types';
import { useReplyToBuyerMutation } from '../hooks/use-buyer-message-mutations';
import { describeSendFailure } from '../lib/refusal-message';
import { describeFileTypes, findFileProblem, formatBytes } from '../lib/reply-files';
import { FileGlyph, useCanWriteBuyerMessages, useContactCopy } from './buyer-contact-parts';

interface ReplyValues {
  text: string;
  files: File[];
}

function replySchema(maxTextLength: number): z.ZodType<ReplyValues, ReplyValues> {
  return z.object({
    text: z.string().trim().min(1).max(maxTextLength),
    files: z.array(z.instanceof(File)),
  });
}

export interface BuyerReplyFormProps {
  threadId: string;
  internalOrderId: string | null;
  claim: boolean;
  limits: BuyerReplyLimits;
  channel: string;
  hint: ReactNode;
}

export function BuyerReplyForm({
  threadId,
  internalOrderId,
  claim,
  limits,
  channel,
  hint,
}: BuyerReplyFormProps): ReactElement {
  const copy = useContactCopy();
  const { canWrite } = useCanWriteBuyerMessages();
  const schema = useMemo(() => replySchema(limits.maxTextLength), [limits.maxTextLength]);
  const form = useForm<ReplyValues>({
    defaultValues: { text: '', files: [] },
    resolver: zodResolver(schema),
  });
  const fileInput = useRef<HTMLInputElement>(null);
  const reply = useReplyToBuyerMutation(threadId, internalOrderId);
  const text = form.watch('text');
  const files = form.watch('files');
  const fileProblem = findFileProblem(files, limits.attachments);
  const locked = !canWrite || reply.isPending;
  const setFiles = (next: File[]): void => form.setValue('files', next);

  const onSubmit = form.handleSubmit((values) => {
    reply.mutate(values, { onSuccess: () => form.reset({ text: '', files: [] }) });
  });

  let foot: ReactNode;
  if (reply.isError) {
    foot = (
      <p className="bm-error" role="alert">
        {describeSendFailure(reply.error, channel, copy, copy.sendFailed)}
      </p>
    );
  } else if (fileProblem && limits.attachments) {
    foot = (
      <p className="bm-error" role="alert">
        {fileProblem.kind === 'too-many'
          ? interpolate(copy.tooManyFiles, { count: String(limits.attachments.maxCount) })
          : interpolate(copy.fileRejected, {
              channel,
              file: fileProblem.file,
              types: describeFileTypes(limits.attachments.mimeTypes),
              size: formatBytes(limits.attachments.maxBytes),
            })}
      </p>
    );
  } else if (reply.data?.buyerEmailed === false && text === '' && files.length === 0) {
    foot = (
      <p className="bm-warning" role="status">
        {interpolate(copy.buyerNotEmailed, { channel })}
      </p>
    );
  } else if (!canWrite) {
    foot = <p className="bm-quiet bm-small">{copy.viewer}</p>;
  } else {
    foot = <p className="bm-quiet bm-small">{hint}</p>;
  }

  const id = `bm-reply-${threadId}`;
  return (
    <form className="bm-composer" data-testid="message-composer" onSubmit={(e) => void onSubmit(e)} noValidate>
      <label className="bm-composer__label" htmlFor={id}>
        {claim ? copy.claimReplyLabel : copy.replyLabel}
      </label>
      <Textarea
        id={id}
        rows={3}
        maxLength={limits.maxTextLength}
        placeholder={copy.placeholder}
        disabled={locked}
        invalid={reply.isError}
        {...form.register('text')}
      />
      {files.length > 0 && (
        <div className="bm-files">
          {files.map((f, i) => (
            <span
              key={`${f.name}-${i}`}
              className={`bm-file${fileProblem?.kind === 'rejected' && fileProblem.file === f.name ? ' bm-file--bad' : ''}`}
            >
              <FileGlyph /> {f.name} <span className="bm-quiet">{formatBytes(f.size)}</span>{' '}
              <button
                type="button"
                className="bm-linkbtn"
                disabled={locked}
                onClick={() => setFiles(files.filter((_, j) => j !== i))}
              >
                {copy.removeFile}
              </button>
            </span>
          ))}
        </div>
      )}
      <div className="bm-composer__row">
        {limits.attachments ? (
          <>
            <input
              ref={fileInput}
              type="file"
              multiple
              hidden
              accept={limits.attachments.mimeTypes.join(',')}
              onChange={(e) => {
                setFiles([...files, ...Array.from(e.target.files ?? [])]);
                e.target.value = '';
              }}
            />
            <Button
              tone="ghost"
              className="button--sm"
              disabled={locked}
              onClick={() => fileInput.current?.click()}
            >
              {copy.addFile}
            </Button>
          </>
        ) : (
          <span className="bm-quiet bm-small">{copy.noFiles}</span>
        )}
        <span className="bm-quiet bm-small tabular bm-composer__count">
          {text.length} / {limits.maxTextLength}
        </span>
        <Button
          type="submit"
          tone="primary"
          className="button--sm"
          disabled={locked || text.trim() === '' || fileProblem !== null}
        >
          {reply.isPending ? copy.sending : copy.send}
        </Button>
      </div>
      <div className="bm-composer__foot">{foot}</div>
    </form>
  );
}
