import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomBytes, randomUUID } from 'node:crypto';
import { Profile } from './auth';
import { CatalogService } from './catalog.service';
import { Images } from './files';
import { OrdersService, paidStatuses, Tx } from './orders.service';
import { PrismaService } from './prisma.service';
import { Claim, Logistics, ReceiveReturn, RefundInput, ReviewClaim, SaleQuery } from './trade.dto';
import { checkFunds, LockedOrder, openSaleStatuses } from './trade.service';

const RETURN = 10;
const REFUND_ONLY = 20;
const saleFields = {
  order: {
    select: {
      orderNo: true,
      items: {
        select: {
          skuId: true,
          spuId: true,
          title: true,
          thumb: true,
          priceCents: true,
          specInfo: true,
        },
      },
    },
  },
  items: {
    orderBy: { skuId: 'asc' },
    select: { skuId: true, quantity: true, resalableQuantity: true },
  },
} satisfies Prisma.AfterSaleInclude;
const history = {
  orderBy: { id: 'asc' },
  select: {
    status: true,
    action: true,
    role: true,
    createdAt: true,
    remark: true,
    amountCents: true,
  },
} satisfies Prisma.AfterSale$historyArgs;

type Sale = Prisma.AfterSaleGetPayload<{ include: typeof saleFields }>;
type CurrentSale = NonNullable<LockedOrder['afterSale']>;

function view({ order, items, ...sale }: Sale) {
  const lines = new Map(order.items.map((line) => [line.skuId, line]));
  return {
    ...sale,
    orderNo: order.orderNo,
    items: items.map((item) => ({ ...lines.get(item.skuId), ...item })),
  };
}

function event(actor: Profile, action: string, status: number, remark = '', amountCents?: number) {
  return {
    actorId: actor.id,
    role: actor.role,
    action,
    status,
    remark,
    amountCents,
    createdAt: new Date(),
  };
}

// 整单取实付含运费，部分按购买时单价算，退款与履约使用同一组选中行。
function amounts(order: LockedOrder, items: Claim['items']) {
  const lines = new Map(order.items.map((line) => [line.skuId, line]));
  let subtotal = 0;
  let count = 0;
  for (const { skuId, quantity } of items) {
    const line = lines.get(skuId);
    if (!line || quantity > line.quantity)
      throw new BadRequestException('售后 SKU 或数量与原订单不符');
    lines.delete(skuId);
    count += quantity;
    subtotal += quantity * line.priceCents;
  }
  const beforeShipping = order.status === 'PENDING_DELIVERY';
  const full = beforeShipping && count === order.totalGoodsCount;
  const paid = order.payment!.amountCents;
  const requested = full ? paid : Math.min(subtotal, paid);
  const maximum = beforeShipping && !full ? Math.min(subtotal, paid - 1) : requested;
  return { beforeShipping, full, requested, maximum, paid };
}

function checkAmount(amount: number, maximum: number, full: boolean) {
  if (amount <= 0 || amount > maximum || (full && amount !== maximum))
    throw new BadRequestException(
      full ? '未发货整单须退实付全额（含运费）' : '退款金额超出可退范围'
    );
}

@Injectable()
export class AfterSalesService {
  constructor(
    private db: PrismaService,
    private orders: OrdersService,
    private images: Images,
    private catalog: CatalogService
  ) {}

  async list(query: SaleQuery, userId?: string) {
    const { page, pageSize, status, keyword, orderId } = query;
    const where: Prisma.AfterSaleWhereInput = {
      order: this.orders.scope(userId),
      orderId,
      status: status === 'ALL' ? undefined : Number(status),
    };
    if (keyword?.trim())
      where.rightsNo = {
        contains: this.catalog.escapeLikePattern(keyword.trim()),
        mode: 'insensitive',
      };
    const [total, rows] = await this.db.$transaction(
      [
        this.db.afterSale.count({ where }),
        this.db.afterSale.findMany({
          where,
          include: saleFields,
          orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
          skip: (page - 1) * pageSize,
          take: pageSize,
        }),
      ],
      { isolationLevel: 'RepeatableRead' }
    );
    return { total, page, pageSize, items: rows.map(view) };
  }

