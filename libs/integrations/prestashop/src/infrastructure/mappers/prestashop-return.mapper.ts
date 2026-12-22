/**
 * PrestaShop merchandise-return mapper (#4624)
 *
 * Maps one `ps_order_return` (read through the module's `returns` endpoint,
 * module 1.12.0) onto the neutral `IncomingReturn`. Pure.
 *
 * `rawStatus` is a fixed English name for the state id, never the shop's
 * translated label: the label differs per back-office language, and a status
 * that changes with the operator's language cannot be compared over time.
 *
 * @module libs/integrations/prestashop/src/infrastructure/mappers
 */
import type { IncomingReturn } from '@openlinker/core/returns';
import type { PrestashopModuleReturn } from '../http/prestashop-openlinker-module.client.interface';

/** PrestaShop's built-in return states (`ps_order_return_state`). */
const STATE_NAMES: Readonly<Record<number, string>> = {
  1: 'WAITING_FOR_CONFIRMATION',
  2: 'WAITING_FOR_PACKAGE',
  3: 'PACKAGE_RECEIVED',
  4: 'DENIED',
  5: 'COMPLETED',
};

/** The states after which PrestaShop does nothing more with the return. */
export const PRESTASHOP_TERMINAL_RETURN_STATUSES: readonly string[] = ['DENIED', 'COMPLETED'];

export function prestashopReturnStatus(state: number): string {
  return STATE_NAMES[state] ?? `STATE_${state}`;
}

/** PrestaShop writes local time without a zone; it is read as written. */
function toIso(value: string): string {
  const parsed = new Date(value.replace(' ', 'T'));
  return Number.isNaN(parsed.getTime()) ? value : parsed.toISOString();
}

export function mapPrestashopReturn(ret: PrestashopModuleReturn): IncomingReturn {
  const rawStatus = prestashopReturnStatus(ret.state);
  const question = ret.question.trim();
  return {
    externalReturnId: String(ret.id),
    externalOrderId: ret.idOrder > 0 ? String(ret.idOrder) : null,
    rawStatus,
    createdAt: toIso(ret.dateAdd),
    isTerminalAtSource: PRESTASHOP_TERMINAL_RETURN_STATUSES.includes(rawStatus),
    lines: ret.lines.map((line) => ({
      externalLineId: String(line.idOrderDetail),
      ...(line.reference !== '' ? { sku: line.reference } : {}),
      ...(line.name !== '' ? { name: line.name } : {}),
      quantity: line.quantity,
      unitPrice: line.unitPriceTaxIncl,
      // PrestaShop has no per-line reason; the buyer explains in one question.
      ...(question !== '' ? { buyerComment: question } : {}),
      raw: line,
    })),
    raw: { ...ret, lines: undefined },
  };
}
