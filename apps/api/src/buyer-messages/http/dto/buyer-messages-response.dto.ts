/**
 * Buyer messages response DTOs (#3608 review)
 *
 * The explicit wire contract of every buyer-messages route. Each mapper copies
 * named fields only, so a field added to a domain type later (for example a
 * PII field) never reaches the client without a change here. Dates are ISO
 * 8601 strings.
 *
 * @module apps/api/src/buyer-messages/http/dto
 */
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  BuyerMessageAuthorValues,
  BuyerThreadKindValues,
  OrderEmailAvailabilityValues,
  OrderEmailStatusValues,
  type BuyerContactCapabilities,
  type BuyerInboxFilter,
  type BuyerInboxPage,
  type BuyerMessageAuthor,
  type BuyerReplyLimits,
  type BuyerReplyOutcome,
  type BuyerThreadKind,
  type BuyerThreadRecord,
  type IncomingBuyerMessage,
  type OpenedBuyerThread,
  type OrderBuyerContact,
  type OrderEmailAvailability,
  type OrderEmailRecord,
  type OrderEmailStatus,
} from '@openlinker/core/buyer-messages';

const iso = (d: Date | null): string | null => (d ? d.toISOString() : null);

export class BuyerReplyAttachmentLimitsDto {
  @ApiProperty() maxCount!: number;
  @ApiProperty() maxBytes!: number;
  @ApiProperty({ type: [String] }) mimeTypes!: string[];
}

export class BuyerReplyLimitsDto {
  @ApiProperty() maxTextLength!: number;
  @ApiProperty({ type: BuyerReplyAttachmentLimitsDto, nullable: true })
  attachments!: BuyerReplyAttachmentLimitsDto | null;
}

export class BuyerReplyLimitsByKindDto {
  @ApiProperty({ type: BuyerReplyLimitsDto }) conversation!: BuyerReplyLimitsDto;
  @ApiProperty({ type: BuyerReplyLimitsDto }) claim!: BuyerReplyLimitsDto;
}

export class BuyerContactCapabilitiesDto {
  @ApiProperty() connectionId!: string;
  @ApiProperty() connectionName!: string;
  @ApiProperty() platformType!: string;
  @ApiProperty() readsThreads!: boolean;
  @ApiProperty({ enum: ['message', 'message-types', 'customer-note', 'email', 'none'] })
  reply!: BuyerContactCapabilities['reply'];
  @ApiProperty({ type: BuyerReplyLimitsByKindDto, nullable: true })
  replyLimits!: BuyerReplyLimitsByKindDto | null;
  @ApiProperty({ type: String, nullable: true }) messagesPanelName!: string | null;
  @ApiProperty() readsReturnComments!: boolean;
  @ApiProperty() accessMissing!: boolean;
  @ApiProperty({ type: String, nullable: true }) lastCheckedAt!: string | null;
}

export class BuyerThreadDto {
  @ApiProperty() id!: string;
  @ApiProperty() connectionId!: string;
  @ApiProperty() externalThreadId!: string;
  @ApiProperty({ enum: BuyerThreadKindValues }) kind!: BuyerThreadKind;
  @ApiProperty({ type: String, nullable: true }) internalOrderId!: string | null;
  @ApiProperty({ type: String, nullable: true }) externalOrderId!: string | null;
  @ApiProperty({ type: String, nullable: true }) offerExternalId!: string | null;
  @ApiProperty({ type: String, nullable: true }) offerTitle!: string | null;
  @ApiProperty({ type: String, nullable: true, description: 'NULL when OL_STORE_PII=false.' })
  subject!: string | null;
  @ApiProperty({ type: String, nullable: true, description: 'NULL when OL_STORE_PII=false.' })
  buyerLabel!: string | null;
  @ApiProperty({ type: String, nullable: true }) lastMessageAt!: string | null;
  @ApiProperty({ enum: BuyerMessageAuthorValues, nullable: true })
  lastMessageAuthor!: BuyerMessageAuthor | null;
  @ApiProperty({ type: String, nullable: true, description: 'NULL when OL_STORE_PII=false.' })
  lastMessagePreview!: string | null;
  @ApiProperty() unread!: boolean;
  @ApiProperty() awaitingReply!: boolean;
  @ApiProperty({ type: String, nullable: true }) claimStatus!: string | null;
  @ApiProperty({ type: String, nullable: true }) claimReplyDeadlineAt!: string | null;
  @ApiProperty() closed!: boolean;
  @ApiProperty({ type: String, nullable: true }) channelUrl!: string | null;
}

