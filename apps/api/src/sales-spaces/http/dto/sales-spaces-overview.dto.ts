/**
 * Sales spaces Overview DTOs
 *
 * Codes only: every text belongs to the frontend.
 *
 * @module apps/api/src/sales-spaces/http/dto
 */
import { ApiProperty } from '@nestjs/swagger';
import { InvoiceTriggerModelValues, type InvoiceTriggerModel } from '@openlinker/core/invoicing';
import {
  ServedByValues,
  TroubleEffectValues,
  TroubleKindValues,
  type ConnectionTrouble,
  type SalesSpacesOverview,
  type OverviewConnection,
  type ServedBy,
} from '../../application/sales-spaces-overview.service.interface';
import { SalesSpaceResponseDto } from './sales-space.dto';

export class ServingDto {
  @ApiProperty({ type: String, nullable: true })
  connectionId!: string | null;

  @ApiProperty({ enum: ServedByValues })
  by!: ServedBy;
}

export class WayRulesDto {
  @ApiProperty()
  shipping!: boolean;

  @ApiProperty()
  documents!: boolean;
}

export class WayOrdersDto {
  @ApiProperty({ description: 'Orders go to the shop of the account and to no other' })
  onlyToShop!: boolean;

  @ApiProperty({
    type: [String],
    description: 'Other shops of the sales space; unless `onlyToShop`, they get the orders as well',
  })
  otherShopIds!: readonly string[];
}

export class AccountWayDto {
  @ApiProperty({ type: ServingDto })
  shop!: ServingDto;

  @ApiProperty({ type: ServingDto })
  locker!: ServingDto;

  @ApiProperty({ type: ServingDto })
  courier!: ServingDto;

  @ApiProperty({ type: ServingDto })
  invoice!: ServingDto;

  @ApiProperty({ type: ServingDto })
  receipt!: ServingDto;

  @ApiProperty({ type: WayRulesDto, description: 'Detailed rules that win over the choices' })
  rules!: WayRulesDto;

  @ApiProperty({ type: WayOrdersDto })
  orders!: WayOrdersDto;
}

export class ConnectionTroubleDto {
  @ApiProperty({ enum: TroubleKindValues })
  kind!: ConnectionTrouble['kind'];

  @ApiProperty({ enum: TroubleEffectValues, isArray: true })
  effects!: ConnectionTrouble['effects'];

  @ApiProperty({ type: [String], description: 'Every sales space that uses this connection' })
  salesSpaceIds!: readonly string[];
}

export class OverviewConnectionDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty()
  platformType!: string;

  @ApiProperty()
  status!: string;

  @ApiProperty({ type: Date, nullable: true })
  statusChangedAt!: Date | null;

  @ApiProperty({ type: [String] })
  enabledCapabilities!: string[];

  @ApiProperty({ type: String, nullable: true })
  salesSpaceId!: string | null;

  @ApiProperty({ type: [String] })
  sharedWithSalesSpaceIds!: readonly string[];

  @ApiProperty({ type: Number, nullable: true, description: '`null`: could not be read' })
  ordersToday!: number | null;

  @ApiProperty({ type: Date, nullable: true })
  lastOrderAt!: Date | null;

  @ApiProperty({
    enum: InvoiceTriggerModelValues,
    nullable: true,
    description: 'When a program issues its documents. `null`: it issues none',
  })
  issues!: InvoiceTriggerModel | null;

  @ApiProperty({ type: AccountWayDto, nullable: true, description: '`null`: not a sales account' })
  way!: AccountWayDto | null;

  @ApiProperty({ type: ConnectionTroubleDto, nullable: true })
  trouble!: ConnectionTroubleDto | null;

  static fromDomain({ connection, ...rest }: OverviewConnection): OverviewConnectionDto {
    return {
      id: connection.id,
      name: connection.name,
      platformType: connection.platformType,
      status: connection.status,
      statusChangedAt: connection.statusChangedAt ?? null,
      enabledCapabilities: connection.enabledCapabilities,
      ...rest,
    };
  }
}

export class OverviewOmsDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  name!: string;
}

export class SalesSpacesOverviewDto {
  @ApiProperty({ type: SalesSpaceResponseDto, isArray: true })
  salesSpaces!: SalesSpaceResponseDto[];

  @ApiProperty({ type: OverviewConnectionDto, isArray: true })
  connections!: OverviewConnectionDto[];

  @ApiProperty({
    type: OverviewOmsDto,
    nullable: true,
    description: "OpenLinker's own order handling, which belongs to no sales space",
  })
  oms!: OverviewOmsDto | null;

  static fromDomain({
    salesSpaces,
    connections,
    oms,
  }: SalesSpacesOverview): SalesSpacesOverviewDto {
    return {
      oms,
      salesSpaces: salesSpaces.map((salesSpace) => SalesSpaceResponseDto.fromDomain(salesSpace)),
      connections: connections.map((connection) => OverviewConnectionDto.fromDomain(connection)),
    };
  }
}