  async detail(id: string, userId?: string, tx: Tx = this.db) {
    const row = await tx.afterSale.findUniqueOrThrow({
      where: { id, order: this.orders.scope(userId) },
      include: { ...saleFields, history },
    });
    return { ...view(row), history: row.history };
  }

  apply(user: Profile, body: Claim) {
    return this.db.$transaction(async (tx) => {
      const { orderId, type, reason, desc, images, items } = body;
      const order = await this.orders.lock(tx, orderId, user.id);
      if (order.transfer) throw new ConflictException('转账订单的售后请联系商家核实');
      if (order.afterSale) throw new ConflictException('每单只能申请一次售后');
      if (
        !paidStatuses.includes(order.status) ||
        (order.status === 'PENDING_DELIVERY' && type !== REFUND_ONLY)
      )
        throw new ConflictException('当前订单状态不允许此类售后');
      checkFunds(order);
      const { maximum, full, requested } = amounts(order, items);
      const amount = body.applyAmountCents ?? requested;
      checkAmount(amount, maximum, full);
      await this.images.checkTrade(tx, user.id, 'evidence', images);
      const sale = await tx.afterSale.create({
        data: {
          orderId,
          type,
          reason,
          desc,
          images,
          rightsNo: 'R' + Date.now() + randomBytes(6).toString('hex'),
          applyAmountCents: amount,
          items: { create: items.map(({ skuId, quantity }) => ({ skuId, quantity })) },
          history: { create: event(user, 'APPLY', 10, reason, amount) },
        },
      });
      if (images.length) {
        const attached = await tx.tradeImage.updateMany({
          where: { id: { in: images }, userId: user.id, purpose: 'evidence', afterSaleId: null },
          data: { afterSaleId: sale.id },
        });
        if (attached.count !== images.length) throw new ConflictException('凭证已绑定其他售后');
      }
      return this.detail(sale.id, user.id, tx);
    });
  }

  private change(
    id: string,
    userId: string | undefined,
    allowed: number[],
    work: (tx: Tx, order: LockedOrder, sale: CurrentSale) => Promise<void>
  ) {
    return this.db.$transaction(async (tx) => {
      const { orderId } = await tx.afterSale.findUniqueOrThrow({
        where: { id, order: this.orders.scope(userId) },
        select: { orderId: true },
      });
      const order = await this.orders.lock(tx, orderId, userId);
      const sale = order.afterSale;
      if (!sale || sale.id !== id || !allowed.includes(sale.status))
        throw new ConflictException('当前售后状态不允许此操作');
      await work(tx, order, sale);
      return this.detail(id, userId, tx);
    });
  }

  close(id: string, actor: Profile, action: 'REVOKE' | 'CLOSE', remark = '') {
    const revoke = action === 'REVOKE';
    return this.change(
      id,
      revoke ? actor.id : undefined,
      revoke ? [10] : openSaleStatuses,
      async (tx) => {
        await tx.afterSale.update({
          where: { id },
          data: { status: 60, history: { create: event(actor, action, 60, remark) } },
        });
      }
    );
  }

  review(id: string, actor: Profile, body: ReviewClaim) {
    return this.change(id, undefined, [10], async (tx, order, sale) => {
      const { approve, remark } = body;
      const status = approve ? 20 : 60;
      const amount = approve ? body.approvedAmountCents ?? sale.applyAmountCents : undefined;
      if (amount !== undefined) {
        checkFunds(order);
        checkAmount(amount, sale.applyAmountCents, amounts(order, sale.items).full);
      }
      await tx.afterSale.update({
        where: { id },
        data: {
          status,
          approvedAmountCents: amount,
          history: { create: event(actor, approve ? 'APPROVE' : 'REJECT', status, remark, amount) },
        },
      });
    });
  }

  logistics(id: string, actor: Profile, body: Logistics) {
    return this.change(id, actor.id, [20], async (tx, _order, sale) => {
      if (sale.type !== RETURN) throw new ConflictException('仅退货退款需要寄回商品');
      await tx.afterSale.update({
        where: { id },
        data: {
          logistics: { ...body },
          history: { create: event(actor, 'RETURN_LOGISTICS', 20, body.remark) },
        },
      });
    });
  }

