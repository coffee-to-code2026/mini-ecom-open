import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Profile } from './auth';
import { codeHash, Images } from './files';
import { OrdersService, paidStatuses, Tx } from './orders.service';
import { PrismaService } from './prisma.service';
import { CommentBatch, Logistics, Remark } from './trade.dto';

export type LockedOrder = Awaited<ReturnType<OrdersService['lock']>>;
export const paymentWindow = 60 * 60 * 1000;
export const receiptWindow = 10 * 24 * 60 * 60 * 1000;
export const openSaleStatuses = [10, 20, 30, 40, 70];
const closedOrders = [
  'PAYMENT_TIMEOUT',
  'CANCELED_NOT_PAYMENT',
  'CANCELED_PAYMENT',
  'CANCELED_REJECTION',
];

function consistent(order: LockedOrder) {
  const { status, payment, payTime, totalPayAmountCents, transfer } = order;
  const unpaid = !payment && !payTime;
  if (transfer?.imageId) {
    if (
      transfer.image?.userId !== order.userId ||
      transfer.image.purpose !== 'transfer' ||
      !transfer.submittedAt
    )
      return false;
    if (status === 'PENDING_REVIEW') return unpaid && !transfer.reviewerId && !transfer.reviewedAt;
    if (!transfer.reviewerId || transfer.reviewerId === order.userId || !transfer.reviewedAt)
      return false;
    if (status === 'CANCELED_NOT_PAYMENT')
      return unpaid && order.cancelReason === 'TRANSFER_NOT_RECEIVED';
    if (!paidStatuses.includes(status) || transfer.reviewedAt.getTime() !== payTime?.getTime())
      return false;
  } else if (
    transfer &&
    (transfer.submittedAt || transfer.reviewedAt || transfer.reviewerId || payment)
  ) {
    return false;
  }
  if (['PENDING_PAYMENT', 'CANCELED_NOT_PAYMENT', 'PAYMENT_TIMEOUT'].includes(status)) {
    return unpaid;
  }
  return (
    [...paidStatuses, 'CANCELED_PAYMENT', 'CANCELED_REJECTION'].includes(status) &&
    payment?.amountCents === totalPayAmountCents &&
    payment.transactionId.startsWith('MANUAL-') === Boolean(transfer) &&
    payment.paidAt.getTime() === payTime?.getTime()
  );
}

export function checkFunds(order: LockedOrder) {
  if (!consistent(order)) throw new ConflictException('订单和支付记录不一致，请查单核对');
}

function inProgress(order: LockedOrder) {
  return order.afterSale && openSaleStatuses.includes(order.afterSale.status);
}

@Injectable()
export class TradeService {
  constructor(private db: PrismaService, private orders: OrdersService, private images: Images) {}

  payment(id: string, userId: string) {
    return this.db.$transaction(async (tx) => {
      const order = await this.orders.lock(tx, id, userId);
      const { status, totalPayAmountCents, payTime, payment } = order;
      return {
        orderId: id,
        status,
        totalPayAmountCents,
        payTime,
        consistent: consistent(order),
        ...(order.transfer && { manualTransfer: true }),
        payment: payment && {
          transactionId: payment.transactionId,
          amountCents: payment.amountCents,
          paidAt: payment.paidAt,
        },
      };
    });
  }

  private async buyerTransfer(tx: Tx, id: string, buyer: Profile) {
    if (buyer.role === 'admin') throw new ForbiddenException('请使用买家身份下单');
    const order = await this.orders.lock(tx, id, buyer.id);
    checkFunds(order);
    if (!order.transfer) throw new ConflictException('该订单不使用转账收款');
    return { order, transfer: order.transfer };
  }

  transferCode(id: string, buyer: Profile) {
    return this.db.$transaction(async (tx) => {
      const { order, transfer } = await this.buyerTransfer(tx, id, buyer);
      this.requirePayable(order);
      const snapshot = await tx.transferCode.findUnique({ where: { hash: transfer.codeHash } });
      if (!snapshot || codeHash(snapshot.png) !== transfer.codeHash)
        throw new ConflictException('收款码异常，请联系商家核实，切勿重复转账');
      return { base64: Buffer.from(snapshot.png).toString('base64') };
    });
  }

