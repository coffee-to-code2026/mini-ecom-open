import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiQuery, ApiTags } from '@nestjs/swagger';
import { randomUUID } from 'node:crypto';
import { AdminGuard, SessionGuard } from './auth';
import { AdminService } from './admin.service';
import {
  AdminQuery,
  CategoryBody,
  HomeInput,
  ProductInput,
  ProductUpdate,
  StockChange,
} from './admin.dto';
import { CatalogService } from './catalog.service';
import { Images } from './files';
import { PrismaService } from './prisma.service';

function categoryLevel(level: string) {
  if (level !== '1' && level !== '2') throw new BadRequestException('分类层级应为 1 或 2');
  return level;
}

@ApiTags('店长')
@ApiBearerAuth()
@UseGuards(SessionGuard, AdminGuard)
@Controller('admin')
export class AdminController {
  constructor(
    private db: PrismaService,
    private admin: AdminService,
    private catalog: CatalogService,
    private images: Images
  ) {}

  @Get('categories/:level')
  @ApiQuery({ name: 'parentId', required: false })
  categories(@Param('level') level: string, @Query('parentId') parentId?: string) {
    const orderBy = [{ updatedAt: 'desc' as const }, { id: 'asc' as const }];
    if (categoryLevel(level) === '1') return this.db.category1.findMany({ orderBy });
    if (parentId !== undefined && typeof parentId !== 'string')
      throw new BadRequestException('无效的一级分类');
    return this.db.category2.findMany({ where: { parentId: parentId || undefined }, orderBy });
  }

  private async saveCategory(level: string, body: CategoryBody, id?: string) {
    const { name, thumbnail, parentId } = body;
    await this.images.check(thumbnail);
    const now = new Date();
    const data = { name, thumbnail, updatedAt: now };
    const create = { ...data, id: randomUUID(), code: randomUUID(), createdAt: now };
    if (categoryLevel(level) === '1') {
      if (parentId) throw new BadRequestException('一级分类没有上级');
      return id
        ? this.db.category1.update({ where: { id }, data })
        : this.db.category1.create({ data: create });
    }
    if (!parentId) throw new BadRequestException('请选择所属一级分类');
    return id
      ? this.db.category2.update({ where: { id }, data: { ...data, parentId } })
      : this.db.category2.create({ data: { ...create, parentId } });
  }

  @Post('categories/:level')
  addCategory(@Param('level') level: string, @Body() body: CategoryBody) {
    return this.saveCategory(level, body);
  }

  @Put('categories/:level/:id')
  updateCategory(
    @Param('level') level: string,
    @Param('id') id: string,
    @Body() body: CategoryBody
  ) {
    return this.saveCategory(level, body, id);
  }

  @Delete('categories/:level/:id')
  async deleteCategory(@Param('level') level: string, @Param('id') id: string) {
    if (categoryLevel(level) === '1') await this.db.category1.delete({ where: { id } });
    else await this.db.category2.delete({ where: { id } });
    return { count: 1 };
  }

  @Get('goods')
  goods(@Query() query: AdminQuery) {
    return this.admin.list(query);
  }

  @Get('goods/brief')
  brief(@Query('ids') ids: string) {
    if (typeof ids !== 'string') throw new BadRequestException('请提供商品 ID');
    return this.db.goodsSpu.findMany({
      where: { id: { in: ids.split(',').filter(Boolean) } },
      select: { id: true, title: true, primaryImage: true },
    });
  }

  @Get('goods/:id')
  product(@Param('id') id: string) {
    return this.admin.product(id);
  }

  @Post('goods')
  addGoods(@Body() body: ProductInput) {
    return this.admin.save(body);
  }

  @Put('goods/:id')
  updateGoods(@Param('id') id: string, @Body() body: ProductUpdate) {
    return this.admin.save(body, { id, updatedAt: body.updatedAt });
  }

  @Delete('goods/:id')
  deleteGoods(@Param('id') id: string) {
    return this.admin.deleteProduct(id);
  }

  @Get('stock')
  stock(@Query() query: AdminQuery) {
    return this.admin.list(query);
  }

  @Post('stock/:skuId')
  addStock(@Param('skuId') skuId: string, @Body() body: StockChange) {
    return this.admin.addStock(skuId, body.amount);
  }

  @Get('home')
  home() {
    return this.catalog.getHome();
  }

  @Put('home')
  saveHome(@Body() body: HomeInput) {
    return this.admin.saveHome(body);
  }
}
