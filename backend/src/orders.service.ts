import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Order, Prisma } from '@prisma/client';
import { createHash, randomBytes } from 'node:crypto';
import { maxInt } from './admin.dto';
import { CatalogService } from './catalog.service';
import { ShopConfig } from './config';
import { approvedDistributor } from './distribution';
import { snapshotTransferCode } from './files';
import { AdminOrderQuery, countedStatuses, SubmitOrder, validateOrder } from './orders.dto';
import { nextTimestamp, PrismaService } from './prisma.service';

export type Tx = Prisma.TransactionClient;
type LockedProduct = { id: string; updatedAt: Date };

export const paidStatuses = ['PENDING_DELIVERY', 'PENDING_RECEIPT', 'COMPLETE'];

const itemSelection = {
  transfer: { select: { imageId: true } },
  afterSale: {
    select: {
      id: true,
      rightsNo: true,
      type: true,
      status: true,
      applyAmountCents: true,
      approvedAmountCents: true,
      refundedAmountCents: true,
      items: {
        orderBy: { skuId: 'asc' },
        select: { skuId: true, quantity: true, resalableQuantity: true },
      },
    },
  },
  items: {
    orderBy: { position: 'asc' },
    select: {
      spuId: true,
      skuId: true,
      title: true,
      thumb: true,
      specInfo: true,
      priceCents: true,
      quantity: true,
      canceledQuantity: true,
    },
  },
} satisfies Prisma.OrderInclude;

type Purchase = Prisma.OrderGetPayload<{ include: typeof itemSelection }>;

function submissionHash(body: SubmitOrder) {
  // 字段顺序可能随客户端序列化而变化。数组顺序决定订单行展示顺序。
  const content = JSON.stringify(body, (_, value) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, value[key]])
    );
  });
  return createHash('sha256').update(content).digest('hex');
}

function receipt(order: Order) {
  return {
    orderId: order.id,
    orderNo: order.orderNo,
    status: order.status,
    orderSummary: {
      totalGoodsCount: order.totalGoodsCount,
      totalSalePriceCents: order.totalSalePriceCents,
      deliveryFeeCents: order.deliveryFeeCents,
      promotionAmountCents: order.promotionAmountCents,
      totalPayAmountCents: order.totalPayAmountCents,
    },
  };
}

function orderView(order: Purchase, admin: boolean) {
  return {
    ...receipt(order),
    createdAt: order.createdAt,
    updatedAt: order.updatedAt,
    deliveryType: order.deliveryType,
    orderRemark: order.orderRemark,
    userAddress: order.userAddress,
    pickupStore: order.pickupStore,
    payTime: order.payTime,
    shippedTime: order.shippedTime,
    receiptTime: order.receiptTime,
    cancelTime: order.cancelTime,
    cancelReason: order.cancelReason,
    logistics: order.logistics,
    isCommented: order.isCommented,
    ...(order.transfer && { manualTransfer: true, transferImageId: order.transfer.imageId }),
    afterSale: order.afterSale,
    goodsList: order.items.map((item) => ({
      ...item,
      fulfillQuantity: item.quantity - item.canceledQuantity,
    })),
    ...(admin && {
      distributorId: order.distributorId,
      distributorNickName: order.distributorNickName,
    }),
  };
}

@Injectable()
export class OrdersService {
  constructor(
    private db: PrismaService,
    private config: ShopConfig,
    private catalog: CatalogService
  ) {}

  shipping() {
    const { shippingFeeCents, freeShippingThresholdCents } = this.config;
    return { shippingFeeCents, freeShippingThresholdCents };
  }

  create(userId: string, body: SubmitOrder) {
    validateOrder(body);
    const requestHash = submissionHash(body);
    const { submissionId, deliveryType, invoiceData, orderRemark } = body;
    return this.db.forUser(userId, async (tx) => {
      const existing = await tx.order.findUnique({
        where: { userId_submissionId: { userId, submissionId } },
      });
      if (existing) {
        if (existing.deletedAt) throw new NotFoundException('订单已删除');
        if (existing.requestHash !== requestHash)
          throw new ConflictException('提交标识已用于其他订单内容');
        return receipt(existing);
      }

      const delivery = await this.deliverySnapshot(tx, userId, body);
      const distributor = await this.distributorSnapshot(tx, userId);
      const cartIds = await this.checkCart(tx, userId, body.items);
      const { products, lines } = await this.lockItems(tx, body.items);
      const totals = this.calculate(lines, deliveryType);
      const codeHash = await snapshotTransferCode(tx, this.config.uploads);
      if (!codeHash && !this.config.development)
        throw new ConflictException('商家尚未配置收款码，请联系商家');
      await this.updateStock(tx, products, lines, -1);
      const order = await tx.order.create({
        data: {
          userId,
          submissionId,
          requestHash,
          deliveryType,
          orderRemark,
          orderNo: Date.now().toString() + randomBytes(6).toString('hex'),
          createdAt: new Date(),
          ...delivery,
          ...distributor,
          ...totals,
          transfer: codeHash ? { create: { codeHash } } : undefined,
          invoiceData: invoiceData ? { ...invoiceData } : undefined,
          items: { create: lines },
        },
      });
      if (cartIds.length) {
        const removed = await tx.cart.deleteMany({ where: { userId, id: { in: cartIds } } });
        if (removed.count !== cartIds.length) throw new ConflictException('购物车已变化，请刷新');
      }
      return receipt(order);
    });
  }

