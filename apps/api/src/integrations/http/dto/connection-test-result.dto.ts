/**
 * Connection Test Result DTO
 *
 * Response shape for `POST /connections/:id/test`. Mirrors the core
 * `ConnectionTestResult` type so the FE can render pass/fail + latency.
 *
 * @module apps/api/src/integrations/http/dto
 */
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ConnectionTestOutcome,
  ConnectionTestOutcomeValues,
  PermissionAccess,
  PermissionAccessValues,
  UncheckedPermissionKind,
  UncheckedPermissionKindValues,
  resolveConnectionTestOutcome,
} from '@openlinker/core/integrations';
import type { ConnectionPermissionReport, ConnectionTestResult } from '@openlinker/core/integrations';

export class PermissionFindingDto {
  @ApiProperty({ example: 'payments', description: "The platform's identifier for the permission." })
  code!: string;

  @ApiProperty({ example: 'Płatności', description: "The platform's own name for it, as its panel shows it." })
  label!: string;

  @ApiProperty({ enum: PermissionAccessValues, example: 'read' })
  access!: PermissionAccess;

  @ApiPropertyOptional({ example: 'OrderSource', description: 'The OpenLinker capability that needs it.' })
  capability?: string;
}

export class UncheckedPermissionDto {
  @ApiProperty({ enum: UncheckedPermissionKindValues, example: 'write-access' })
  kind!: UncheckedPermissionKind;

  @ApiPropertyOptional({ example: 'Saldo konta', description: "The platform's word for the thing, when it has one." })
  label?: string;
}

export class ConnectionPermissionReportDto {
  @ApiProperty({ type: [PermissionFindingDto], description: 'Not granted, and an enabled capability needs it.' })
  missing!: PermissionFindingDto[];

  @ApiProperty({ type: [PermissionFindingDto], description: 'Not granted; the connection works with a limitation.' })
  optional!: PermissionFindingDto[];

  @ApiProperty({ type: [UncheckedPermissionDto], description: 'Cannot be checked on this platform before first use.' })
  unchecked!: UncheckedPermissionDto[];

  static fromDomain(report: ConnectionPermissionReport): ConnectionPermissionReportDto {
    const dto = new ConnectionPermissionReportDto();
    dto.missing = report.missing.map((m) => ({ ...m }));
    dto.optional = report.optional.map((m) => ({ ...m }));
    dto.unchecked = report.unchecked.map((u) => ({ ...u }));
    return dto;
  }
}

export class ConnectionTestResultDto {
  @ApiProperty({ example: true })
  success!: boolean;

  @ApiPropertyOptional({ example: 200 })
  status?: number;

  @ApiProperty({
    example: 'OK',
    description: "The tester's own English detail, for developers; the operator reads `outcome`.",
  })
  message!: string;

  @ApiProperty({
    enum: ConnectionTestOutcomeValues,
    example: 'ok',
    description: 'What the test found, as a stable code (#3866).',
  })
  outcome!: ConnectionTestOutcome;

  @ApiProperty({ example: 342 })
  latencyMs!: number;

  @ApiPropertyOptional({
    type: ConnectionPermissionReportDto,
    description: 'What the platform granted (#4459). Absent when the tester does not check permissions.',
  })
  permissions?: ConnectionPermissionReportDto;

  static fromDomain(result: ConnectionTestResult): ConnectionTestResultDto {
    const dto = new ConnectionTestResultDto();
    dto.success = result.success;
    dto.status = result.status;
    dto.message = result.message;
    dto.outcome = resolveConnectionTestOutcome(result);
    dto.latencyMs = result.latencyMs;
    if (result.permissions) dto.permissions = ConnectionPermissionReportDto.fromDomain(result.permissions);
    return dto;
  }
}
