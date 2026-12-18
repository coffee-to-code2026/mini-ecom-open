import { ApiProperty, ApiPropertyOptional, PickType } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsObject,
  IsString,
  IsUUID,
  Matches,
  Max,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { AdminQuery, maxInt } from './admin.dto';

export class EmptyAction {}

export class TransferProof {
  @ApiProperty()
  @IsUUID('4')
  imageId!: string;
}

export class TransferReview {
  @ApiProperty()
  @IsBoolean()
  received!: boolean;
}

export class PaymentInput {
  @ApiProperty({ example: true })
  @IsBoolean()
  confirm!: boolean;
}

export class Cancellation {
  @ApiPropertyOptional()
  @IsString()
  reason = '';
}

export class Remark {
  @ApiPropertyOptional()
  @IsString()
  remark = '';
}

export class Logistics extends Remark {
  @ApiProperty()
  @IsString()
  @Matches(/\S/)
  logisticsNo!: string;

  @ApiProperty()
  @IsString()
  @Matches(/\S/)
  companyCode!: string;

  @ApiProperty()
  @IsString()
  @Matches(/\S/)
  companyName!: string;
}

class SkuReference {
  @ApiProperty({ example: 'MOCK-SKU-CB-2' })
  @IsString()
  @Matches(/\S/)
  skuId!: string;
}

class Rating extends SkuReference {
  @ApiProperty({ example: 5 })
  @IsInt()
  @Min(1)
  @Max(5)
  commentScore!: number;

  @ApiPropertyOptional()
  @ValidateIf((_, v) => v !== undefined)
  @IsInt()
  @Min(1)
  @Max(5)
  serviceScore?: number;

  @ApiPropertyOptional()
  @ValidateIf((_, v) => v !== undefined)
  @IsInt()
  @Min(1)
  @Max(5)
  logisticsScore?: number;

  @ApiPropertyOptional()
  @IsString()
  commentContent = '';

  @ApiPropertyOptional()
  @IsBoolean()
  isAnonymity = false;

  @ApiPropertyOptional({ type: [String] })
  @IsArray()
  @IsString({ each: true })
  images: string[] = [];
}

export class CommentBatch {
  @ApiProperty({ type: [Rating] })
  @IsArray()
  @ArrayMinSize(1)
  @IsObject({ each: true })
  @ValidateNested({ each: true })
  @Type(() => Rating)
  items!: Rating[];
}

export class ReportPage extends PickType(AdminQuery, ['page', 'pageSize']) {}

export class SaleQuery extends PickType(AdminQuery, ['page', 'pageSize', 'keyword']) {
  @ApiPropertyOptional()
  @ValidateIf((_, v) => v !== undefined)
  @IsString()
  @Matches(/\S/)
  orderId?: string;

  @ApiPropertyOptional()
  @IsIn(['ALL', '10', '20', '30', '40', '50', '60', '70'])
  status = 'ALL';
}

class ClaimLine extends SkuReference {
  @ApiProperty({ example: 1 })
  @IsInt()
  @Min(1)
  @Max(maxInt)
  quantity!: number;
}

export class Claim {
  @ApiProperty()
  @IsString()
  @Matches(/\S/)
  orderId!: string;

  @ApiProperty({ enum: [10, 20], description: '10 退货退款，20 仅退款' })
  @IsIn([10, 20])
  type!: number;

  @ApiProperty({ type: [ClaimLine] })
  @IsArray()
  @ArrayMinSize(1)
  @IsObject({ each: true })
  @ValidateNested({ each: true })
  @Type(() => ClaimLine)
  items!: ClaimLine[];

  @ApiProperty()
  @IsString()
  @Matches(/\S/)
  reason!: string;

  @ApiPropertyOptional()
  @IsString()
  desc = '';

  @ApiPropertyOptional({ type: [String], description: '本人售后凭证的 key' })
  @IsArray()
  @ArrayUnique()
  @IsUUID('4', { each: true })
  images: string[] = [];

  @ApiPropertyOptional()
  @ValidateIf((_, v) => v !== undefined)
  @IsInt()
  @Min(1)
  @Max(maxInt)
  applyAmountCents?: number;
}

export class ReviewClaim extends Remark {
  @ApiProperty()
  @IsBoolean()
  approve!: boolean;

  @ApiPropertyOptional()
  @ValidateIf((_, v) => v !== undefined)
  @IsInt()
  @Min(1)
  @Max(maxInt)
  approvedAmountCents?: number;
}

class ReturnLine extends SkuReference {
  @ApiProperty()
  @IsInt()
  @Min(0)
  @Max(maxInt)
  resalableQuantity!: number;
}

export class ReceiveReturn extends Remark {
  @ApiProperty()
  @IsBoolean()
  abnormal!: boolean;

  @ApiPropertyOptional({ type: [ReturnLine] })
  @IsArray()
  @IsObject({ each: true })
  @ValidateNested({ each: true })
  @Type(() => ReturnLine)
  items: ReturnLine[] = [];
}

export class RefundInput extends Remark {
  @ApiPropertyOptional()
  @ValidateIf((_, v) => v !== undefined)
  @IsInt()
  @Min(1)
  @Max(maxInt)
  amountCents?: number;

  @ApiPropertyOptional({ enum: ['SUCCESS', 'FAILED'], default: 'SUCCESS' })
  @IsIn(['SUCCESS', 'FAILED'])
  result = 'SUCCESS';
}