export class BuyerInboxThreadDto extends BuyerThreadDto {
  @ApiProperty({ type: String, nullable: true }) orderNumber!: string | null;
}

export class BuyerInboxCountsDto implements Record<BuyerInboxFilter, number> {
  @ApiProperty() all!: number;
  @ApiProperty() unread!: number;
  @ApiProperty() awaiting!: number;
  @ApiProperty() claim!: number;
}

export class BuyerInboxResponseDto {
  @ApiProperty({ type: [BuyerInboxThreadDto] }) items!: BuyerInboxThreadDto[];
  @ApiProperty() total!: number;
  @ApiProperty({ type: BuyerInboxCountsDto }) counts!: BuyerInboxCountsDto;
  @ApiProperty({ type: [BuyerContactCapabilitiesDto] })
  connections!: BuyerContactCapabilitiesDto[];
}

export class BuyerMessageAttachmentDto {
  @ApiProperty({ type: String, nullable: true }) externalId!: string | null;
  @ApiProperty() fileName!: string;
  @ApiProperty({ type: Number, nullable: true }) sizeBytes!: number | null;
  @ApiProperty({ type: String, nullable: true }) mimeType!: string | null;
}

export class BuyerMessageDto {
  @ApiProperty() externalMessageId!: string;
  @ApiProperty({ enum: BuyerMessageAuthorValues }) author!: BuyerMessageAuthor;
  @ApiProperty() text!: string;
  @ApiProperty() createdAt!: string;
  @ApiProperty({ type: [BuyerMessageAttachmentDto] }) attachments!: BuyerMessageAttachmentDto[];
}

export class OpenedBuyerThreadResponseDto {
  @ApiProperty({ type: BuyerThreadDto }) record!: BuyerThreadDto;
  @ApiProperty({ type: [BuyerMessageDto] }) messages!: BuyerMessageDto[];
  @ApiProperty({ type: BuyerReplyLimitsDto, nullable: true }) replyLimits!: BuyerReplyLimitsDto | null;
  @ApiProperty() bodiesNotStored!: boolean;
}

export class BuyerReplyResponseDto extends BuyerThreadDto {
  @ApiProperty({
    type: Boolean,
    nullable: true,
    description: 'False: the channel did not email the buyer. Null: the channel does not say.',
  })
  buyerEmailed!: boolean | null;
}

export class OrderMessageTypeTextDto {
  @ApiProperty() maxLength!: number;
}

export class OrderMessageTypeFilesDto {
  @ApiProperty() minCount!: number;
  @ApiProperty() maxCount!: number;
}

export class OrderMessageTypeDto {
  @ApiProperty() id!: string;
  @ApiProperty({ type: OrderMessageTypeTextDto, nullable: true }) text!: OrderMessageTypeTextDto | null;
  @ApiProperty({ type: OrderMessageTypeFilesDto, nullable: true })
  files!: OrderMessageTypeFilesDto | null;
  @ApiProperty() needsCoverageDates!: boolean;
}

export class OrderCustomerNoteDto {
  @ApiProperty() text!: string;
  @ApiProperty({ type: String, nullable: true }) createdAt!: string | null;
}

export class OrderCustomerNotesDto {
  @ApiProperty({ enum: ['append', 'replace'] }) mode!: 'append' | 'replace';
  @ApiProperty({ type: [OrderCustomerNoteDto] }) notes!: OrderCustomerNoteDto[];
  @ApiProperty({ type: String, nullable: true }) privateNote!: string | null;
}

