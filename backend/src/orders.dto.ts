import { BadRequestException } from '@nestjs/common';
import { ApiProperty, ApiPropertyOptional, PickType } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsIn,
  IsInt,
  IsObject,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { AdminQuery, maxInt } from './admin.dto';

export const countedStatuses = [
  'PENDING_PAYMENT',
  'PENDING_DELIVERY',
  'PENDING_RECEIPT',
  'COMPLETE',
];
const statuses = [
  'ALL',
  ...countedStatuses,
  'PENDING_REVIEW',
  'PAYMENT_TIMEOUT',
  'CANCELED_NOT_PAYMENT',
  'CANCELED_PAYMENT',
  'CANCELED_REJECTION',
];

export class OrderQuery extends PickType(AdminQuery, ['page', 'pageSize']) {
  @ApiPropertyOptional({ enum: statuses })
  @IsIn(statuses)
  status = 'ALL';
}

export class AdminOrderQuery extends OrderQuery {
  @ApiPropertyOptional()
  @ValidateIf((_, v) => v !== undefined)
  @IsString()
  keyword?: string;
}

class OrderLine {
  @ApiProperty({ example: 'MOCK-SKU-CB-2' })
  @IsString()
  @Matches(/\S/)
  skuId!: string;

  @ApiProperty({ example: 1 })
  @IsInt()
  @Min(1)
  @Max(maxInt)
  quantity!: number;

  @ApiProperty({ example: 2990, description: '用于核对价格变化，单位分' })
  @IsInt()
  @Min(0)
  @Max(maxInt)
  priceCents!: number;

  @ApiPropertyOptional()
  @ValidateIf((_, v) => v !== undefined)
  @IsString()
  @Matches(/\S/)
  cartId?: string;
}

class Invoice {
  @ApiProperty({ enum: [5] })
  @IsIn([5])
  invoiceType!: number;

  @ApiProperty({ enum: [1, 2] })
  @IsIn([1, 2])
  titleType!: number;

  @ApiProperty({ enum: [1, 2] })
  @IsIn([1, 2])
  contentType!: number;

  @ApiProperty()
  @IsString()
  @Matches(/\S/)
  buyerName!: string;

  @ApiProperty()
  @IsString()
  @Matches(/\S/)
  email!: string;

  @ApiPropertyOptional({ description: '个人抬头必填' })
  @ValidateIf((_, v) => v !== undefined)
  @IsString()
  buyerPhone?: string;

  @ApiPropertyOptional({ description: '公司抬头必填' })
  @ValidateIf((_, v) => v !== undefined)
  @IsString()
  buyerTaxNo?: string;
}

export class SubmitOrder {
  @ApiProperty({ description: '一次提交使用一个标识，重试时沿用', example: 'checkout-001' })
  @IsString()
  @Matches(/^\S+$/)
  @MaxLength(128)
  submissionId!: string;

  @ApiProperty({ type: [OrderLine] })
  @IsArray()
  @ArrayMinSize(1)
  @IsObject({ each: true })
  @ValidateNested({ each: true })
  @Type(() => OrderLine)
  items!: OrderLine[];

  @ApiProperty({ enum: [1, 2], description: '1 快递，2 自提' })
  @IsIn([1, 2])
  deliveryType!: number;

  @ApiPropertyOptional()
  @ValidateIf((_, v) => v !== undefined)
  @IsString()
  @Matches(/\S/)
  addressId?: string;

  @ApiPropertyOptional({ example: 'demo-store-0' })
  @ValidateIf((_, v) => v !== undefined)
  @IsString()
  @Matches(/\S/)
  storeId?: string;

  @ApiPropertyOptional()
  @ValidateIf((_, v) => v !== undefined)
  @IsString()
  @Matches(/\S/)
  pickupName?: string;

  @ApiPropertyOptional()
  @ValidateIf((_, v) => v !== undefined)
  @Matches(/^1\d{10}$/)
  pickupPhone?: string;

  @ApiPropertyOptional()
  @IsString()
  orderRemark = '';

  @ApiPropertyOptional({ type: Invoice })
  @ValidateIf((_, v) => v !== undefined)
  @IsObject()
  @ValidateNested()
  @Type(() => Invoice)
  invoiceData?: Invoice;
}

export function validateOrder(body: SubmitOrder) {
  const { items, addressId, storeId, pickupName, pickupPhone, deliveryType, invoiceData } = body;
  if (new Set(items.map((line) => line.skuId)).size !== items.length)
    throw new BadRequestException('同一 SKU 只能提交一行');
  if (deliveryType === 1 && (!addressId || storeId || pickupName || pickupPhone))
    throw new BadRequestException('快递仅需填写收货地址');
  if (deliveryType === 2 && (addressId || !storeId || !pickupName || !pickupPhone))
    throw new BadRequestException('自提需填写门店、提货人和手机，且不能传快递地址');
  if (invoiceData?.titleType === 1 && !invoiceData.buyerPhone?.trim())
    throw new BadRequestException('个人发票需要电话');
  if (invoiceData?.titleType === 2 && !invoiceData.buyerTaxNo?.trim())
    throw new BadRequestException('公司发票需要税号');
}