  private async deliverySnapshot(tx: Tx, userId: string, body: SubmitOrder) {
    if (body.deliveryType === 1) {
      const userAddress = await tx.address.findUniqueOrThrow({
        where: { id: body.addressId, userId, isValid: true },
        select: {
          id: true,
          name: true,
          phone: true,
          provinceName: true,
          cityName: true,
          districtName: true,
          provinceCode: true,
          cityCode: true,
          districtCode: true,
          detailAddress: true,
          fullAddress: true,
          addressTag: true,
        },
      });
      return { userAddress };
    }
    const store = await tx.store.findUniqueOrThrow({ where: { id: body.storeId, status: 1 } });
    return {
      pickupStore: {
        storeId: store.id,
        storeName: store.name,
        storeAddress: this.catalog.toStoreDto(store).address,
        storeBusinessHours: store.businessHours,
        pickupName: body.pickupName,
        pickupPhone: body.pickupPhone,
      },
    };
  }

  private async distributorSnapshot(tx: Tx, userId: string) {
    const { tenant } = this.config;
    const distributor = await tx.userInfo.findFirst({
      where: {
        tenant,
        id: { not: userId },
        distributorStatus: approvedDistributor,
        referrals: { some: { id: userId, tenant } },
      },
      select: { id: true, nickName: true },
    });
    if (!distributor) return {};
    return { distributorId: distributor.id, distributorNickName: distributor.nickName };
  }

  private async checkCart(tx: Tx, userId: string, items: SubmitOrder['items']) {
    const ids = items.flatMap((line) => (line.cartId ? [line.cartId] : []));
    if (!ids.length) return ids;
    const rows = await tx.cart.findMany({ where: { userId, id: { in: ids } } });
    const byId = new Map(rows.map((row) => [row.id, row]));
    for (const line of items) {
      if (!line.cartId) continue;
      const row = byId.get(line.cartId);
      if (!row) throw new NotFoundException('购物车记录不存在');
      if (row.skuId !== line.skuId || row.quantity !== line.quantity)
        throw new ConflictException('购物车规格或数量已变化');
    }
    return ids;
  }

  private lockProducts(tx: Tx, skuIds: string[]) {
    // 与店长改价和补货共用 SPU 行锁。按固定顺序锁完所有商品，再读取最新 SKU。
    return tx.$queryRaw<LockedProduct[]>`
      SELECT id, "updatedAt" FROM goods_spu
      WHERE id IN (SELECT "spuId" FROM goods_sku WHERE "skuId" IN (${Prisma.join(skuIds)}))
      ORDER BY id FOR UPDATE`;
  }

  private async lockItems(tx: Tx, items: SubmitOrder['items']) {
    const skuIds = items.map((line) => line.skuId);
    const products = await this.lockProducts(tx, skuIds);
    const skus = await tx.goodsSku.findMany({
      where: { skuId: { in: skuIds }, spuId: { in: products.map((p) => p.id) } },
      include: { spu: { include: { specs: true } } },
    });
    const byId = new Map(skus.map((sku) => [sku.skuId, sku]));
    const lines = items.map(({ skuId, priceCents, quantity }, position) => {
      const sku = byId.get(skuId);
      if (!sku) throw new NotFoundException('商品规格不存在');
      if (!sku.spu.isPutOnSale) throw new ConflictException('商品已下架');
      if (sku.stock < quantity) throw new ConflictException('库存不足');
      if (sku.priceCents !== priceCents) throw new ConflictException('商品价格已变化，请刷新');
      return {
        position,
        skuId,
        quantity,
        spuId: sku.spuId,
        priceCents: sku.priceCents,
        title: sku.spu.title,
        thumb: sku.image || sku.spu.primaryImage,
        specInfo: this.catalog.skuSpecValues(sku, sku.spu.specs) as Prisma.InputJsonArray,
      };
    });
    return { products, lines };
  }

