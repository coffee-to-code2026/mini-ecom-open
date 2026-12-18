import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Category1, Category2, Comment, GoodsSku, GoodsSpec, Prisma, Store } from '@prisma/client';
import {
  CategoryDto,
  CommentDto,
  CommentPageDto,
  CommentSummaryDto,
  CommentsQueryDto,
  GoodsDetailDto,
  GoodsListItemDto,
  GoodsPageDto,
  GoodsQueryDto,
  GoodsSkuDto,
  HomeResponseDto,
  StoreDto,
} from './catalog.dto';
import { PrismaService } from './prisma.service';

const goodsRelations = {
  specs: { orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }] },
  skus: { orderBy: [{ priceCents: 'asc' }, { id: 'asc' }] },
} satisfies Prisma.GoodsSpuInclude;
type CatalogGoods = Prisma.GoodsSpuGetPayload<{ include: typeof goodsRelations }>;
type CommentSummaryRow = {
  commentCount: bigint;
  goodCount: bigint;
  middleCount: bigint;
  badCount: bigint;
  hasImageCount: bigint;
  uidCount: bigint;
};

@Injectable()
export class CatalogService {
  constructor(private readonly prisma: PrismaService) {}

  async getHome(): Promise<HomeResponseDto> {
    const home = await this.prisma.homeConfig.findFirst({
      orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
    });
    if (!home) {
      throw new NotFoundException('首页配置不存在');
    }
    return {
      ...home,
      swiper: this.asJsonArray(home.swiper),
      tabList: this.asJsonArray(home.tabList),
    };
  }

  async getCategories(): Promise<CategoryDto[]> {
    const categories = await this.prisma.category1.findMany({
      include: { children: { orderBy: { id: 'asc' } } },
      orderBy: { id: 'asc' },
    });
    return categories.map((category) => this.toCategoryDto(category));
  }

  async listRecommendedGoods(query: GoodsQueryDto): Promise<GoodsPageDto> {
    const ids = (query.ids ?? '')
      .split(',')
      .map((id) => id.trim())
      .filter(Boolean);
    const total = ids.length;
    const offset = this.offsetForPage(query.page, query.pageSize);
    if (offset >= total) {
      return { items: [], total, page: query.page, pageSize: query.pageSize };
    }
    const pageIds = ids.slice(offset, offset + query.pageSize);
    const goods = await this.prisma.goodsSpu.findMany({
      where: {
        id: { in: pageIds },
        isPutOnSale: true,
        spuStockQuantity: { gt: 0 },
      },
      include: goodsRelations,
    });
    const byId = new Map(goods.map((item) => [item.id, item]));
    const items = pageIds
      .map((id) => byId.get(id))
      .filter((item): item is CatalogGoods => Boolean(item))
      .map((item) => this.toGoodsListItem(item));
    return { items, total, page: query.page, pageSize: query.pageSize };
  }

