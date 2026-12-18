import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  Get,
  NotFoundException,
  Param,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { IsBoolean, IsInt, IsString, Matches, Max, Min, ValidateIf } from 'class-validator';
import { Prisma } from '@prisma/client';
import { CurrentUser, Profile, SessionGuard, userFields } from './auth';
import { CatalogService } from './catalog.service';
import { Images } from './files';
import { PrismaService } from './prisma.service';

class ProfileUpdate {
  @ApiPropertyOptional()
  @ValidateIf((_, v) => v !== undefined)
  @IsString()
  @Matches(/\S/)
  nickName?: string;
  @ApiPropertyOptional()
  @ValidateIf((_, v) => v !== undefined)
  @IsString()
  avatarUrl?: string;
  @ApiPropertyOptional()
  @ValidateIf((_, v) => v !== undefined)
  @IsInt()
  @Min(0)
  @Max(3)
  gender?: number;
}

class AddressInput {
  @ApiProperty()
  @IsString()
  @Matches(/\S/)
  name!: string;
  @ApiProperty()
  @IsString()
  @Matches(/\S/)
  phone!: string;
  @ApiProperty()
  @IsString()
  @Matches(/\S/)
  provinceName!: string;
  @ApiProperty()
  @IsString()
  @Matches(/\S/)
  cityName!: string;
  @ApiProperty()
  @IsString()
  @Matches(/\S/)
  districtName!: string;
  @ApiProperty()
  @IsString()
  @Matches(/\S/)
  detailAddress!: string;
  @ApiPropertyOptional()
  @IsString()
  provinceCode: string = '';
  @ApiPropertyOptional()
  @IsString()
  cityCode: string = '';
  @ApiPropertyOptional()
  @IsString()
  districtCode: string = '';
  @ApiPropertyOptional()
  @IsString()
  addressTag: string = '';
  @ApiPropertyOptional()
  @IsBoolean()
  isDefault: boolean = false;
}

class CartAdd {
  @ApiProperty({ example: 'MOCK-SKU-CB-2' })
  @IsString()
  @Matches(/\S/)
  skuId!: string;
  @ApiProperty({ example: 1 })
  @IsInt()
  @Min(1)
  @Max(2147483647)
  quantity!: number;
}

class CartChange {
  @ApiPropertyOptional()
  @ValidateIf((_, v) => v !== undefined)
  @IsInt()
  @Min(1)
  @Max(2147483647)
  quantity?: number;
  @ApiPropertyOptional()
  @ValidateIf((_, v) => v !== undefined)
  @IsBoolean()
  isSelected?: boolean;
}

class Selection {
  @ApiProperty()
  @IsBoolean()
  isSelected!: boolean;
}

const includeSku = {
  sku: { include: { spu: { include: { specs: true } } } },
} satisfies Prisma.CartInclude;
type CartRow = Prisma.CartGetPayload<{ include: typeof includeSku }>;

@ApiBearerAuth()
@ApiTags('买家')
@UseGuards(SessionGuard)
@Controller()
export class BuyerController {
  constructor(private db: PrismaService, private catalog: CatalogService, private images: Images) {}

  @Get('users/me')
  profile(@CurrentUser() user: Profile) {
    return user;
  }

  @Put('users/me')
  async updateProfile(@CurrentUser() user: Profile, @Body() data: ProfileUpdate) {
    if (data.avatarUrl) await this.images.check(data.avatarUrl, user.id);
    return this.db.userInfo.update({ where: { id: user.id }, data, select: userFields });
  }

  @Get('addresses')
  addresses(@CurrentUser() user: Profile) {
    return this.db.address.findMany({
      where: { userId: user.id, isValid: true },
      orderBy: [{ isDefault: 'desc' }, { updatedAt: 'desc' }, { id: 'asc' }],
    });
  }

  @Get('addresses/:id')
  address(@CurrentUser() user: Profile, @Param('id') id: string) {
    return this.db.address.findUniqueOrThrow({ where: { id, userId: user.id, isValid: true } });
  }

  private saveAddress(userId: string, body: AddressInput, id?: string) {
    const fullAddress = body.provinceName + body.cityName + body.districtName + body.detailAddress;
    const data = { ...body, fullAddress };
    return this.db.forUser(userId, async (tx) => {
      if (data.isDefault) await this.unsetDefault(tx, userId);
      if (id) return tx.address.update({ where: { id, userId, isValid: true }, data });
      return tx.address.create({ data: { ...data, userId } });
    });
  }

  private unsetDefault(tx: Prisma.TransactionClient, userId: string) {
    return tx.address.updateMany({
      where: { userId, isDefault: true },
      data: { isDefault: false },
    });
  }

