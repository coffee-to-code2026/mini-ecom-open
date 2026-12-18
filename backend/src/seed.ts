import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { Prisma, PrismaClient } from '@prisma/client';
import { demoDatabaseUrl } from './config';

const DATA_DIR = path.resolve(__dirname, '../../data/demo');
const IMAGE_DIR = path.resolve(__dirname, '../../miniprogram/assets/mock');
const CLOUD_PREFIX = 'cloud://<your-env-id>.<your-bucket>/mock/retail-demo/';
const LOCAL_PREFIX = '/assets/mock/';
const PNG_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*\.png$/;
const FILES = {
  category1: 'category1.mock.json',
  category2: 'category2.mock.json',
  goodsSpu: 'goods_spu.mock.json',
  goodsSpec: 'goods_spec.mock.json',
  goodsSku: 'goods_sku.mock.json',
  comments: 'comments.mock.json',
  homeConfig: 'home_config.mock.json',
  store: 'store.mock.json',
} as const;
type Raw = Record<string, any>;
type Sourced<T> = { file: string; line: number; data: T };
class SeedError extends Error {
  constructor(readonly file: string, readonly line: number, detail: string, cause?: unknown) {
    super(
      `${file}${line > 0 ? ` 第 ${line} 条记录` : ''}：${redact(detail)}`,
      cause === undefined ? undefined : { cause }
    );
    this.name = 'SeedError';
  }
}
export async function seed(prisma: PrismaClient, directory?: string): Promise<void> {
  const sourceDir = path.resolve(directory ?? DATA_DIR);
  const images = await loadImages();
  const read = (file: string) => readRows(file, sourceDir, images);
  const [
    rawCategory1,
    rawCategory2,
    rawGoodsSpu,
    rawGoodsSpec,
    rawGoodsSku,
    rawComments,
    rawHomeConfig,
    rawStore,
  ] = await Promise.all([
    read(FILES.category1),
    read(FILES.category2),
    read(FILES.goodsSpu),
    read(FILES.goodsSpec),
    read(FILES.goodsSku),
    read(FILES.comments),
    read(FILES.homeConfig),
    read(FILES.store),
  ]);
  const category1: Sourced<Prisma.Category1CreateManyInput>[] = rawCategory1.map(
    ({ file, line, data: r }, i) => ({
      file,
      line,
      data: {
        id: sourceId(r, 'category1', i, file, line),
        code: r.category1Id,
        name: r.category1Name,
        thumbnail: asset(r.thumbnail, file, line, images, 'thumbnail'),
        ...dates(r, file, line),
      },
    })
  );
  const category1Ids = new Set(category1.map((row) => row.data.id));
  const category2: Sourced<Prisma.Category2CreateManyInput>[] = rawCategory2.map(
    ({ file, line, data: r }, i) => {
      const parentId = relationId(r.category1Id, file, line, 'category1Id');
      assertRef(category1Ids, parentId, file, line, 'category1Id');
      return {
        file,
        line,
        data: {
          id: sourceId(r, 'category2', i, file, line),
          code: r.category2Id,
          name: r.category2Name,
          thumbnail: asset(r.thumbnail, file, line, images, 'thumbnail'),
          parentId,
          ...dates(r, file, line),
        },
      };
    }
  );
  const category2Ids = new Set(category2.map((row) => row.data.id));
  const goodsSpu: Sourced<Prisma.GoodsSpuCreateManyInput>[] = rawGoodsSpu.map(
    ({ file, line, data: r }, i) => {
      const categoryId = relationId(r.categoryId, file, line, 'categoryId');
      assertRef(category2Ids, categoryId, file, line, 'categoryId');
      if (!Array.isArray(r.images)) fail(file, line, 'images 必须是数组');
      return {
        file,
        line,
        data: {
          id: sourceId(r, 'goods_spu', i, file, line),
          spuCode: r.spuId,
          title: r.title,
          primaryImage: asset(r.primaryImage, file, line, images, 'primaryImage'),
          images: r.images.map((v: unknown, j: number) =>
            asset(v, file, line, images, `images[${j}]`)
          ),
          desc: r.desc,
          minSalePriceCents: cents(r.minSalePrice, file, line, 'minSalePrice'),
          maxLinePriceCents: cents(r.maxLinePrice, file, line, 'maxLinePrice'),
          soldNum: r.soldNum,
          spuStockQuantity: r.spuStockQuantity,
          isPutOnSale: r.isPutOnSale,
          tags: r.tags,
          categoryId,
          ...dates(r, file, line),
        },
      };
    }
  );
  const spuIds = new Set(goodsSpu.map((row) => row.data.id));
  const specsBySpu = new Map<string, Map<string, Set<string>>>();
  const goodsSpec: Sourced<Prisma.GoodsSpecCreateManyInput>[] = rawGoodsSpec.map(
    ({ file, line, data: r }, i) => {
      const spuId = relationId(r.spuId, file, line, 'spuId');
      assertRef(spuIds, spuId, file, line, 'spuId');
      if (typeof r.specId !== 'string' || !r.specId) fail(file, line, 'specId 必须是非空字符串');
      if (!Array.isArray(r.values)) fail(file, line, 'values 必须是数组');
      const valueIds = new Set<string>();
      for (const value of r.values) {
        if (typeof value?.valueId !== 'string' || !value.valueId)
          fail(file, line, 'values 缺少有效 valueId');
        valueIds.add(value.valueId);
      }
      const bySpec = specsBySpu.get(spuId) ?? new Map<string, Set<string>>();
      bySpec.set(r.specId, valueIds);
      specsBySpu.set(spuId, bySpec);
      return {
        file,
        line,
        data: {
          id: sourceId(r, 'goods_spec', i, file, line),
          specId: r.specId,
          title: r.title,
          values: r.values,
          sortOrder: r.sortOrder,
          spuId,
          ...dates(r, file, line),
        },
      };
    }
  );
  const skuSpu = new Map<string, string>();
  const goodsSku: Sourced<Prisma.GoodsSkuCreateManyInput>[] = rawGoodsSku.map(
    ({ file, line, data: r }, i) => {
      const spuId = relationId(r.spuId, file, line, 'spuId');
      assertRef(spuIds, spuId, file, line, 'spuId');
      if (typeof r.skuId !== 'string' || !r.skuId) fail(file, line, 'skuId 必须是非空字符串');
      if (!Array.isArray(r.specValues)) fail(file, line, 'specValues 必须是数组');
      for (const value of r.specValues) {
        assertSpec(specsBySpu, spuId, value?.specId, value?.specValueId, file, line, 'specValues');
      }
      skuSpu.set(r.skuId, spuId);
      return {
        file,
        line,
        data: {
          id: sourceId(r, 'goods_sku', i, file, line),
          skuId: r.skuId,
          spuId,
          image: asset(r.image, file, line, images, 'image'),
          specValues: r.specValues,
          priceCents: cents(r.price, file, line, 'price'),
          stock: r.stock,
          soldQuantity: r.soldQuantity,
          isDefault: r.isDefault,
          ...dates(r, file, line),
        },
      };
    }
  );
  const comments: Sourced<Prisma.CommentCreateManyInput>[] = rawComments.map(
    ({ file, line, data: r }, i) => {
      assertRef(spuIds, r.spuId, file, line, 'spuId');
      if (r.skuId != null && skuSpu.get(r.skuId) !== r.spuId) {
        fail(file, line, `skuId "${r.skuId}" 不存在或不属于该 SPU`);
      }
      if (!Array.isArray(r.commentResources)) fail(file, line, 'commentResources 必须是数组');
      for (const item of r.commentResources) {
        if (item?.type === 'image' && !item.src) fail(file, line, '图片评价缺少 src');
        if (item?.src != null) asset(item.src, file, line, images, 'commentResources.src');
        if (item?.coverSrc != null)
          asset(item.coverSrc, file, line, images, 'commentResources.coverSrc');
      }
      if (!r.goods || typeof r.goods !== 'object' || Array.isArray(r.goods))
        fail(file, line, 'goods 必须是对象');
      if (r.goods.thumb != null) asset(r.goods.thumb, file, line, images, 'goods.thumb');
      if (!Array.isArray(r.goods.specInfo)) fail(file, line, 'goods.specInfo 必须是数组');
      for (const spec of r.goods.specInfo) {
        assertSpec(
          specsBySpu,
          r.spuId,
          spec?.specId,
          spec?.specValueId,
          file,
          line,
          'goods.specInfo'
        );
      }
      return {
        file,
        line,
        data: {
          id: sourceId(r, 'comments', i, file, line),
          spuId: r.spuId,
          skuId: r.skuId ?? null,
          uid: r.uid ?? null,
          orderId: r.orderId ?? null,
          specs: r.specs,
          commentContent: r.commentContent,
          commentScore: r.commentScore,
          userName: r.userName,
          userHeadUrl: asset(r.userHeadUrl, file, line, images, 'userHeadUrl'),
          commentResources: r.commentResources,
          isAnonymity: r.isAnonymity,
          isAutoComment: r.isAutoComment,
          sellerReply: r.sellerReply,
          goods: r.goods,
          ...dates(r, file, line),
        },
      };
    }
  );
  const homeConfig: Sourced<Prisma.HomeConfigCreateManyInput>[] = rawHomeConfig.map(
    ({ file, line, data: r }, i) => {
      if (!Array.isArray(r.swiper) || !Array.isArray(r.tabList))
        fail(file, line, 'swiper 和 tabList 必须是数组');
      const swiper = r.swiper.map((slide: Raw) => {
        const image = asset(slide?.image || slide?.imageUrl, file, line, images, 'swiper.image');
        // 旧轮播的 skuId 既可能保存商品 ID，也可能保存 SKU 编码。
        const spuId = slide.spuId || skuSpu.get(slide.skuId) || slide.skuId;
        if ((slide.linkType || 'spu') === 'spu' && !spuId)
          fail(file, line, 'swiper 的 spu 链接缺少 spuId');
        if (spuId) assertRef(spuIds, spuId, file, line, 'swiper.spuId');
        return { ...slide, image, spuId: spuId || '' };
      });
      for (const tab of r.tabList) {
        if (!Array.isArray(tab?.spuIds)) fail(file, line, 'tabList.spuIds 必须是数组');
        for (const spuId of tab.spuIds) assertRef(spuIds, spuId, file, line, 'tabList.spuIds');
      }
      return {
        file,
        line,
        data: {
          id: sourceId(r, 'home_config', i, file, line),
          searchPlaceholder: r.searchPlaceholder,
          swiper,
          tabList: r.tabList,
          ...dates(r, file, line),
        },
      };
    }
  );
  const store: Sourced<Prisma.StoreCreateManyInput>[] = rawStore.map(
    ({ file, line, data: r }, i) => {
      if (r.geoLoc != null && (typeof r.geoLoc !== 'object' || Array.isArray(r.geoLoc)))
        fail(file, line, 'geoLoc 必须是对象');
      return {
        file,
        line,
        data: {
          id: sourceId(r, 'store', i, file, line),
          name: r.name,
          address: r.address,
          ...(r.geoLoc != null ? { geoLoc: r.geoLoc } : {}),
          phone: r.phone,
          businessHours: r.businessHours,
          status: r.status,
          ...dates(r, file, line),
        },
      };
    }
  );
  await prisma.$transaction(async (tx) => {
    await insertRows(category1, tx.category1);
    await insertRows(category2, tx.category2);
    await insertRows(goodsSpu, tx.goodsSpu);
    await insertRows(goodsSpec, tx.goodsSpec);
    await insertRows(goodsSku, tx.goodsSku);
    await insertRows(comments, tx.comment);
    await insertRows(homeConfig, tx.homeConfig);
    await insertRows(store, tx.store);
  });
}
async function loadImages(): Promise<Set<string>> {
  const entries = await readdir(IMAGE_DIR, { withFileTypes: true }).catch((error) =>
    fail('miniprogram/assets/mock', 0, `读取图片目录失败：${describe(error)}`, error)
  );
  return new Set(
    entries
      .filter((entry) => entry.isFile() && entry.name.endsWith('.png'))
      .map((entry) => entry.name)
  );
}
async function readRows(
  file: string,
  directory: string,
  images: Set<string>
): Promise<Sourced<Raw>[]> {
  const text = await readFile(path.join(directory, file), 'utf8').catch((error) =>
    fail(file, 0, `读取失败：${describe(error)}`, error)
  );
  let parsed: unknown = undefined;
  try {
    parsed = JSON.parse(text, reviver);
  } catch (error) {
    fail(file, 0, `JSON 解析失败：${describe(error)}`, error);
  }
  if (!Array.isArray(parsed)) fail(file, 0, '根节点必须是数组');
  return parsed.map((data, index) => {
    const line = index + 1;
    if (!data || typeof data !== 'object' || Array.isArray(data))
      fail(file, line, '记录必须是对象');
    checkValue(data, file, line, images);
    return { file, line, data: data as Raw };
  });
}
function reviver(key: string, value: unknown): unknown {
  if (key === 'createdAt' || key === 'updatedAt') return parseTimestamp(value) ?? value;
  if (typeof value === 'string' && value.startsWith(CLOUD_PREFIX))
    return LOCAL_PREFIX + value.slice(CLOUD_PREFIX.length);
  return value;
}
function parseTimestamp(value: unknown): Date | undefined {
  const ms =
    typeof value === 'number'
      ? value
      : typeof value === 'string' && /^-?\d+$/.test(value)
      ? Number(value)
      : NaN;
  if (!Number.isSafeInteger(ms)) return undefined;
  const result = new Date(ms);
  return Number.isNaN(result.getTime()) || result.getTime() !== ms ? undefined : result;
}
function checkValue(
  value: unknown,
  file: string,
  line: number,
  images: Set<string>,
  field = ''
): void {
  if (typeof value === 'string') {
    if (value.includes('cloud://')) fail(file, line, `${field || '字段'} 残留 cloud://`);
    if (value.startsWith(LOCAL_PREFIX)) asset(value, file, line, images, field || '字段');
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item, i) => checkValue(item, file, line, images, `${field}[${i}]`));
    return;
  }
  if (value && typeof value === 'object' && !(value instanceof Date)) {
    for (const [key, child] of Object.entries(value))
      checkValue(child, file, line, images, field ? `${field}.${key}` : key);
  }
}
function asset(
  value: unknown,
  file: string,
  line: number,
  images: Set<string>,
  field: string
): string {
  if (typeof value !== 'string' || !value.startsWith(LOCAL_PREFIX))
    fail(file, line, `${field} 必须是 /assets/mock/ 下的图片`);
  const name = value.slice(LOCAL_PREFIX.length);
  if (!PNG_PATTERN.test(name) || !images.has(name))
    fail(file, line, `${field} 图片 "${value}" 不存在或不合法`);
  return value;
}
function sourceId(row: Raw, collection: string, index: number, file: string, line: number): string {
  const id = row._id ?? `demo-${collection}-${index}`;
  if (typeof id !== 'string' || id.trim() === '') fail(file, line, '_id 必须是非空字符串');
  return id;
}
function relationId(value: unknown, file: string, line: number, field: string): string {
  const id = typeof value === 'string' ? value : (value as Raw | undefined)?._id;
  if (typeof id !== 'string' || id.trim() === '') fail(file, line, `${field} 缺少有效引用`);
  return id;
}
function assertRef(ids: Set<string>, id: string, file: string, line: number, field: string): void {
  if (!ids.has(id)) fail(file, line, `${field} 引用的记录 "${id}" 不存在`);
}
function assertSpec(
  specs: Map<string, Map<string, Set<string>>>,
  spuId: string,
  specId: unknown,
  valueId: unknown,
  file: string,
  line: number,
  field: string
): void {
  const allowed = typeof specId === 'string' ? specs.get(spuId)?.get(specId) : undefined;
  if (typeof valueId !== 'string' || !allowed?.has(valueId))
    fail(file, line, `${field} 引用了无效规格值`);
}
function dates(row: Raw, file: string, line: number): { createdAt: Date; updatedAt: Date } {
  return {
    createdAt: date(row.createdAt, file, line, 'createdAt'),
    updatedAt: date(row.updatedAt, file, line, 'updatedAt'),
  };
}
function date(value: unknown, file: string, line: number, field: string): Date {
  if (!(value instanceof Date)) fail(file, line, `${field} 必须是有效毫秒时间戳`);
  return value;
}
function cents(value: unknown, file: string, line: number, field: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0)
    fail(file, line, `${field} 必须是非负整数分`);
  return value;
}
// 案例数据量小，逐条保留来源。并发初始化遇到同一主键时保留已经写入的值。
async function insertRows<T extends { id: string }>(
  rows: Sourced<T>[],
  model: {
    createMany(args: { data: T[]; skipDuplicates: true }): Promise<{ count: number }>;
    findUniqueOrThrow(args: { where: { id: string } }): Promise<unknown>;
  }
): Promise<void> {
  const seen = new Set<string>();
  for (const { file, line, data } of rows) {
    if (seen.has(data.id)) fail(file, line, '同一批次存在重复的记录 ID');
    seen.add(data.id);
    try {
      const { count } = await model.createMany({ data: [data], skipDuplicates: true });
      if (count === 0) {
        // 其他唯一键冲突时查不到该 ID，须让整个事务回滚。
        await model.findUniqueOrThrow({ where: { id: data.id } });
      }
    } catch (error) {
      fail(file, line, describe(error), error);
    }
  }
}
function fail(file: string, line: number, detail: string, cause?: unknown): never {
  throw new SeedError(file, line, detail, cause);
}
function redact(text: string): string {
  return text.replace(/postgres(?:ql)?:\/\/\S+/gi, 'postgresql://[REDACTED]');
}
function describe(error: unknown, depth = 0): string {
  if (!(error instanceof Error)) return typeof error === 'string' ? error : String(error);
  const cause = depth < 4 ? (error as Error & { cause?: unknown }).cause : undefined;
  return cause == null
    ? error.message
    : `${error.message}；底层原因：${describe(cause, depth + 1)}`;
}
async function runCli(): Promise<void> {
  let prisma: PrismaClient | undefined;
  try {
    prisma = new PrismaClient({ datasourceUrl: demoDatabaseUrl() });
    await seed(prisma);
    console.log('演示种子数据初始化完成');
  } catch (error) {
    const reason = error instanceof SeedError ? error.message : describe(error);
    console.error(`演示种子数据初始化失败：${redact(reason)}`);
    process.exitCode = 1;
  } finally {
    if (prisma) {
      try {
        await prisma.$disconnect();
      } catch (error) {
        console.error(`断开数据库连接失败：${redact(describe(error))}`);
        process.exitCode = 1;
      }
    }
  }
}
if (require.main === module) void runCli();
