import { Injectable, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { OrdersService } from './orders.service';
import { PrismaService } from './prisma.service';
import { openSaleStatuses, paymentWindow, receiptWindow, TradeService } from './trade.service';

@Injectable()
export class OrderJobs implements OnApplicationBootstrap, OnModuleDestroy {
  private timer?: NodeJS.Timeout;
  private pending?: Promise<void>;

  constructor(
    private db: PrismaService,
    private orders: OrdersService,
    private trade: TradeService
  ) {}

  onApplicationBootstrap() {
    this.timer = setInterval(() => {
      if (this.pending) return;
      this.pending = this.run()
        .then(() => undefined)
        .catch((error) => console.error('订单巡检失败', error.message))
        .finally(() => {
          this.pending = undefined;
        });
    }, 60_000);
    this.timer.unref();
  }

  async onModuleDestroy() {
    clearInterval(this.timer);
    await this.pending;
  }

  async run(now = new Date()) {
    const expired = {
      status: 'PENDING_PAYMENT',
      createdAt: { lt: new Date(now.getTime() - paymentWindow) },
    };
    const delivered = {
      status: 'PENDING_RECEIPT',
      shippedTime: { lt: new Date(now.getTime() - receiptWindow) },
      NOT: { afterSale: { is: { status: { in: openSaleStatuses } } } },
    };
    const [timeouts, receipts] = await Promise.allSettled([
      this.scan(expired, now),
      this.scan(delivered, now),
    ]);
    if (timeouts.status === 'rejected') throw timeouts.reason;
    if (receipts.status === 'rejected') throw receipts.reason;
    return { timeouts: timeouts.value, receipts: receipts.value };
  }

  private async scan(filter: Prisma.OrderWhereInput, now: Date) {
    let lastId: string | undefined;
    let changed = 0;
    let failed = 0;
    for (;;) {
      const rows: { id: string }[] = await this.db.order.findMany({
        where: { ...this.orders.scope(), ...filter, id: lastId ? { gt: lastId } : undefined },
        orderBy: { id: 'asc' },
        select: { id: true },
        take: 20,
      });
      for (const { id } of rows) {
        try {
          if (await this.trade.processDue(id, now)) changed++;
        } catch (error) {
          failed++;
          console.error('订单巡检单笔失败', id, error instanceof Error ? error.message : error);
        }
      }
      if (rows.length < 20) return { changed, failed };
      lastId = rows[rows.length - 1].id;
    }
  }
}
