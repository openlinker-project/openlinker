/**
 * Link an offer to a product (#4749)
 *
 * @module apps/web/src/features/listings/components
 */
import { useState, type ReactElement } from 'react';
import {
  Alert,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from '@openlinker/ui';
import { describeApiError } from '../../../shared/api/describe-api-error';
import { interpolate, useMessages, usePlural } from '../../../shared/i18n';
import { useToast } from '../../../shared/ui/toast-provider';
import { BundleVariantPicker, type BundleProductChoice } from '../../bundles';
import type { UnlinkedOffer } from '../api/unlinked-offers.types';
import { useLinkOfferMutation } from '../hooks/use-link-offer-mutation';

export interface LinkOfferDialogProps {
  offer: UnlinkedOffer;
  channelName: string;
  onClose: () => void;
}

export function LinkOfferDialog({ offer, channelName, onClose }: LinkOfferDialogProps): ReactElement {
  const copy = useMessages('listings').unlinkedOffersPage.dialog;
  const plural = usePlural();
  const { showToast } = useToast();
  const mutation = useLinkOfferMutation();
  const [choice, setChoice] = useState<BundleProductChoice | null>(null);

  const submit = async (): Promise<void> => {
    if (choice === null) return;
    try {
      const { ordersEnqueued } = await mutation.mutateAsync({
        connectionId: offer.connectionId,
        externalOfferId: offer.externalOfferId,
        variantId: choice.variantId,
      });
      showToast({
        tone: 'success',
        title: copy.doneTitle,
        description: ordersEnqueued > 0 ? plural(ordersEnqueued, copy.doneOrders) : copy.done,
      });
      onClose();
    } catch {
      // Shown in the Alert below.
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="link-offer-dialog" data-testid="link-offer-dialog">
        <DialogTitle>{copy.title}</DialogTitle>
        <DialogDescription>
          {interpolate(copy.description, { channel: channelName, offer: offer.externalOfferId })}
        </DialogDescription>
        {offer.name ? (
          <p>
            <strong>{offer.name}</strong>
          </p>
        ) : null}
        <BundleVariantPicker
          label={copy.searchLabel}
          placeholder={copy.searchPlaceholder}
          onPick={setChoice}
          showSets={false}
          testIdPrefix="link-offer"
        />
        {choice ? (
          <p data-testid="link-offer-choice">
            {copy.chosen} <strong>{choice.name}</strong>{' '}
            {choice.sku ? <code>{choice.sku}</code> : null}
          </p>
        ) : null}
        <p className="muted-text">{interpolate(copy.note, { channel: channelName })}</p>
        {mutation.error ? <Alert tone="error">{describeApiError(mutation.error, 'listings')}</Alert> : null}
        <DialogFooter>
          <Button tone="secondary" onClick={onClose}>
            {copy.cancel}
          </Button>
          <Button
            tone="primary"
            disabled={choice === null || mutation.isPending}
            onClick={() => void submit()}
          >
            {mutation.isPending ? copy.submitting : copy.submit}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
