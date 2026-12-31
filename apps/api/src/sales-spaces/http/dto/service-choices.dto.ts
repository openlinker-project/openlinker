/**
 * Service Choices DTO
 *
 * @module apps/api/src/sales-spaces/http/dto
 */
import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

const Choice = (description: string): PropertyDecorator => (target, key) => {
  ApiPropertyOptional({ type: String, description })(target, key);
  for (const rule of [IsOptional(), IsString(), MinLength(1), MaxLength(64)]) rule(target, key);
};

export class ServiceChoicesDto {
  @Choice('Shop that keeps the products and takes the orders: a connection id, or "none"')
  shop?: string;

  @Choice('Carrier for lockers and points: a connection id, "self" or "none"')
  locker?: string;

  @Choice('Carrier for home delivery: a connection id, "self" or "none"')
  courier?: string;

  @Choice('Program that issues invoices: a connection id, or "none"')
  invoice?: string;

  @Choice('Program that issues receipts: a connection id, or "none"')
  receipt?: string;

  @ApiPropertyOptional({
    description: 'Orders only to the shop of the account; `false` sends them to every shop',
  })
  @IsOptional()
  @IsBoolean()
  onlyToShop?: boolean;
}