export class BuyerReturnCommentDto {
  @ApiProperty() text!: string;
  @ApiProperty({ type: String, nullable: true }) reason!: string | null;
  @ApiProperty({ type: String, nullable: true }) createdAt!: string | null;
}

export class OrderEmailDto {
  @ApiProperty() id!: string;
  @ApiProperty({
    enum: OrderEmailStatusValues,
    description: '`sending` that stays: the mail server never answered, so nobody knows whether it went out.',
  })
  status!: OrderEmailStatus;
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'NULL when OL_STORE_PII=false or the buyer data was removed.',
  })
  subject!: string | null;
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'NULL when OL_STORE_PII=false or the buyer data was removed.',
  })
  text!: string | null;
  @ApiProperty({ type: String, nullable: true, description: 'Who sent it; NULL when the user is gone.' })
  sentByName!: string | null;
  @ApiProperty() createdAt!: string;
}

export class OrderEmailContactDto {
  @ApiProperty({ enum: OrderEmailAvailabilityValues }) availability!: OrderEmailAvailability;
  @ApiProperty({ type: String, nullable: true, description: "Where the buyer's answer goes." })
  answersGoTo!: string | null;
  @ApiProperty() maxSubjectLength!: number;
  @ApiProperty() maxTextLength!: number;
  @ApiProperty({ type: [OrderEmailDto], description: 'Newest first.' }) emails!: OrderEmailDto[];
}

export class OrderBuyerContactResponseDto {
  @ApiProperty() internalOrderId!: string;
  @ApiProperty({ type: BuyerContactCapabilitiesDto, nullable: true })
  capabilities!: BuyerContactCapabilitiesDto | null;
  @ApiProperty({ type: [BuyerThreadDto] }) threads!: BuyerThreadDto[];
  @ApiProperty({ type: OrderCustomerNotesDto, nullable: true })
  customerNotes!: OrderCustomerNotesDto | null;
  @ApiPropertyOptional({ type: [OrderMessageTypeDto], nullable: true })
  messageTypes!: OrderMessageTypeDto[] | null;
  @ApiPropertyOptional({ type: [BuyerReturnCommentDto], nullable: true })
  returnComments!: BuyerReturnCommentDto[] | null;
  @ApiProperty({
    type: OrderEmailContactDto,
    nullable: true,
    description: "Set only where the seller reaches the buyer by email (`capabilities.reply` is `email`).",
  })
  email!: OrderEmailContactDto | null;
  @ApiProperty({
    enum: ['customerNotes', 'messageTypes', 'returnComments', 'email'],
    isArray: true,
    description: 'Parts that could not be read this time; never returned as empty.',
  })
  failedParts!: OrderBuyerContact['failedParts'];
}

const toCounts = (c: Record<BuyerInboxFilter, number>): BuyerInboxCountsDto => ({
  all: c.all,
  unread: c.unread,
  awaiting: c.awaiting,
  claim: c.claim,
});

export function toReplyLimitsDto(l: BuyerReplyLimits | null): BuyerReplyLimitsDto | null {
  if (!l) return null;
  return {
    maxTextLength: l.maxTextLength,
    attachments: l.attachments
      ? {
          maxCount: l.attachments.maxCount,
          maxBytes: l.attachments.maxBytes,
          mimeTypes: [...l.attachments.mimeTypes],
        }
      : null,
  };
}

export function toCapabilitiesDto(c: BuyerContactCapabilities): BuyerContactCapabilitiesDto {
  return {
    connectionId: c.connectionId,
    connectionName: c.connectionName,
    platformType: c.platformType,
    readsThreads: c.readsThreads,
    reply: c.reply,
    replyLimits: c.replyLimits
      ? {
          conversation: toReplyLimitsDto(c.replyLimits.conversation) as BuyerReplyLimitsDto,
          claim: toReplyLimitsDto(c.replyLimits.claim) as BuyerReplyLimitsDto,
        }
      : null,
    messagesPanelName: c.messagesPanelName,
    readsReturnComments: c.readsReturnComments,
    accessMissing: c.accessMissing,
    lastCheckedAt: c.lastCheckedAt,
  };
}