  submitTransfer(id: string, buyer: Profile, imageId: string) {
    return this.db.$transaction(async (tx) => {
      const { order, transfer } = await this.buyerTransfer(tx, id, buyer);
      if (transfer.imageId === imageId) return this.orders.detail(id, buyer.id, tx);
      this.requirePayable(order);
      await this.images.checkTrade(tx, buyer.id, 'transfer', [imageId]);
      await tx.manualTransfer.update({
        where: { orderId: id },
        data: { imageId, submittedAt: new Date() },
      });
      await tx.order.update({ where: { id }, data: { status: 'PENDING_REVIEW' } });
      return this.orders.detail(id, buyer.id, tx);
    });
  }

  reviewTransfer(id: string, actor: Profile, received: boolean) {
    return this.db.$transaction(async (tx) => {
      const order = await this.orders.lock(tx, id);
      if (order.userId === actor.id) throw new ForbiddenException('不能审核自己的订单');
      checkFunds(order);
      if (!order.transfer?.imageId) throw new ConflictException('订单没有付款凭证');
      if (order.transfer.reviewedAt) {
        if (Boolean(order.payment) !== received) throw new ConflictException('订单已核款，请刷新');
        return this.orders.detail(id, undefined, tx);
      }
      if (order.status !== 'PENDING_REVIEW') throw new ConflictException('订单不在待核款状态');
      const now = new Date();
      if (received) await this.recordPayment(tx, order, now);
      else await this.closeUnpaid(tx, order, 'TRANSFER_NOT_RECEIVED', now, false);
      await tx.manualTransfer.update({
        where: { orderId: id },
        data: { reviewerId: actor.id, reviewedAt: now },
      });
      return this.orders.detail(id, undefined, tx);
    });
  }

  private requirePayable(order: LockedOrder) {
    if (order.status !== 'PENDING_PAYMENT') throw new ConflictException('订单无法支付，请查单');
    if (order.createdAt.getTime() < Date.now() - paymentWindow)
      throw new ConflictException('订单已超过支付时限，已转账请联系商家');
    if (order.totalPayAmountCents <= 0) throw new BadRequestException('订单金额异常');
  }

  private async recordPayment(tx: Tx, order: LockedOrder, paidAt: Date) {
    const transactionId = (order.transfer ? 'MANUAL-' : 'MOCK-') + randomUUID();
    await tx.payment.create({
      data: {
        orderId: order.id,
        transactionId,
        amountCents: order.totalPayAmountCents,
        paidAt,
        notification: order.transfer
          ? undefined
          : {
              create: { eventId: transactionId, result: 'SUCCESS', processedAt: paidAt },
            },
      },
    });
    await tx.order.update({
      where: { id: order.id },
      data: { status: 'PENDING_DELIVERY', payTime: paidAt },
    });
  }

  pay(id: string, userId: string, confirm: boolean) {
    return this.db.$transaction(async (tx) => {
      const order = await this.orders.lock(tx, id, userId);
      checkFunds(order);
      if (order.transfer) throw new ConflictException('转账订单不能模拟支付');
      if (order.payment && confirm) return this.orders.detail(id, userId, tx);
      if (order.status !== 'PENDING_PAYMENT') throw new ConflictException('订单无法支付，请查单');
      if (!confirm) return this.orders.detail(id, userId, tx);
      this.requirePayable(order);
      await this.recordPayment(tx, order, new Date());
      return this.orders.detail(id, userId, tx);
    });
  }

  private async closeUnpaid(
    tx: Tx,
    order: LockedOrder,
    reason: string,
    now: Date,
    timeout: boolean
  ) {
    checkFunds(order);
    await this.orders.restore(tx, order.items);
    for (const line of order.items) {
      await tx.orderItem.update({
        where: { orderId_skuId: { orderId: order.id, skuId: line.skuId } },
        data: { canceledQuantity: line.quantity },
      });
    }
    await tx.order.update({
      where: { id: order.id },
      data: {
        status: timeout ? 'PAYMENT_TIMEOUT' : 'CANCELED_NOT_PAYMENT',
        cancelTime: now,
        cancelReason: reason,
      },
    });
  }

  cancel(id: string, userId: string, reason: string) {
    return this.db.$transaction(async (tx) => {
      const order = await this.orders.lock(tx, id, userId);
      if (order.status !== 'PENDING_PAYMENT') throw new ConflictException('仅待支付订单可直接取消');
      await this.closeUnpaid(tx, order, reason, new Date(), false);
      return this.orders.detail(id, userId, tx);
    });
  }

  remove(id: string, userId: string) {
    return this.db.$transaction(async (tx) => {
      const order = await this.orders.lock(tx, id, userId);
      if (!closedOrders.includes(order.status)) throw new ConflictException('仅已取消的订单可删除');
      checkFunds(order);
      await tx.order.update({ where: { id }, data: { deletedAt: new Date() } });
      return { count: 1 };
    });
  }

