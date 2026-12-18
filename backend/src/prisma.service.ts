import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Prisma, PrismaClient } from '@prisma/client';
import { databaseUrl } from './config';

// 在同一毫秒内发生的连续库存写入也必须使旧编辑版本失效。
export function nextTimestamp(previous: Date) {
  return new Date(Math.max(Date.now(), previous.getTime() + 1));
}

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  constructor() {
    super({ datasourceUrl: databaseUrl() });
  }

  async onModuleInit() {
    await this.$connect();
  }

  async onModuleDestroy() {
    await this.$disconnect();
  }

  // 串行处理同一买家的地址、车行、推荐关系与订单提交。
  forUser<T>(userId: string, work: (tx: Prisma.TransactionClient) => Promise<T>) {
    return this.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM user_info WHERE id = ${userId} FOR NO KEY UPDATE`;
      return work(tx);
    });
  }
}
