/**
 * Sales-Document Order Check Response DTOs (#4489)
 *
 * The wire shape of `GET /sales-documents/order-check`, matching
 * `SalesDocumentOrderCheckPage` in `apps/web` field for field. Money travels
 * as a decimal string and instants as ISO-8601; an absent fact is omitted,
 * never `false`, so "unknown" stays distinguishable from "no".
 *
 * @module apps/api/src/sales-documents/http/dto
 */
import { ApiProperty } from '@nestjs/swagger';
import type {
  SalesDocumentOrderCheckItem,
  SalesDocumentOrderCheckPage,
} from '@openlinker/core/orders';
import type { SalesDocumentOrderFacts } from '@openlinker/core/sales-documents';
import { SalesDocumentDecisionDto, SalesDocumentRoutingTraceDto } from './sales-document-dry-run-result-response.dto';

export class SalesDocumentOrderCheckFactsDto {
  @ApiProperty({ nullable: true, description: 'Delivery country routing reads.' })
  country!: string | null;

  @ApiProperty({ nullable: true, description: '`null` = no real source (manual or system).' })
  sourceConnectionId!: string | null;

  @ApiProperty({ required: false, description: 'Absent = the source asserted nothing.' })
  buyerHasTaxId?: boolean;

  @ApiProperty({ required: false, description: 'Absent = the source asserted nothing.' })
  buyerWantsInvoice?: boolean;

  @ApiProperty({ description: 'Gross total, decimal string.' })
  totalGross!: string;

  @ApiProperty()
  currency!: string;

  @ApiProperty({ nullable: true, description: '`null` = the source reported no payment method.' })
  paymentMethod!: string | null;

  @ApiProperty({ description: 'ISO-8601; when the order was placed, else when OpenLinker stored it.' })
  placedAt!: string;

  static fromFacts(facts: SalesDocumentOrderFacts, placedAt: Date): SalesDocumentOrderCheckFactsDto {
    return {
      country: facts.country,
      sourceConnectionId: facts.sourceConnectionId ?? null,
      ...(facts.buyerHasTaxId !== undefined ? { buyerHasTaxId: facts.buyerHasTaxId } : {}),
      ...(facts.buyerWantsInvoice !== undefined ? { buyerWantsInvoice: facts.buyerWantsInvoice } : {}),
      totalGross: String(facts.totalGross),
      currency: facts.currency,
      paymentMethod: facts.paymentMethod ?? null,
      placedAt: placedAt.toISOString(),
    };
  }
}

export class SalesDocumentOrderCheckIssuedDto {
  @ApiProperty({ nullable: true, description: 'The number the document bears, once it has one.' })
  number!: string | null;

  @ApiProperty({ description: '`invoice` or `fiscal-receipt`.' })
  kind!: string;

  @ApiProperty()
  connectionId!: string;
}

export class SalesDocumentOrderCheckItemDto {
  @ApiProperty()
  orderId!: string;

  @ApiProperty({ nullable: true })
  orderNumber!: string | null;

  @ApiProperty({ nullable: true })
  buyer!: string | null;

  @ApiProperty({ type: SalesDocumentOrderCheckFactsDto })
  facts!: SalesDocumentOrderCheckFactsDto;

  @ApiProperty({ type: SalesDocumentRoutingTraceDto, description: "The CURRENT rules' answer, also for an issued order." })
  trace!: SalesDocumentRoutingTraceDto;

  @ApiProperty({ type: SalesDocumentOrderCheckIssuedDto, nullable: true, description: '`null` while no document exists.' })
  issued!: SalesDocumentOrderCheckIssuedDto | null;

  static fromDomain(item: SalesDocumentOrderCheckItem): SalesDocumentOrderCheckItemDto {
    return {
      orderId: item.orderId,
      orderNumber: item.orderNumber,
      buyer: item.buyer,
      facts: SalesDocumentOrderCheckFactsDto.fromFacts(item.facts, item.placedAt),
      trace: SalesDocumentRoutingTraceDto.fromDomain(item.trace),
      issued: item.issued === null ? null : { ...item.issued },
    };
  }
}

export class SalesDocumentOrderCheckOutcomeDto {
  @ApiProperty({ type: SalesDocumentDecisionDto })
  decision!: SalesDocumentDecisionDto;

  @ApiProperty()
  count!: number;
}

export class SalesDocumentOrderCheckSummaryDto {
  @ApiProperty({ description: 'Waiting orders matching the filters, whatever the tab.' })
  waiting!: number;

  @ApiProperty({ description: 'Orders with a document matching the filters, whatever the tab.' })
  issued!: number;

  @ApiProperty({ type: [SalesDocumentOrderCheckOutcomeDto], description: 'What WAITING orders get, biggest first.' })
  outcomes!: SalesDocumentOrderCheckOutcomeDto[];

  @ApiProperty({ description: '`outcomes` covers only the newest waiting orders up to the server cap.' })
  outcomesCapped!: boolean;
}

export class SalesDocumentOrderCheckPageDto {
  @ApiProperty({ type: [SalesDocumentOrderCheckItemDto] })
  items!: SalesDocumentOrderCheckItemDto[];

  @ApiProperty({ type: SalesDocumentOrderCheckSummaryDto })
  summary!: SalesDocumentOrderCheckSummaryDto;

  @ApiProperty({ nullable: true, description: 'Pass back as `cursor` for the next page; `null` on the last.' })
  nextCursor!: string | null;

  @ApiProperty({ description: 'The window the check covers, in days.' })
  windowDays!: number;

  @ApiProperty({ description: 'ISO-8601 lower bound of the window.' })
  since!: string;

  static fromDomain(page: SalesDocumentOrderCheckPage, nextCursor: string | null): SalesDocumentOrderCheckPageDto {
    return {
      items: page.items.map((item) => SalesDocumentOrderCheckItemDto.fromDomain(item)),
      summary: {
        waiting: page.summary.waiting,
        issued: page.summary.issued,
        outcomes: page.summary.outcomes.map((outcome) => ({
          decision: SalesDocumentDecisionDto.fromDomain(outcome.decision),
          count: outcome.count,
        })),
        outcomesCapped: page.summary.outcomesCapped,
      },
      nextCursor,
      windowDays: page.windowDays,
      since: page.since.toISOString(),
    };
  }
}
