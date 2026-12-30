/**
 * Add Buyer Blocklist Entry Dialog (#3599)
 *
 * A buyer account is given as an order number: operators know the order, not
 * the channel's internal buyer id. The account is looked up when the field is
 * left, so the operator sees whom they are about to block.
 *
 * @module apps/web/src/features/customers/components
 */
import { useMemo, useState, type ReactElement } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import {
  Alert,
  Button,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
  FormField,
  Input,
  Select,
  Textarea,
} from '@openlinker/ui';
import { useConnectionQuery } from '../../connections';
import { describeApiError } from '../../../shared/api/describe-api-error';
import { interpolate, useMessages } from '../../../shared/i18n';
import { useToast } from '../../../shared/ui/toast-provider';
import { BuyerBlocklistEntryTypeValues } from '../api/buyer-blocklist.types';
import { useAddBuyerBlocklistEntryMutation, useBuyerAccountQuery } from '../hooks/use-buyer-blocklist';
import {
  BLOCKLIST_REASON_MAX_LENGTH,
  buildAddBlocklistEntrySchema,
  toAddBlocklistEntryRequest,
  type AddBlocklistEntryForm,
} from './add-buyer-blocklist-entry-dialog.schema';

const EMPTY: AddBlocklistEntryForm = {
  type: 'email',
  value: '',
  address1: '',
  postcode: '',
  city: '',
  countryIso2: 'PL',
  reason: '',
};

function FoundAccount({ orderNumber }: { orderNumber: string }): ReactElement | null {
  const messages = useMessages('buyer-blocklist');
  const copy = messages.add;
  const { unknownChannel } = messages.page;
  const found = useBuyerAccountQuery(orderNumber);
  const connection = useConnectionQuery(found.data?.connectionId ?? '');
  // One line, once: without the channel it would read as an unfinished sentence.
  if (!found.data || connection.isPending) return null;
  const channel = connection.data?.name ?? unknownChannel;
  return (
    <span>
      {found.data.account === null
        ? interpolate(copy.accountFoundHidden, { channel })
        : interpolate(copy.accountFound, { account: found.data.account, channel })}
    </span>
  );
}

export function AddBuyerBlocklistEntryDialog({
  hashOnly,
  onClose,
}: {
  /** This installation keeps only a hash, so the value cannot be read back. */
  hashOnly: boolean;
  onClose: () => void;
}): ReactElement {
  const messages = useMessages('buyer-blocklist');
  const copy = messages.add;
  const { showToast } = useToast();
  const add = useAddBuyerBlocklistEntryMutation();
  const schema = useMemo(() => buildAddBlocklistEntrySchema(copy.validation), [copy]);
  const form = useForm<AddBlocklistEntryForm>({ defaultValues: EMPTY, resolver: zodResolver(schema) });
  const [orderNumber, setOrderNumber] = useState('');
  const lookup = useBuyerAccountQuery(orderNumber);
  const lookupError = lookup.isError ? describeApiError(lookup.error, 'buyer-blocklist') : undefined;
  const { errors } = form.formState;
  const type = form.watch('type');
  const valueField = form.register('value');

  const submit = form.handleSubmit((values) => {
    add.mutate(toAddBlocklistEntryRequest(values), {
      onSuccess: () => {
        showToast({ tone: 'success', description: copy.added });
        onClose();
      },
    });
  });

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent>
        <DialogTitle>{copy.title}</DialogTitle>
        <DialogDescription>{copy.description}</DialogDescription>
        <form
          className="buyer-blocklist-form"
          noValidate
          onSubmit={(event) => {
            void submit(event);
          }}
        >
          {add.isError ? <Alert tone="error">{describeApiError(add.error, 'buyer-blocklist')}</Alert> : null}
          <FormField name="type" label={copy.typeLabel}>
            <Select
              {...form.register('type', {
                onChange: () => {
                  form.setValue('value', '');
                  form.clearErrors();
                  setOrderNumber('');
                  add.reset();
                },
              })}
            >
              {BuyerBlocklistEntryTypeValues.map((value) => (
                <option key={value} value={value}>
                  {messages.types[value]}
                </option>
              ))}
            </Select>
          </FormField>
          {type === 'address' ? (
            <>
              <FormField
                name="address1"
                label={copy.streetLabel}
                description={copy.hints.address}
                error={errors.address1?.message}
              >
                <Input autoComplete="off" {...form.register('address1')} />
              </FormField>
              <div className="buyer-blocklist-form__row">
                <FormField name="postcode" label={copy.postcodeLabel} error={errors.postcode?.message}>
                  <Input autoComplete="off" {...form.register('postcode')} />
                </FormField>
                <FormField name="city" label={copy.cityLabel}>
                  <Input autoComplete="off" {...form.register('city')} />
                </FormField>
                <FormField name="countryIso2" label={copy.countryLabel} error={errors.countryIso2?.message}>
                  <Input autoComplete="off" maxLength={2} {...form.register('countryIso2')} />
                </FormField>
              </div>
            </>
          ) : (
            <FormField
              name="value"
              label={copy.valueLabels[type]}
              description={copy.hints[type]}
              error={errors.value?.message ?? lookupError}
            >
              <Input
                autoComplete="off"
                inputMode={type === 'phone' ? 'tel' : type === 'email' ? 'email' : 'text'}
                {...valueField}
                onBlur={(event) => {
                  void valueField.onBlur(event);
                  if (type === 'buyer-account') setOrderNumber(event.target.value.trim());
                }}
              />
            </FormField>
          )}
          {type === 'buyer-account' ? (
            <p className="buyer-blocklist-form__account" aria-live="polite">
              <FoundAccount orderNumber={orderNumber} />
            </p>
          ) : null}
          <FormField
            name="reason"
            label={copy.reasonLabel}
            description={copy.reasonHint}
            error={errors.reason?.message}
          >
            <Textarea rows={2} maxLength={BLOCKLIST_REASON_MAX_LENGTH} {...form.register('reason')} />
          </FormField>
          {hashOnly ? (
            <Alert tone="info" density="compact">
              {copy.hashOnly}
            </Alert>
          ) : null}
          <DialogFooter>
            <DialogClose asChild>
              <Button type="button" tone="secondary" disabled={add.isPending}>
                {copy.cancel}
              </Button>
            </DialogClose>
            <Button type="submit" disabled={add.isPending}>
              {add.isPending ? copy.submitting : copy.submit}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
