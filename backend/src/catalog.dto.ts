import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, Max, Min } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

const INT4_MAX = 2_147_483_647;

export class GoodsQueryDto {
  @ApiPropertyOptional({
    description: '逗号分隔的商品 ID，按给定顺序分页',
  })
  @IsOptional()
  @IsString()
  ids?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  categoryId?: string;

  @ApiPropertyOptional({ description: '商品标题关键词' })
  @IsOptional()
  @IsString()
  keyword?: string;

  @ApiPropertyOptional({ minimum: 0, maximum: INT4_MAX })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(INT4_MAX)
  minPriceCents?: number;

  @ApiPropertyOptional({ minimum: 0, maximum: INT4_MAX })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(INT4_MAX)
  maxPriceCents?: number;

  @ApiPropertyOptional({
    enum: ['updated', 'priceAsc', 'priceDesc'],
    default: 'updated',
  })
  @IsOptional()
  @IsIn(['updated', 'priceAsc', 'priceDesc'])
  sort: 'updated' | 'priceAsc' | 'priceDesc' = 'updated';

  @ApiPropertyOptional({ minimum: 1, default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page: number = 1;

  @ApiPropertyOptional({ minimum: 1, maximum: 100, default: 30 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize: number = 30;
}

export class CommentsQueryDto {
  @ApiPropertyOptional({
    enum: ['all', 'good', 'middle', 'bad', 'image'],
    default: 'all',
  })
  @IsOptional()
  @IsIn(['all', 'good', 'middle', 'bad', 'image'])
  queryType: 'all' | 'good' | 'middle' | 'bad' | 'image' = 'all';

  @ApiPropertyOptional({ minimum: 1, default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page: number = 1;

  @ApiPropertyOptional({ minimum: 1, maximum: 100, default: 10 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize: number = 10;
}

export class GoodsSkuDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  skuId!: string;

  @ApiProperty()
  spuId!: string;

  @ApiProperty()
  image!: string;

  @ApiProperty({ type: Object, isArray: true })
  specValues!: unknown[];

  @ApiProperty()
  priceCents!: number;

  @ApiProperty()
  stock!: number;

  @ApiProperty()
  soldQuantity!: number;

  @ApiProperty()
  isDefault!: boolean;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: Date;

  @ApiProperty({ type: String, format: 'date-time' })
  updatedAt!: Date;
}

export class GoodsSpecDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  specId!: string;

  @ApiProperty()
  title!: string;

  @ApiProperty({ type: Object, isArray: true })
  values!: unknown[];

  @ApiProperty()
  sortOrder!: number;

  @ApiProperty()
  spuId!: string;
}

export class GoodsListItemDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  spuCode!: string;

  @ApiProperty()
  title!: string;

  @ApiProperty()
  primaryImage!: string;

  @ApiProperty({ type: String, isArray: true })
  images!: string[];

  @ApiProperty({ type: String, isArray: true })
  desc!: string[];

  @ApiProperty()
  minSalePriceCents!: number;

  @ApiProperty()
  maxLinePriceCents!: number;

  @ApiProperty()
  soldNum!: number;

  @ApiProperty()
  spuStockQuantity!: number;

  @ApiProperty()
  isPutOnSale!: boolean;

  @ApiProperty({ type: String, isArray: true })
  tags!: string[];

  @ApiProperty()
  categoryId!: string;

  @ApiProperty({
    type: GoodsSkuDto,
    nullable: true,
    description: '默认 SKU 的 specValues 含 specId、specValueId、specTitle 和 specValue',
  })
  defaultSku!: GoodsSkuDto | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: Date;

  @ApiProperty({ type: String, format: 'date-time' })
  updatedAt!: Date;
}

export class GoodsDetailDto extends GoodsListItemDto {
  @ApiProperty({ type: GoodsSpecDto, isArray: true })
  specs!: GoodsSpecDto[];

  @ApiProperty({ type: GoodsSkuDto, isArray: true })
  skus!: GoodsSkuDto[];
}

export class GoodsPageDto {
  @ApiProperty({ type: GoodsListItemDto, isArray: true })
  items!: GoodsListItemDto[];

  @ApiProperty()
  total!: number;

  @ApiProperty()
  page!: number;

  @ApiProperty()
  pageSize!: number;
}

export class CommentDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  spuId!: string;

  @ApiProperty({ type: String, nullable: true })
  skuId!: string | null;

  @ApiProperty()
  specs!: string;

  @ApiProperty()
  commentContent!: string;

  @ApiProperty()
  commentScore!: number;

  @ApiProperty({ type: Number, nullable: true })
  serviceScore!: number | null;

  @ApiProperty({ type: Number, nullable: true })
  logisticsScore!: number | null;

  @ApiProperty()
  userName!: string;

  @ApiProperty()
  userHeadUrl!: string;

  @ApiProperty({ type: Object, isArray: true })
  commentResources!: unknown[];

  @ApiProperty()
  isAnonymity!: boolean;

  @ApiProperty()
  isAutoComment!: boolean;

  @ApiProperty()
  sellerReply!: string;

  @ApiProperty({ type: Object })
  goods!: Record<string, unknown>;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: Date;

  @ApiProperty({ type: String, format: 'date-time' })
  updatedAt!: Date;
}

export class CommentPageDto {
  @ApiProperty({ type: CommentDto, isArray: true })
  items!: CommentDto[];

  @ApiProperty()
  total!: number;

  @ApiProperty()
  page!: number;

  @ApiProperty()
  pageSize!: number;
}

export class CommentSummaryDto {
  @ApiProperty()
  commentCount!: number;

  @ApiProperty()
  goodCount!: number;

  @ApiProperty()
  middleCount!: number;

  @ApiProperty()
  badCount!: number;

  @ApiProperty()
  hasImageCount!: number;

  @ApiProperty()
  uidCount!: number;

  @ApiProperty()
  goodRate!: number;
}

export class HomeResponseDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  searchPlaceholder!: string;

  @ApiProperty({ type: Object, isArray: true })
  swiper!: unknown[];

  @ApiProperty({ type: Object, isArray: true })
  tabList!: unknown[];

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: Date;

  @ApiProperty({ type: String, format: 'date-time' })
  updatedAt!: Date;
}

export class CategoryChildDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty()
  thumbnail!: string;
}

export class CategoryDto extends CategoryChildDto {
  @ApiProperty({ type: CategoryChildDto, isArray: true })
  children!: CategoryChildDto[];
}

export class StoreDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty()
  address!: string;

  @ApiProperty()
  phone!: string;

  @ApiProperty()
  businessHours!: string;

  @ApiProperty()
  status!: number;

  @ApiProperty({ type: Object, nullable: true })
  geoLoc!: Record<string, unknown> | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: Date;

  @ApiProperty({ type: String, format: 'date-time' })
  updatedAt!: Date;
}