  private calculate(lines: SubmitOrder['items'], deliveryType: number) {
    const totalGoodsCount = lines.reduce((sum, line) => sum + line.quantity, 0);
    const totalSalePriceCents = lines.reduce(
      (sum, line) => sum + line.priceCents * line.quantity,
      0
    );
    const charge =
      deliveryType === 1 && totalSalePriceCents < this.config.freeShippingThresholdCents;
    const deliveryFeeCents = charge ? this.config.shippingFeeCents : 0;
    const totalPayAmountCents = totalSalePriceCents + deliveryFeeCents;
    if (totalGoodsCount > maxInt || totalPayAmountCents > maxInt)
      throw new BadRequestException('订单金额或件数超出上限');
    return { totalGoodsCount, totalSalePriceCents, deliveryFeeCents, totalPayAmountCents };
  }

  async restore(tx: Tx, lines: { skuId: string; quantity: number }[]) {
    if (!lines.length) return;
    const products = await this.lockProducts(
      tx,
      lines.map((line) => line.skuId)
    );
    await this.updateStock(tx, products, lines, 1);
  }

  private async updateStock(
    tx: Tx,
    products: LockedProduct[],
    lines: { skuId: string; quantity: number }[],
    direction: 1 | -1
  ) {
    for (const line of lines) {
      const { count } = await tx.goodsSku.updateMany({
        where: {
          skuId: line.skuId,
          stock: direction === 1 ? { lte: maxInt - line.quantity } : { gte: line.quantity },
        },
        data: { stock: { increment: direction * line.quantity }, updatedAt: new Date() },
      });
      if (count !== 1) throw new ConflictException('库存超出范围');
    }
    const remaining = await tx.goodsSku.groupBy({
      by: ['spuId'],
      where: { spuId: { in: products.map((p) => p.id) } },
      _sum: { stock: true },
    });
    const versions = new Map(products.map((product) => [product.id, product.updatedAt]));
    for (const { spuId, _sum } of remaining) {
      if (_sum.stock! > maxInt) throw new ConflictException('总库存超出上限');
      await tx.goodsSpu.update({
        where: { id: spuId },
        data: { spuStockQuantity: _sum.stock!, updatedAt: nextTimestamp(versions.get(spuId)!) },
      });
    }
  }

  scope(userId?: string) {
    return { user: { tenant: this.config.tenant }, userId, deletedAt: null };
  }

  async lock(tx: Tx, id: string, userId?: string) {
    await tx.$queryRaw`SELECT id FROM "order" WHERE id = ${id} FOR UPDATE`;
    return tx.order.findUniqueOrThrow({
      where: { id, ...this.scope(userId) },
      include: {
        ...itemSelection,
        payment: true,
        transfer: { include: { image: { select: { userId: true, purpose: true } } } },
      },
    });
  }

  async detail(id: string, userId?: string, tx: Tx = this.db) {
    const order = await tx.order.findUniqueOrThrow({
      where: { id, ...this.scope(userId) },
      include: itemSelection,
    });
    return { ...orderView(order, userId === undefined), invoiceData: order.invoiceData };
  }

  async list({ page, pageSize, status, keyword }: AdminOrderQuery, userId?: string) {
    const where: Prisma.OrderWhereInput = this.scope(userId);
    if (status !== 'ALL') where.status = status;
    else if (!userId)
      where.status = { in: ['PENDING_REVIEW', 'PENDING_DELIVERY', 'PENDING_RECEIPT'] };
    if (keyword?.trim())
      where.orderNo = {
        contains: this.catalog.escapeLikePattern(keyword.trim()),
        mode: 'insensitive',
      };
    return this.page(where, page, pageSize, userId === undefined, 'createdAt');
  }

  distributorOrders(distributorId: string, page: number, pageSize: number) {
    const where = {
      ...this.scope(),
      distributorId,
      status: { in: paidStatuses },
      payTime: { not: null, lte: new Date() },
    };
    return this.page(where, page, pageSize, true, 'payTime');
  }

  private async page(
    where: Prisma.OrderWhereInput,
    page: number,
    pageSize: number,
    admin: boolean,
    sort: 'createdAt' | 'payTime'
  ) {
    const [total, rows] = await this.db.$transaction(
      [
        this.db.order.count({ where }),
        this.db.order.findMany({
          where,
          include: itemSelection,
          orderBy: [{ [sort]: 'desc' }, { id: 'asc' }],
          skip: (page - 1) * pageSize,
          take: pageSize,
        }),
      ],
      { isolationLevel: 'RepeatableRead' }
    );
    return {
      page,
      pageSize,
      total,
      items: rows.map((order) => orderView(order, admin)),
    };
  }

  async counts(userId: string) {
    const rows = await this.db.order.groupBy({
      by: ['status'],
      where: this.scope(userId),
      _count: true,
    });
    const counts = new Map(rows.map((row) => [row.status, row._count]));
    return countedStatuses.map((orderStatus) => ({
      orderStatus,
      orderNum: counts.get(orderStatus) ?? 0,
    }));
  }
}
