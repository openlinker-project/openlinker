/**
 * Channel sending-off issues (#4775)
 *
 * Creating or re-publishing a listing always sends a stock quantity and a
 * price. A channel whose stock or price sending is switched off (a channel
 * being moved over from another system) must get neither, so both builders
 * refuse such a write with these issues instead of building a command.
 *
 * @module libs/core/src/listings/application/services
 */
import {
  readSendsPrices,
  readSendsStock,
  type ConnectionConfig,
} from '@openlinker/core/identifier-mapping';

export interface ChannelSendingOffIssue {
  field: string;
  code: 'STOCK_SENDING_OFF' | 'PRICE_SENDING_OFF';
  message: string;
}

/** One issue per switch that is off; empty when the channel takes both. */
export function channelSendingOffIssues(
  config: ConnectionConfig | null | undefined
): ChannelSendingOffIssue[] {
  const issues: ChannelSendingOffIssue[] = [];
  if (!readSendsStock(config)) {
    issues.push({
      field: 'connection.config.sendStock',
      code: 'STOCK_SENDING_OFF',
      message:
        'Stock sending is off for this channel, so OpenLinker does not create or update listings there. Turn it on in the connection settings.',
    });
  }
  if (!readSendsPrices(config)) {
    issues.push({
      field: 'connection.config.sendPrices',
      code: 'PRICE_SENDING_OFF',
      message:
        'Price sending is off for this channel, so OpenLinker does not create or update listings there. Turn it on in the connection settings.',
    });
  }
  return issues;
}
