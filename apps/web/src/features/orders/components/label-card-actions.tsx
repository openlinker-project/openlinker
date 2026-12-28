/**
 * Label card actions, order-detail variant (#4325)
 *
 * The action row of the shared label card. WHICH actions exist is decided by
 * `resolveLabelCardState` (the same decision the bench reads); this component
 * only runs them: generate, print, download, the two confirms (mark handed over,
 * void) and the host's fix-it nodes for a switched-off connection or a missing
 * carrier. An action whose gate refuses it keeps its place and says why in its
 * title, as the old action row did (#1905).
 *
 * Nothing here takes over shipping, checks with the carrier or picks another
 * carrier: none of those exist on main.
 *
 * @module apps/web/src/features/orders/components
 */
import { useState, type ReactElement, type ReactNode } from 'react';
import { useApiClient } from '../../../app/api/api-client-provider';
import {
  CancelShipmentErrorAlert,
  canRetryCancelShipment,
  classifyCancelShipmentError,
  getCarrierDisplayName,
  resolveLabelDownloadError,
  useCancelShipmentMutation,
  useLabelDownload,
  useNotifyDispatchedMutation,
  type LabelCardState,
  type Shipment,
} from '../../shipments';
import { interpolate, useMessages } from '../../../shared/i18n';
import { describeApiError } from '../../../shared/api/describe-api-error';
import { printBlob } from '../../../shared/lib/print-blob';
import {
  CardActions,
  LabelTagIcon,
  PrinterIcon,
  TruckIcon,
  type CardAction,
  type CardOverflowAction,
} from '../../../shared/ui';
import { Alert, ConfirmDialog } from '@openlinker/ui';
import { useToast } from '../../../shared/ui/toast-provider';
import {
  generateLabelBlockReason,
  PAYMENT_BLOCKS_DISPATCH,
  resolveGenerateLabelBlock,
} from './shipment-action-buttons';
import type { PaymentStatus } from '../api/order-snapshot.schema';

export interface LabelCardActionsProps {
  state: LabelCardState;
  /** The shipment the card is about; `null` when the order has none. */
  shipment: Shipment | null;
  canWrite: boolean;
  paymentStatus: PaymentStatus | undefined;
  routeUnavailable: boolean;
  onGenerateLabelClick: () => void;
  /** Opens the label form with the pickup point editable; falls back to `onGenerateLabelClick`. */
  onChangePickupClick?: () => void;
  /** The sales channel's name, for the confirms that tell it something. */
  channelName: string | null;
  /** The channel already answered that it takes no shipping notices, so the confirm must not promise one. */
  channelTakesNoNotice: boolean;
  /** The host's own nodes for the two fix-it actions (they deep-link elsewhere). */
  fixItNodes: Partial<Record<'switchOn' | 'assignCarrier', ReactNode>>;
  /** Opens the host's Change size dialog; absent hides the action (nothing to open). */
  onChangeSize?: () => void;
  /** Replaces the whole row for a state the host handles itself. */
  children?: ReactNode;
}

