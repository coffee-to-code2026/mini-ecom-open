import { Controller, Get, Injectable, Param, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Prisma } from '@prisma/client';
import { AdminGuard, SessionGuard } from './auth';
import { ShopConfig } from './config';
import { OrdersService, paidStatuses } from './orders.service';
import { PrismaService } from './prisma.service';
import { ReportPage } from './trade.dto';

const dayMs = 86_400_000;
const shanghaiOffset = 8 * 3_600_000;
type Daily = { label: string; orders: bigint; sales: bigint; refunds: bigint };

function totals() {
  return { orderCount: 0, salesAmountCents: 0, refundedAmountCents: 0, netAmountCents: 0 };
}

function accumulate(target: ReturnType<typeof totals>, row: Daily) {
  target.orderCount += Number(row.orders);
  target.salesAmountCents += Number(row.sales);
  target.refundedAmountCents += Number(row.refunds);
  target.netAmountCents = target.salesAmountCents - target.refundedAmountCents;
}

@Injectable()
export class ReportsService {
  constructor(private db: PrismaService, private config: ShopConfig) {}

  async overview(now = new Date()) {
    // Prisma 的 timestamp 列按 UTC 写入。日历运算始终以北京时间为准，避免进程时区和月底溢出。
    const local = new Date(now.getTime() + shanghaiOffset);
    const year = local.getUTCFullYear();
    const month = local.getUTCMonth();
    const day = Date.UTC(year, month, local.getUTCDate());
    const weekStart = day - ((local.getUTCDay() + 6) % 7) * dayMs;
    const start = new Date(Date.UTC(year, month - 11, 1) - shanghaiOffset);
    const rows = await this.db.$queryRaw<Daily[]>`
      SELECT to_char(o."payTime" + interval '8 hours', 'YYYY-MM-DD') AS label,
             count(*) AS orders, sum(o."totalPayAmountCents") AS sales,
             coalesce(sum(a."refundedAmountCents"), 0) AS refunds
      FROM "order" o JOIN user_info u ON u.id = o."userId"
      LEFT JOIN after_sale a ON a."orderId" = o.id
      WHERE u.tenant = ${this.config.tenant} AND o."deletedAt" IS NULL
        AND o.status IN (${Prisma.join(paidStatuses)})
        AND o."payTime" >= (${start}::timestamptz AT TIME ZONE 'UTC')
        AND o."payTime" <= (${now}::timestamptz AT TIME ZONE 'UTC')
      GROUP BY 1`;
    const dayLabel = (stamp: number) => new Date(stamp).toISOString().slice(0, 10);
    const dayRows = Array.from({ length: 30 }, (_, i) => ({
      label: dayLabel(day - i * dayMs),
      ...totals(),
    }));
    const monthRows = Array.from({ length: 12 }, (_, i) => ({
      label: dayLabel(Date.UTC(year, month - i, 1)).slice(0, 7),
      ...totals(),
    }));
    const days = new Map(dayRows.map((entry) => [entry.label, entry]));
    const months = new Map(monthRows.map((entry) => [entry.label, entry]));
    const summary = { day: totals(), week: totals(), month: totals() };
    const monday = dayLabel(weekStart);
    for (const row of rows) {
      const label = row.label.slice(0, 7);
      const daily = days.get(row.label);
      if (daily) accumulate(daily, row);
      accumulate(months.get(label)!, row);
      if (row.label === dayRows[0].label) accumulate(summary.day, row);
      if (row.label >= monday) accumulate(summary.week, row);
      if (label === monthRows[0].label) accumulate(summary.month, row);
    }
    return { summary, dayRows, monthRows };
  }
}

@ApiBearerAuth()
@ApiTags('店长报表')
@UseGuards(SessionGuard, AdminGuard)
@Controller('admin/reports')
export class ReportsController {
  constructor(private reports: ReportsService, private orders: OrdersService) {}

  @Get('overview')
  overview() {
    return this.reports.overview();
  }

  @Get('distributors/:id/orders')
  ordersByDistributor(@Param('id') id: string, @Query() query: ReportPage) {
    return this.orders.distributorOrders(id, query.page, query.pageSize);
  }
}