export function toThreadDto(t: BuyerThreadRecord): BuyerThreadDto {
  return {
    id: t.id,
    connectionId: t.connectionId,
    externalThreadId: t.externalThreadId,
    kind: t.kind,
    internalOrderId: t.internalOrderId,
    externalOrderId: t.externalOrderId,
    offerExternalId: t.offerExternalId,
    offerTitle: t.offerTitle,
    subject: t.subject,
    buyerLabel: t.buyerLabel,
    lastMessageAt: iso(t.lastMessageAt),
    lastMessageAuthor: t.lastMessageAuthor,
    lastMessagePreview: t.lastMessagePreview,
    unread: t.unread,
    awaitingReply: t.awaitingReply,
    claimStatus: t.claimStatus,
    claimReplyDeadlineAt: iso(t.claimReplyDeadlineAt),
    closed: t.closed,
    channelUrl: t.channelUrl,
  };
}

export function toInboxDto(
  page: BuyerInboxPage,
  connections: BuyerContactCapabilities[]
): BuyerInboxResponseDto {
  return {
    items: page.items.map((t) => ({ ...toThreadDto(t), orderNumber: t.orderNumber })),
    total: page.total,
    counts: toCounts(page.counts),
    connections: connections.map(toCapabilitiesDto),
  };
}

const toMessageDto = (m: IncomingBuyerMessage): BuyerMessageDto => ({
  externalMessageId: m.externalMessageId,
  author: m.author,
  text: m.text,
  createdAt: m.createdAt,
  attachments: m.attachments.map((a) => ({
    externalId: a.externalId,
    fileName: a.fileName,
    sizeBytes: a.sizeBytes,
    mimeType: a.mimeType,
  })),
});

export function toOpenedThreadDto(o: OpenedBuyerThread): OpenedBuyerThreadResponseDto {
  return {
    record: toThreadDto(o.record),
    messages: o.messages.map(toMessageDto),
    replyLimits: toReplyLimitsDto(o.replyLimits),
    bodiesNotStored: o.bodiesNotStored,
  };
}

export function toReplyDto(o: BuyerReplyOutcome): BuyerReplyResponseDto {
  return { ...toThreadDto(o.thread), buyerEmailed: o.buyerEmailed };
}

export function toOrderEmailDto(
  e: OrderEmailRecord,
  userNames: ReadonlyMap<string, string>
): OrderEmailDto {
  return {
    id: e.id,
    status: e.status,
    subject: e.subject,
    text: e.text,
    sentByName: userNames.get(e.sentByUserId) ?? null,
    createdAt: e.createdAt.toISOString(),
  };
}

export function toOrderContactDto(
  c: OrderBuyerContact,
  userNames: ReadonlyMap<string, string>
): OrderBuyerContactResponseDto {
  return {
    internalOrderId: c.internalOrderId,
    capabilities: c.capabilities ? toCapabilitiesDto(c.capabilities) : null,
    threads: c.threads.map(toThreadDto),
    customerNotes: c.customerNotes
      ? {
          mode: c.customerNotes.mode,
          notes: c.customerNotes.notes.map((n) => ({ text: n.text, createdAt: n.createdAt })),
          privateNote: c.customerNotes.privateNote,
        }
      : null,
    messageTypes: c.messageTypes
      ? c.messageTypes.map((m) => ({
          id: m.id,
          text: m.text ? { maxLength: m.text.maxLength } : null,
          files: m.files ? { minCount: m.files.minCount, maxCount: m.files.maxCount } : null,
          needsCoverageDates: m.needsCoverageDates,
        }))
      : null,
    returnComments: c.returnComments
      ? c.returnComments.map((r) => ({ text: r.text, reason: r.reason, createdAt: r.createdAt }))
      : null,
    email: c.email
      ? {
          availability: c.email.availability,
          answersGoTo: c.email.answersGoTo,
          maxSubjectLength: c.email.maxSubjectLength,
          maxTextLength: c.email.maxTextLength,
          emails: c.email.emails.map((e) => toOrderEmailDto(e, userNames)),
        }
      : null,
    failedParts: [...c.failedParts],
  };
}