  fulfill(
    id: string,
    actor: Profile,
    action: 'ship' | 'pickup' | 'edit',
    data: Logistics | Remark
  ) {
    return this.db.$transaction(async (tx) => {
      const order = await this.orders.lock(tx, id);
      const expectedStatus = action === 'edit' ? 'PENDING_RECEIPT' : 'PENDING_DELIVERY';
      if (order.status !== expectedStatus || order.deliveryType !== (action === 'pickup' ? 2 : 1))
        throw new ConflictException('订单状态或配送方式不允许此操作');
      if (action !== 'edit' && inProgress(order))
        throw new ConflictException('退款审核中，暂不能履约');
      checkFunds(order);
      const now = new Date();
      await tx.order.update({
        where: { id },
        data: {
          status: 'PENDING_RECEIPT',
          shippedTime: action === 'edit' ? undefined : now,
          logistics: { ...data, operator: actor.nickName, updatedAt: now.toISOString() },
        },
      });
      return this.orders.detail(id, undefined, tx);
    });
  }

  private async complete(tx: Tx, order: LockedOrder, receiptTime: Date) {
    checkFunds(order);
    await tx.order.update({ where: { id: order.id }, data: { status: 'COMPLETE', receiptTime } });
  }

  confirm(id: string, userId: string) {
    return this.db.$transaction(async (tx) => {
      const order = await this.orders.lock(tx, id, userId);
      if (order.status !== 'PENDING_RECEIPT' || inProgress(order))
        throw new ConflictException('当前订单或售后状态不允许确认收货');
      await this.complete(tx, order, new Date());
      return this.orders.detail(id, userId, tx);
    });
  }

  // 候选查询和抢锁之间，订单可能被支付、申请售后或人工确认。
  processDue(id: string, now: Date) {
    return this.db.$transaction(async (tx) => {
      const order = await this.orders.lock(tx, id);
      if (
        order.status === 'PENDING_PAYMENT' &&
        order.createdAt.getTime() < now.getTime() - paymentWindow
      ) {
        await this.closeUnpaid(tx, order, 'PAYMENT_TIMEOUT', now, true);
        return true;
      }
      if (
        order.status === 'PENDING_RECEIPT' &&
        order.shippedTime &&
        !inProgress(order) &&
        order.shippedTime.getTime() < now.getTime() - receiptWindow
      ) {
        await this.complete(tx, order, now);
        return true;
      }
      return false;
    });
  }

  comment(id: string, user: Profile, { items }: CommentBatch) {
    return this.db.$transaction(async (tx) => {
      const order = await this.orders.lock(tx, id, user.id);
      if (order.status !== 'COMPLETE' || order.isCommented)
        throw new ConflictException('该订单尚未完成或已评价');
      const lines = order.items.filter((line) => line.quantity > line.canceledQuantity);
      const ratings = new Map(items.map((item) => [item.skuId, item]));
      if (items.length !== lines.length || !lines.every((line) => ratings.has(line.skuId)))
        throw new BadRequestException('请按本单实际履约的每个 SKU 提交一条评价');
      await this.images.checkTrade(
        tx,
        user.id,
        'comment',
        items.flatMap((item) => item.images)
      );
      const now = new Date();
      const data = lines.map((line) => {
        const { images, isAnonymity, ...rating } = ratings.get(line.skuId)!;
        const specs = Array.isArray(line.specInfo)
          ? line.specInfo
              .map((value) =>
                value && typeof value === 'object' && !Array.isArray(value) ? value.specValue : ''
              )
              .filter(Boolean)
              .join('，')
          : '';
        return {
          ...rating,
          id: randomUUID(),
          orderId: id,
          spuId: line.spuId,
          uid: user.id,
          specs,
          isAnonymity,
          userName: isAnonymity ? '匿名用户' : user.nickName,
          userHeadUrl: isAnonymity ? '' : user.avatarUrl,
          commentResources: images.map((src) => ({ type: 'image', src })),
          goods: {
            skuId: line.skuId,
            spuId: line.spuId,
            title: line.title,
            thumb: line.thumb,
            specInfo: line.specInfo,
            specs,
            priceCents: line.priceCents,
          },
          isAutoComment: false,
          sellerReply: '',
          createdAt: now,
          updatedAt: now,
        };
      });
      const result = await tx.comment.createMany({ data });
      await tx.order.update({ where: { id }, data: { isCommented: true } });
      return result;
    });
  }
}