  @Post('addresses')
  addAddress(@CurrentUser() user: Profile, @Body() body: AddressInput) {
    return this.saveAddress(user.id, body);
  }

  @Put('addresses/:id')
  updateAddress(@CurrentUser() user: Profile, @Param('id') id: string, @Body() body: AddressInput) {
    return this.saveAddress(user.id, body, id);
  }

  @Put('addresses/:id/default')
  setDefault(@CurrentUser() user: Profile, @Param('id') id: string) {
    return this.db.forUser(user.id, async (tx) => {
      await this.unsetDefault(tx, user.id);
      return tx.address.update({
        where: { id, userId: user.id, isValid: true },
        data: { isDefault: true },
      });
    });
  }

  @Delete('addresses/:id')
  deleteAddress(@CurrentUser() user: Profile, @Param('id') id: string) {
    return this.db.forUser(user.id, async (tx) => {
      await tx.address.update({
        where: { id, userId: user.id, isValid: true },
        data: { isValid: false, isDefault: false },
      });
      return { count: 1 };
    });
  }

  private cartItem({ sku, userId: _owner, ...row }: CartRow) {
    const { spu } = sku;
    return {
      ...row,
      spuId: spu.id,
      valid: spu.isPutOnSale && sku.stock > 0,
      title: spu.title,
      thumb: sku.image || spu.primaryImage,
      priceCents: sku.priceCents,
      stockQuantity: sku.stock,
      specInfo: this.catalog.skuSpecValues(sku, spu.specs),
    };
  }

  @Get('cart')
  async cart(@CurrentUser() user: Profile) {
    const rows = await this.db.cart.findMany({
      where: { userId: user.id },
      include: includeSku,
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
    });
    return rows.map((row) => this.cartItem(row));
  }

  private changeItem(userId: string, skuId: string, change: CartChange, add = false) {
    return this.db.forUser(userId, async (tx) => {
      const where = { userId_skuId: { userId, skuId } };
      const current = await tx.cart.findUnique({ where });
      if (!add && !current) throw new NotFoundException('购物车中没有该商品');
      const data = { ...change };
      if (data.quantity !== undefined) {
        const [sku] = await tx.$queryRaw<Array<{ stock: number; isPutOnSale: boolean }>>`
          SELECT k.stock, p."isPutOnSale" FROM goods_sku k JOIN goods_spu p ON p.id=k."spuId"
          WHERE k."skuId"=${skuId} FOR SHARE OF p,k`;
        if (!sku) throw new NotFoundException('规格不存在');
        if (!sku.isPutOnSale) throw new ConflictException('商品已下架');
        if (add && current) data.quantity += current.quantity;
        if (data.quantity > sku.stock) throw new ConflictException('库存不足');
      }
      if (current) return this.cartItem(await tx.cart.update({ where, data, include: includeSku }));
      if (data.quantity === undefined) throw new BadRequestException('请提供加购数量');
      return this.cartItem(
        await tx.cart.create({
          data: { userId, skuId, quantity: data.quantity },
          include: includeSku,
        })
      );
    });
  }

  @Post('cart')
  addCart(@CurrentUser() user: Profile, @Body() body: CartAdd) {
    return this.changeItem(user.id, body.skuId, { quantity: body.quantity }, true);
  }

  @Put('cart/items/:skuId')
  updateCart(
    @CurrentUser() user: Profile,
    @Param('skuId') skuId: string,
    @Body() body: CartChange
  ) {
    if (body.quantity === undefined && body.isSelected === undefined)
      throw new BadRequestException('请提供数量或勾选状态');
    return this.changeItem(user.id, skuId, body);
  }

  @Delete('cart/items/:skuId')
  removeCart(@CurrentUser() user: Profile, @Param('skuId') skuId: string) {
    return this.db.forUser(user.id, async (tx) => {
      await tx.cart.delete({ where: { userId_skuId: { userId: user.id, skuId } } });
      return { count: 1 };
    });
  }

  @Put('cart/selection')
  selectAll(@CurrentUser() user: Profile, @Body() data: Selection) {
    return this.db.forUser(user.id, (tx) => tx.cart.updateMany({ where: { userId: user.id }, data }));
  }

  @Delete('cart/invalid')
  clearInvalid(@CurrentUser() user: Profile) {
    return this.db.forUser(user.id, (tx) =>
      tx.cart.deleteMany({
        where: {
          userId: user.id,
          sku: { OR: [{ stock: { lte: 0 } }, { spu: { isPutOnSale: false } }] },
        },
      })
    );
  }
}