  async listGoods(query: GoodsQueryDto): Promise<GoodsPageDto> {
    const offset = this.offsetForPage(query.page, query.pageSize);
    const where: Prisma.GoodsSpuWhereInput = {
      isPutOnSale: true,
      spuStockQuantity: { gt: 0 },
    };
    if (query.categoryId) {
      where.categoryId = query.categoryId;
    }
    if (query.keyword) {
      where.title = {
        contains: this.escapeLikePattern(query.keyword),
        mode: 'insensitive',
      };
    }
    if (query.minPriceCents !== undefined || query.maxPriceCents !== undefined) {
      where.minSalePriceCents = {
        ...(query.minPriceCents !== undefined ? { gte: query.minPriceCents } : {}),
        ...(query.maxPriceCents !== undefined ? { lte: query.maxPriceCents } : {}),
      };
    }
    const total = await this.prisma.goodsSpu.count({ where });
    if (offset >= total) {
      return { items: [], total, page: query.page, pageSize: query.pageSize };
    }
    const rows = await this.prisma.goodsSpu.findMany({
      where,
      include: goodsRelations,
      orderBy: this.goodsOrderBy(query.sort),
      skip: offset,
      take: query.pageSize,
    });
    return {
      items: rows.map((item) => this.toGoodsListItem(item)),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  async getGoodsDetail(id: string): Promise<GoodsDetailDto> {
    const goods = await this.prisma.goodsSpu.findUnique({
      where: { id },
      include: goodsRelations,
    });
    if (!goods) {
      throw new NotFoundException('商品不存在');
    }
    return {
      ...this.toGoodsListItem(goods),
      specs: goods.specs.map((spec) => ({ ...spec, values: this.asJsonArray(spec.values) })),
      skus: goods.skus.map((sku) => this.toSkuDto(sku)),
    };
  }

  async listComments(spuId: string, query: CommentsQueryDto): Promise<CommentPageDto> {
    const offset = this.offsetForPage(query.page, query.pageSize);
    await this.assertGoodsExists(spuId);
    const where = this.commentWhere(spuId, query.queryType);
    const total = await this.prisma.comment.count({ where });
    if (offset >= total) {
      return { items: [], total, page: query.page, pageSize: query.pageSize };
    }
    const comments = await this.prisma.comment.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      skip: offset,
      take: query.pageSize,
    });
    return {
      items: comments.map((comment) => this.toCommentDto(comment)),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  async getCommentSummary(spuId: string): Promise<CommentSummaryDto> {
    await this.assertGoodsExists(spuId);
    const [row] = await this.prisma.$queryRaw<CommentSummaryRow[]>`
      SELECT
        COUNT(*) AS "commentCount",
        COUNT(*) FILTER (WHERE "commentScore" BETWEEN 4 AND 5) AS "goodCount",
        COUNT(*) FILTER (WHERE "commentScore" = 3) AS "middleCount",
        COUNT(*) FILTER (WHERE "commentScore" BETWEEN 1 AND 2) AS "badCount",
        COUNT(*) FILTER (
          WHERE "commentResources" @> '[{"type":"image"}]'::jsonb
        ) AS "hasImageCount",
        COUNT(DISTINCT "uid") FILTER (
          WHERE "uid" IS NOT NULL AND "uid" <> ''
        ) AS "uidCount"
      FROM "comments"
      WHERE "spuId" = ${spuId}
    `;
    const commentCount = Number(row.commentCount);
    const goodCount = Number(row.goodCount);
    const middleCount = Number(row.middleCount);
    const badCount = Number(row.badCount);
    const hasImageCount = Number(row.hasImageCount);
    const uidCount = Number(row.uidCount);
    const goodRate = commentCount === 0 ? 0 : Math.round((goodCount * 1000) / commentCount) / 10;
    return {
      commentCount,
      goodCount,
      middleCount,
      badCount,
      hasImageCount,
      uidCount,
      goodRate,
    };
  }

  async listStores(): Promise<StoreDto[]> {
    const stores = await this.prisma.store.findMany({
      where: { status: 1 },
      orderBy: { id: 'asc' },
    });
    return stores.map((store) => this.toStoreDto(store));
  }

  private async assertGoodsExists(id: string): Promise<void> {
    const goods = await this.prisma.goodsSpu.findUnique({
      where: { id },
      select: { id: true },
    });
    if (!goods) {
      throw new NotFoundException('商品不存在');
    }
  }

  private offsetForPage(page: number, pageSize: number): number {
    const offset = (page - 1) * pageSize;
    if (!Number.isSafeInteger(page) || !Number.isSafeInteger(offset)) {
      throw new BadRequestException('分页参数超出安全整数范围');
    }
    return offset;
  }

  private goodsOrderBy(sort: GoodsQueryDto['sort']): Prisma.GoodsSpuOrderByWithRelationInput[] {
    if (sort === 'priceAsc') {
      return [{ minSalePriceCents: 'asc' }, { id: 'asc' }];
    }
    if (sort === 'priceDesc') {
      return [{ minSalePriceCents: 'desc' }, { id: 'asc' }];
    }
    return [{ updatedAt: 'desc' }, { id: 'asc' }];
  }

  escapeLikePattern(value: string): string {
    return value.replace(/[\\%_]/g, '\\$&');
  }

  private commentWhere(
    spuId: string,
    queryType: CommentsQueryDto['queryType']
  ): Prisma.CommentWhereInput {
    if (queryType === 'image') {
      return {
        spuId,
        commentResources: { array_contains: [{ type: 'image' }] },
      };
    }
    if (queryType === 'good') {
      return { spuId, commentScore: { gte: 4, lte: 5 } };
    }
    if (queryType === 'middle') {
      return { spuId, commentScore: 3 };
    }
    if (queryType === 'bad') {
      return { spuId, commentScore: { gte: 1, lte: 2 } };
    }
    return { spuId };
  }

  private toCategoryDto(category: Category1 & { children: Category2[] }): CategoryDto {
    return {
      id: category.id,
      name: category.name,
      thumbnail: category.thumbnail,
      children: category.children.map((child) => ({
        id: child.id,
        name: child.name,
        thumbnail: child.thumbnail,
      })),
    };
  }

  private toSkuDto(sku: GoodsSku): GoodsSkuDto {
    return {
      ...sku,
      specValues: this.asJsonArray(sku.specValues),
    };
  }

  skuSpecValues(sku: GoodsSku, specs: GoodsSpec[]) {
    return this.asJsonArray(sku.specValues).map((entry) => {
      const { specId, specValueId, valueId } = this.asJsonObject(entry);
      const spec = specs.find((item) => item.specId === specId || item.id === specId);
      const id = specValueId || valueId;
      const value = this.asJsonArray(spec?.values ?? [])
        .map((item) => this.asJsonObject(item))
        .find((item) => (item.valueId || item.specValueId) === id);
      return {
        specId,
        specValueId: id,
        specTitle: spec?.title ?? '',
        specValue: value?.value ?? '',
      };
    });
  }

  private toGoodsListItem({ skus, specs, ...goods }: CatalogGoods): GoodsListItemDto {
    const defaultSku = skus.find((sku) => sku.isDefault) ?? skus.find((sku) => sku.stock > 0);
    return {
      ...goods,
      defaultSku: defaultSku
        ? { ...defaultSku, specValues: this.skuSpecValues(defaultSku, specs) }
        : null,
    };
  }

  private toCommentDto(comment: Comment): CommentDto {
    const { uid: _uid, orderId: _orderId, ...dto } = comment;
    return {
      ...dto,
      commentResources: this.asJsonArray(comment.commentResources),
      goods: this.asJsonObject(comment.goods),
    };
  }

  toStoreDto(store: Store): StoreDto {
    const geoLoc = this.asJsonObjectOrNull(store.geoLoc);
    const geoAddress = geoLoc?.address;
    return {
      ...store,
      address:
        typeof geoAddress === 'string' && geoAddress.trim() !== '' ? geoAddress : store.address,
      geoLoc,
    };
  }

  private asJsonArray(value: Prisma.JsonValue): Prisma.JsonArray {
    return Array.isArray(value) ? value : [];
  }

  private asJsonObject(value: Prisma.JsonValue): Record<string, unknown> {
    return this.asJsonObjectOrNull(value) ?? {};
  }

  private asJsonObjectOrNull(value: Prisma.JsonValue): Record<string, unknown> | null {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      return null;
    }
    return value as Record<string, unknown>;
  }
}
