import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { AdminQuery, HomeInput, ProductInput, maxInt } from './admin.dto';
import { CatalogService } from './catalog.service';
import { Images } from './files';
import { nextTimestamp, PrismaService } from './prisma.service';

const editorFields = {
  id: true,
  title: true,
  categoryId: true,
  primaryImage: true,
  images: true,
  desc: true,
  tags: true,
  maxLinePriceCents: true,
  isPutOnSale: true,
  updatedAt: true,
  specs: { orderBy: { sortOrder: 'asc' }, select: { specId: true, title: true, values: true } },
  skus: {
    orderBy: { skuId: 'asc' },
    select: {
      skuId: true,
      priceCents: true,
      stock: true,
      image: true,
      isDefault: true,
      specValues: true,
    },
  },
} satisfies Prisma.GoodsSpuSelect;

function validateVariants({ specs, skus }: ProductInput) {
  const allowed = new Map<string, Set<string>>();
  for (const spec of specs) {
    const values = new Set(spec.values.map((v) => v.valueId));
    if (allowed.has(spec.specId) || values.size !== spec.values.length)
      throw new BadRequestException('规格或规格值重复');
    allowed.set(spec.specId, values);
  }
  if (skus.filter((s) => s.isDefault).length > 1)
    throw new BadRequestException('只能设置一个默认 SKU');
  const combinations = new Set<string>();
  const ids = new Set<string>();
  for (const sku of skus) {
    if (ids.has(sku.skuId)) throw new ConflictException('SKU 编码重复');
    ids.add(sku.skuId);
    const choices = new Map(sku.specValues.map((c) => [c.specId, c.specValueId]));
    if (
      choices.size !== specs.length ||
      choices.size !== sku.specValues.length ||
      sku.specValues.some((c) => !allowed.get(c.specId)?.has(c.specValueId))
    ) {
      throw new BadRequestException('SKU 规格与商品定义不一致');
    }
    const key = JSON.stringify(specs.map((spec) => choices.get(spec.specId)));
    if (combinations.has(key)) throw new BadRequestException('SKU 规格组合重复');
    combinations.add(key);
  }
}

@Injectable()
export class AdminService {
  constructor(private db: PrismaService, private catalog: CatalogService, private images: Images) {}

  async list(query: AdminQuery) {
    const { category1Id, category2Id, keyword, page, pageSize } = query;
    const where: Prisma.GoodsSpuWhereInput = {};
    if (category2Id) where.categoryId = category2Id;
    else if (category1Id) where.category = { parentId: category1Id };
    if (keyword)
      where.title = { contains: this.catalog.escapeLikePattern(keyword), mode: 'insensitive' };
    const [total, rows] = await this.db.$transaction(
      [
        this.db.goodsSpu.count({ where }),
        this.db.goodsSpu.findMany({
          where,
          skip: (page - 1) * pageSize,
          take: pageSize,
          orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
          include: { specs: true, skus: { orderBy: { skuId: 'asc' } } },
        }),
      ],
      { isolationLevel: 'RepeatableRead' }
    );
    const items = rows.map(({ specs, skus, ...product }) => ({
      ...product,
      skus: skus.map((sku) => ({
        skuId: sku.skuId,
        priceCents: sku.priceCents,
        stock: sku.stock,
        specInfo: this.catalog.skuSpecValues(sku, specs),
      })),
    }));
    return { items, total, page, pageSize };
  }

  product(id: string) {
    return this.db.goodsSpu.findUniqueOrThrow({ where: { id }, select: editorFields });
  }

  private async lockProduct(tx: Prisma.TransactionClient, id: string) {
    const [row] = await tx.$queryRaw<Array<{ updatedAt: Date; spuStockQuantity: number }>>`
      SELECT "updatedAt", "spuStockQuantity" FROM goods_spu WHERE id=${id} FOR UPDATE`;
    if (!row) throw new NotFoundException('商品不存在');
    return row;
  }

