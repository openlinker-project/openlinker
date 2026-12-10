import { useCallback } from 'react';
import { interpolate, useMessages, usePlural } from '../../../shared/i18n';
import { describeApiError } from '../../../shared/api/describe-api-error';
import { useToast } from '../../../shared/ui/toast-provider';
import { PAYMENT_METHOD_LABEL_KEY, type MappablePaymentMethod } from '../lib/payment-method-map';
import { useSetPaymentMethodMapEntryMutation } from './use-set-payment-method-map-entry-mutation';

export interface ClassifyPaymentInput {
  connectionId: string;
  /** The connection's name, for the toast. */
  connectionName: string;
  sourcePaymentMethod: string;
  /** What the operator sees the payment called. */
  name: string;
  /** `null` removes the operator's entry. */
  method: MappablePaymentMethod | null;
  /** The operator's entry before this change; `Undo` restores it. */
  previous: MappablePaymentMethod | null;
}

/**
 * Save one payment-kind answer and say what it did (#3775): which orders it
 * filled, with an Undo that puts the previous answer back. Orders already
 * filled stay filled - the backend never takes a method away from an order.
 */
export function useClassifyPayment(): {
  classify: (input: ClassifyPaymentInput) => void;
  isPending: boolean;
} {
  const mutation = useSetPaymentMethodMapEntryMutation();
  const { showToast } = useToast();
  const plural = usePlural();
  const copy = useMessages('connections').paymentKinds;
  const labels = useMessages('orders').paymentMethod;
  const { mutate } = mutation;

  const classify = useCallback(
    (input: ClassifyPaymentInput): void => {
      const vars = { name: input.name, channel: input.connectionName };
      mutate(
        {
          connectionId: input.connectionId,
          input: { sourcePaymentMethod: input.sourcePaymentMethod, method: input.method },
        },
        {
          onSuccess: (result) => {
            const kind = input.method === null ? '' : labels[PAYMENT_METHOD_LABEL_KEY[input.method]];
            const description =
              input.method === null
                ? interpolate(copy.removed, vars)
                : result.filledOrders > 0
                  ? plural(result.filledOrders, copy.savedFilled, { ...vars, kind })
                  : interpolate(copy.saved, { ...vars, kind });
            showToast({
              tone: 'success',
              title: copy.savedTitle,
              description,
              ...(input.previous === input.method
                ? {}
                : {
                    action: {
                      label: copy.undo,
                      onClick: (): void => {
                        mutate({
                          connectionId: input.connectionId,
                          input: {
                            sourcePaymentMethod: input.sourcePaymentMethod,
                            method: input.previous,
                          },
                        });
                      },
                    },
                  }),
            });
          },
          onError: (error) => {
            showToast({
              tone: 'error',
              title: copy.saveFailedTitle,
              description: describeApiError(error, 'connections'),
            });
          },
        },
      );
    },
    [copy, labels, mutate, plural, showToast],
  );

  return { classify, isPending: mutation.isPending };
}