  receive(id: string, actor: Profile, body: ReceiveReturn) {
    return this.change(id, undefined, [20], async (tx, _order, sale) => {
      if (sale.type !== RETURN) throw new ConflictException('仅退货退款需要收货');
      const { abnormal, items, remark } = body;
      if (abnormal && items.length) throw new BadRequestException('收货异常时不能登记可售数量');
      if (!abnormal) {
        const { logistics } = await tx.afterSale.findUniqueOrThrow({
          where: { id },
          select: { logistics: true },
        });
        if (!logistics) throw new ConflictException('请等待买家填写寄回物流');
        const received = new Map(items.map((item) => [item.skuId, item.resalableQuantity]));
        if (items.length !== sale.items.length) throw new BadRequestException('请逐项确认可售数量');
        for (const { skuId, quantity } of sale.items) {
          const resalableQuantity = received.get(skuId);
          if (resalableQuantity === undefined || resalableQuantity > quantity)
            throw new BadRequestException('可售数量必须在本次退货范围内');
          await tx.afterSaleItem.update({
            where: { afterSaleId_skuId: { afterSaleId: id, skuId } },
            data: { resalableQuantity },
          });
        }
      }
      const status = abnormal ? 40 : 30;
      await tx.afterSale.update({
        where: { id },
        data: {
          status,
          history: { create: event(actor, abnormal ? 'ABNORMAL' : 'RECEIVE', status, remark) },
        },
      });
    });
  }

  refund(id: string, actor: Profile, body: RefundInput) {
    return this.change(id, undefined, [20, 30, 40, 50, 70], async (tx, order, sale) => {
      if (order.transfer) throw new ConflictException('转账订单不能模拟退款');
      checkFunds(order);
      if (!sale.approvedAmountCents || (sale.type === RETURN && sale.status === 20))
        throw new ConflictException('退款前请先审核并确认退货结果');
      const amount = body.amountCents ?? sale.approvedAmountCents;
      const { result, remark } = body;
      if (sale.status === 50) {
        if (result === 'SUCCESS' && amount === sale.refundedAmountCents) return;
        throw new ConflictException('售后已退款');
      }
      const { full, beforeShipping, maximum, paid } = amounts(order, sale.items);
      checkAmount(amount, beforeShipping ? maximum : paid, full);
      if (amount !== sale.approvedAmountCents && !remark.trim())
        throw new BadRequestException('退款金额与审核金额不同，需填写原因');
      const success = result === 'SUCCESS';
      const status = success ? 50 : 70;
      const refundId = randomUUID();
      await tx.refund.create({
        data: {
          id: refundId,
          afterSaleId: id,
          amountCents: amount,
          result,
          remark,
          notification: { create: { eventId: 'REFUND-' + refundId, result } },
        },
      });
      if (success) await this.restock(tx, order, sale, full);
      await tx.afterSale.update({
        where: { id },
        data: {
          status,
          refundedAmountCents: success ? amount : 0,
          history: {
            create: event(actor, success ? 'REFUND' : 'REFUND_FAILED', status, remark, amount),
          },
        },
      });
    });
  }

  private async restock(tx: Tx, order: LockedOrder, sale: CurrentSale, full: boolean) {
    if (order.status === 'PENDING_DELIVERY') {
      await this.orders.restore(tx, sale.items);
      for (const { skuId, quantity } of sale.items) {
        await tx.orderItem.update({
          where: { orderId_skuId: { orderId: order.id, skuId } },
          data: { canceledQuantity: quantity },
        });
      }
      if (full) {
        await tx.order.update({
          where: { id: order.id },
          data: {
            status: 'CANCELED_PAYMENT',
            cancelTime: new Date(),
            cancelReason: 'REFUNDED',
          },
        });
      }
    } else if (sale.type === RETURN) {
      const salable = sale.items
        .filter((line) => line.resalableQuantity > 0)
        .map(({ skuId, resalableQuantity }) => ({ skuId, quantity: resalableQuantity }));
      await this.orders.restore(tx, salable);
    }
  }
}
