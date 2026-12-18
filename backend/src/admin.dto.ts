import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsIn,
  IsInt,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  Matches,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';

export const maxInt = 2_147_483_647;

export class CategoryBody {
  @ApiProperty()
  @IsString()
  @Matches(/\S/)
  name!: string;
  @ApiProperty()
  @IsString()
  @Matches(/\S/)
  thumbnail!: string;
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @Matches(/\S/)
  parentId?: string;
}

export class AdminQuery {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  keyword?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  category1Id?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  category2Id?: string;
  @ApiPropertyOptional({ default: 1 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(maxInt)
  page: number = 1;
  @ApiPropertyOptional({ default: 20 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize: number = 20;
}

export class StockChange {
  @ApiProperty()
  @IsInt()
  @Min(1)
  @Max(maxInt)
  amount!: number;
}

class SpecValue {
  @ApiProperty()
  @IsString()
  @Matches(/\S/)
  valueId!: string;
  @ApiProperty()
  @IsString()
  @Matches(/\S/)
  value!: string;
}

class Spec {
  @ApiProperty()
  @IsString()
  @Matches(/\S/)
  specId!: string;
  @ApiProperty()
  @IsString()
  @Matches(/\S/)
  title!: string;
  @ApiProperty({ type: [SpecValue] })
  @IsArray()
  @ArrayMinSize(1)
  @IsObject({ each: true })
  @ValidateNested({ each: true })
  @Type(() => SpecValue)
  values!: SpecValue[];
}

class Choice {
  @ApiProperty()
  @IsString()
  @Matches(/\S/)
  specId!: string;
  @ApiProperty()
  @IsString()
  @Matches(/\S/)
  specValueId!: string;
}

class Sku {
  @ApiProperty()
  @IsString()
  @Matches(/\S/)
  skuId!: string;
  @ApiProperty()
  @IsInt()
  @Min(0)
  @Max(maxInt)
  priceCents!: number;
  @ApiProperty()
  @IsInt()
  @Min(0)
  @Max(maxInt)
  stock!: number;
  @ApiPropertyOptional()
  @IsString()
  image: string = '';
  @ApiPropertyOptional()
  @IsBoolean()
  isDefault: boolean = false;
  @ApiProperty({ type: [Choice] })
  @IsArray()
  @IsObject({ each: true })
  @ValidateNested({ each: true })
  @Type(() => Choice)
  specValues!: Choice[];
}

export class ProductInput {
  @ApiProperty()
  @IsString()
  @Matches(/\S/)
  title!: string;
  @ApiProperty()
  @IsString()
  @Matches(/\S/)
  categoryId!: string;
  @ApiProperty()
  @IsString()
  @Matches(/\S/)
  primaryImage!: string;
  @ApiPropertyOptional({ type: [String] })
  @IsArray()
  @IsString({ each: true })
  images: string[] = [];
  @ApiPropertyOptional({ type: [String] })
  @IsArray()
  @IsString({ each: true })
  desc: string[] = [];
  @ApiPropertyOptional({ type: [String] })
  @IsArray()
  @IsString({ each: true })
  tags: string[] = [];
  @ApiPropertyOptional()
  @IsInt()
  @Min(0)
  @Max(maxInt)
  maxLinePriceCents: number = 0;
  @ApiProperty()
  @IsBoolean()
  isPutOnSale!: boolean;
  @ApiProperty({ type: [Spec] })
  @IsArray()
  @IsObject({ each: true })
  @ValidateNested({ each: true })
  @Type(() => Spec)
  specs!: Spec[];
  @ApiProperty({ type: [Sku] })
  @IsArray()
  @ArrayMinSize(1)
  @IsObject({ each: true })
  @ValidateNested({ each: true })
  @Type(() => Sku)
  skus!: Sku[];
}

export class ProductUpdate extends ProductInput {
  @ApiProperty({ format: 'date-time' })
  @IsDateString({ strict: true })
  updatedAt!: string;
}

class Place {
  @ApiProperty()
  @IsString()
  @Matches(/\S/)
  name!: string;
  @ApiProperty()
  @IsString()
  address!: string;
  @ApiProperty()
  @IsNumber()
  @Min(-90)
  @Max(90)
  latitude!: number;
  @ApiProperty()
  @IsNumber()
  @Min(-180)
  @Max(180)
  longitude!: number;
}

class Slide {
  @ApiProperty()
  @IsString()
  @Matches(/\S/)
  image!: string;
  @ApiProperty({ enum: ['spu', 'poi'] })
  @IsIn(['spu', 'poi'])
  linkType!: string;
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  spuId?: string;
  @ApiPropertyOptional({ type: Place, nullable: true })
  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => Place)
  poi?: Place;
}

class Tab {
  @ApiProperty()
  @IsString()
  @Matches(/\S/)
  text!: string;
  @ApiProperty({ type: [String] })
  @IsArray()
  @IsString({ each: true })
  @Matches(/\S/, { each: true })
  spuIds!: string[];
}

export class HomeInput {
  @ApiProperty()
  @IsString()
  searchPlaceholder!: string;
  @ApiProperty({ type: [Slide] })
  @IsArray()
  @IsObject({ each: true })
  @ValidateNested({ each: true })
  @Type(() => Slide)
  swiper!: Slide[];
  @ApiProperty({ type: [Tab] })
  @IsArray()
  @IsObject({ each: true })
  @ValidateNested({ each: true })
  @Type(() => Tab)
  tabList!: Tab[];
}