export function LabelCardActions(props: LabelCardActionsProps): ReactElement | null {
  const { state, shipment, canWrite } = props;
  const copy = useMessages('shipments').labelCard.actions;
  const orders = useMessages('orders');
  const ordersCopy = orders.shipmentActionButtons;
  const apiClient = useApiClient();
  const { showToast } = useToast();
  const cancelMutation = useCancelShipmentMutation();
  const notifyMutation = useNotifyDispatchedMutation();
  const labelDownload = useLabelDownload();
  const [confirm, setConfirm] = useState<null | 'handed' | 'void' | 'voidSent'>(null);

  const paymentBlocks =
    props.paymentStatus !== undefined && PAYMENT_BLOCKS_DISPATCH.has(props.paymentStatus);
  const generateBlock = resolveGenerateLabelBlock({
    shipment,
    canWrite,
    paymentBlocksDispatch: paymentBlocks,
    routeUnavailable: props.routeUnavailable,
  });
  const writeBlock = canWrite ? undefined : ordersCopy.blockReason.permission;

  const print = (): void => {
    if (shipment === null) return;
    void apiClient.shipments
      .downloadLabel(shipment.id)
      .then((blob) => {
        if (!printBlob(blob)) showToast({ tone: 'warning', description: copy.printFailed });
      })
      .catch(() => {
        showToast({ tone: 'warning', description: copy.printFailed });
      });
  };
  const download = (): void => {
    if (shipment === null) return;
    void labelDownload.download(shipment.id).then((result) => {
      if (!result.ok) {
        const mapped = resolveLabelDownloadError(result.error);
        showToast({ tone: mapped.tone, title: mapped.title, description: mapped.description });
      }
    });
  };

  const actions: CardAction[] = [];
  const overflow: CardOverflowAction[] = [];
  const fixIts: ReactNode[] = [];

  for (const action of state.actions) {
    if (action.id === 'switchOn' || action.id === 'assignCarrier') {
      const node = props.fixItNodes[action.id];
      if (node !== undefined && node !== null) fixIts.push(node);
      continue;
    }
    if (action.id === 'changePickup') {
      // Same form as Generate again: the pickup point is a field of that form.
      actions.push({
        key: action.id,
        label: copy.changePickup,
        tone: 'quiet',
        onClick: props.onChangePickupClick ?? props.onGenerateLabelClick,
        disabledReason: generateBlock === null ? undefined : generateLabelBlockReason(generateBlock, ordersCopy),
      });
      continue;
    }
    if (action.overflow) {
      if (action.id === 'changeSize') {
        // Voids and re-buys, so it needs the same permission as every other label write.
        if (canWrite && props.onChangeSize !== undefined) {
          overflow.push({ key: action.id, label: copy.changeSize, onClick: props.onChangeSize });
        }
      } else if (action.id === 'download') {
        if (shipment?.labelPdfRef != null) {
          overflow.push({ key: action.id, label: copy.download, onClick: download });
        }
      } else if (action.id === 'void' || action.id === 'voidSent') {
        if (canWrite) {
          overflow.push({
            key: action.id,
            label: copy[action.id],
            onClick: () => {
              setConfirm(action.id === 'void' ? 'void' : 'voidSent');
            },
          });
        }
      }
      continue;
    }
    const tone = action.emphasis === 'primary' ? 'primary' : 'quiet';
    switch (action.id) {
      case 'generate':
      case 'regenerate':
      case 'generateNew':
        actions.push({
          key: action.id,
          label: copy[action.id],
          tone,
          // The mock draws the label glyph on the first generate only; a retry
          // after a failure carries the words alone.
          icon: action.id === 'generate' ? <LabelTagIcon size={14} /> : undefined,
          onClick: props.onGenerateLabelClick,
          disabledReason:
            generateBlock === null ? undefined : generateLabelBlockReason(generateBlock, ordersCopy),
        });
        break;
      case 'print':
        actions.push({
          key: action.id,
          label: copy.print,
          tone,
          icon: <PrinterIcon size={14} />,
          onClick: print,
        });
        break;
      case 'markHandedOver':
        actions.push({
          key: action.id,
          label: copy.markHandedOver,
          tone,
          icon: <TruckIcon size={14} />,
          onClick: () => {
            setConfirm('handed');
          },
          disabledReason: writeBlock,
        });
        break;
      case 'download':
        actions.push({
          key: action.id,
          label: labelDownload.isDownloading ? copy.downloading : copy.downloadShort,
          tone,
          icon: <PrinterIcon size={14} />,
          onClick: download,
          disabledReason:
            shipment?.labelPdfRef == null ? ordersCopy.downloadUnavailable : undefined,
        });
        break;
      default:
        break;
    }
  }

  const carrierName = getCarrierDisplayName(shipment?.carrier ?? null);
  const tracking = shipment?.trackingNumber ?? '';

  const handedPoints = (
    <ul className="label-card-confirm__points">
      <li>
        {interpolate(
          props.channelTakesNoNotice
            ? orders.shippingNotice.leadUnsupported
            : tracking === ''
              ? props.channelName === null
                ? copy.handedConfirm.channelToldNoNumber
                : copy.handedConfirm.channelToldNamedNoNumber
              : props.channelName === null
                ? copy.handedConfirm.channelTold
                : copy.handedConfirm.channelToldNamed,
          { channel: props.channelName ?? '', tracking },
        )}
      </li>
      <li>{copy.handedConfirm.buyerMail}</li>
    </ul>
  );
  const voidDescription =
    carrierName === null
      ? copy.voidConfirm.carrierVoidsNoName
      : interpolate(copy.voidConfirm.carrierVoids, { carrier: carrierName });
  const voidPoints = (
    <ul className="label-card-confirm__points">
      {confirm === 'voidSent' ? (
        <li>
          {props.channelName === null
            ? copy.voidConfirm.channelKnowsNoName
            : interpolate(copy.voidConfirm.channelKnows, { channel: props.channelName })}
        </li>
      ) : null}
      <li>{copy.voidConfirm.refund}</li>
    </ul>
  );

  if (actions.length === 0 && overflow.length === 0 && fixIts.length === 0) {
    return props.children === undefined ? null : <>{props.children}</>;
  }

  return (
    <>
      <div className="label-card-actions">
        <CardActions actions={actions} overflow={overflow} moreLabel={copy.more} />
        {fixIts.length > 0 ? <div className="card-actions label-card-actions__fix">{fixIts}</div> : null}
      </div>
      {shipment === null ? null : (
        <>
          <ConfirmDialog
            open={confirm === 'handed'}
            onOpenChange={(open) => {
              if (!open) {
                setConfirm(null);
                notifyMutation.reset();
              }
            }}
            title={copy.handedConfirm.title}
            description={copy.handedConfirm.onlyIfTaken}
            body={
              <>
                {handedPoints}
                {notifyMutation.isError ? <Alert tone="error">{describeApiError(notifyMutation.error)}</Alert> : null}
              </>
            }
            confirmLabel={
              notifyMutation.isPending ? copy.handedConfirm.confirming : copy.handedConfirm.confirm
            }
            cancelLabel={copy.handedConfirm.cancel}
            tone="default"
            isConfirming={notifyMutation.isPending}
            onConfirm={() => {
              notifyMutation.mutate(shipment.id, { onSuccess: () => setConfirm(null) });
            }}
          />
          <ConfirmDialog
            open={confirm === 'void' || confirm === 'voidSent'}
            onOpenChange={(open) => {
              if (!open) {
                setConfirm(null);
                cancelMutation.reset();
              }
            }}
            title={
              tracking === ''
                ? copy.voidConfirm.titleNoNumber
                : interpolate(copy.voidConfirm.title, { tracking })
            }
            description={voidDescription}
            body={
              <>
                {voidPoints}
                {cancelMutation.isError ? (
                  <CancelShipmentErrorAlert error={cancelMutation.error} />
                ) : null}
              </>
            }
            confirmLabel={
              cancelMutation.isPending ? copy.voidConfirm.confirming : copy.voidConfirm.confirm
            }
            cancelLabel={copy.voidConfirm.keep}
            tone="danger"
            isConfirming={cancelMutation.isPending}
            confirmDisabled={
              cancelMutation.isError &&
              !canRetryCancelShipment(classifyCancelShipmentError(cancelMutation.error))
            }
            onConfirm={() => {
              cancelMutation.mutate(shipment.id, { onSuccess: () => setConfirm(null) });
            }}
          />
        </>
      )}
    </>
  );
}