  async save(input: ProductInput, update?: { id: string; updatedAt: string }) {
    validateVariants(input);
    const {
      specs,
      skus,
      title,
      categoryId,
      primaryImage,
      images,
      desc,
      tags,
      maxLinePriceCents,
      isPutOnSale,
    } = input;
    const paths = new Set([
      primaryImage,
      ...images,
      ...desc,
      ...skus.map((s) => s.image || primaryImage),
    ]);
    await Promise.all([...paths].map((path) => this.images.check(path)));
    const spuStockQuantity = skus.reduce((sum, s) => sum + s.stock, 0);
    if (spuStockQuantity > maxInt) throw new BadRequestException('总库存超出上限');
    const data = {
      title,
      categoryId,
      primaryImage,
      images,
      desc,
      tags,
      maxLinePriceCents,
      isPutOnSale,
      spuStockQuantity,
      minSalePriceCents: Math.min(...skus.map((s) => s.priceCents)),
    };
    const id = update?.id ?? randomUUID();
    return this.db.$transaction(async (tx) => {
      let now = new Date();
      if (update) {
        const locked = await this.lockProduct(tx, id);
        if (locked.updatedAt.getTime() !== Date.parse(update.updatedAt))
          throw new ConflictException('商品已被修改，请刷新');
        now = nextTimestamp(locked.updatedAt);
        await tx.goodsSpu.update({ where: { id }, data: { ...data, updatedAt: now } });
        const removed = { spuId: id, skuId: { notIn: skus.map((s) => s.skuId) } };
        if (await tx.goodsSku.count({ where: { ...removed, comments: { some: {} } } }))
          throw new ConflictException('该 SKU 已有评价');
        await tx.goodsSku.deleteMany({ where: removed });
        await tx.goodsSpec.deleteMany({
          where: { spuId: id, specId: { notIn: specs.map((s) => s.specId) } },
        });
      } else {
        await tx.goodsSpu.create({
          data: { ...data, id, spuCode: randomUUID(), soldNum: 0, createdAt: now, updatedAt: now },
        });
      }
      for (const [sortOrder, spec] of specs.entries()) {
        const values = spec.values.map((v) => ({ ...v }));
        const fields = { title: spec.title, values, sortOrder, updatedAt: now };
        const key = { spuId: id, specId: spec.specId };
        await tx.goodsSpec.upsert({
          where: { spuId_specId: key },
          create: { ...key, ...fields, id: randomUUID(), createdAt: now },
          update: fields,
        });
      }
      const existing = await tx.goodsSku.findMany({
        where: { spuId: id },
        select: { skuId: true },
      });
      const owned = new Set(existing.map((s) => s.skuId));
      for (const sku of skus) {
        const fields = {
          ...sku,
          image: sku.image || primaryImage,
          specValues: sku.specValues.map((c) => ({ ...c })),
          updatedAt: now,
        };
        if (owned.has(sku.skuId)) {
          await tx.goodsSku.update({ where: { skuId: sku.skuId, spuId: id }, data: fields });
        } else {
          await tx.goodsSku.create({
            data: { ...fields, id: randomUUID(), spuId: id, soldQuantity: 0, createdAt: now },
          });
        }
      }
      return tx.goodsSpu.findUniqueOrThrow({ where: { id }, select: editorFields });
    });
  }

  async addStock(skuId: string, amount: number) {
    return this.db.$transaction(async (tx) => {
      const { spuId } = await tx.goodsSku.findUniqueOrThrow({
        where: { skuId },
        select: { spuId: true },
      });
      const locked = await this.lockProduct(tx, spuId);
      if (locked.spuStockQuantity + amount > maxInt) throw new ConflictException('总库存超出上限');
      const updatedAt = nextTimestamp(locked.updatedAt);
      const sku = await tx.goodsSku.update({
        where: { skuId, spuId },
        data: { stock: { increment: amount }, updatedAt },
      });
      const product = await tx.goodsSpu.update({
        where: { id: spuId },
        data: { spuStockQuantity: { increment: amount }, updatedAt },
      });
      return { skuId, stock: sku.stock, spuStockQuantity: product.spuStockQuantity, updatedAt };
    });
  }

  // 首页引用存在 JSON 中。写首页和删除被引用商品必须使用同一把事务锁。
  private async lockHome(tx: Prisma.TransactionClient) {
    await tx.$executeRaw`LOCK TABLE home_config IN SHARE ROW EXCLUSIVE MODE`;
  }

  deleteProduct(id: string) {
    return this.db.$transaction(async (tx) => {
      await this.lockHome(tx);
      await this.lockProduct(tx, id);
      const referenced = await tx.homeConfig.count({
        where: {
          OR: [
            { swiper: { array_contains: [{ spuId: id }] } },
            { tabList: { array_contains: [{ spuIds: [id] }] } },
          ],
        },
      });
      if (referenced) throw new ConflictException('首页仍引用该商品');
      if (await tx.comment.count({ where: { spuId: id } }))
        throw new ConflictException('商品已有评价');
      await tx.goodsSku.deleteMany({ where: { spuId: id } });
      await tx.goodsSpec.deleteMany({ where: { spuId: id } });
      await tx.goodsSpu.delete({ where: { id } });
      return { count: 1 };
    });
  }

  async saveHome(input: HomeInput) {
    const ids = new Set(input.tabList.flatMap((t) => t.spuIds));
    const swiper = input.swiper.map(({ image, linkType, spuId, poi }) => {
      if (linkType === 'poi') {
        if (!poi) throw new BadRequestException('请提供地点信息');
        return { image, linkType, spuId: '', poi: { ...poi } };
      }
      if (!spuId) throw new BadRequestException('请选择轮播商品');
      ids.add(spuId);
      return { image, linkType, spuId, poi: null };
    });
    await Promise.all(swiper.map((s) => this.images.check(s.image)));
    const data = {
      swiper,
      tabList: input.tabList.map((tab) => ({ ...tab })),
      searchPlaceholder: input.searchPlaceholder,
    };
    return this.db.$transaction(async (tx) => {
      await this.lockHome(tx);
      const count = await tx.goodsSpu.count({ where: { id: { in: [...ids] } } });
      if (count !== ids.size) throw new ConflictException('首页引用的商品不存在');
      const home = await tx.homeConfig.findFirst({
        orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
      });
      if (home)
        return tx.homeConfig.update({
          where: { id: home.id },
          data: { ...data, updatedAt: nextTimestamp(home.updatedAt) },
        });
      const now = new Date();
      return tx.homeConfig.create({
        data: { ...data, id: randomUUID(), createdAt: now, updatedAt: now },
      });
    });
  }
}
