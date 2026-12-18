import 'reflect-metadata';
import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Module,
  ValidationPipe,
} from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import type { Response } from 'express';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { JwtModule } from '@nestjs/jwt';
import { Prisma } from '@prisma/client';
import {
  AdminGuard,
  AuthService,
  DevLoginController,
  SessionGuard,
  WechatController,
} from './auth';
import { BuyerController } from './buyer';
import {
  DistributionController,
  DistributorAdminController,
  DevReferralController,
} from './distribution';
import { AdminOrdersController, OrdersController } from './orders.controller';
import { OrdersService } from './orders.service';
import { TradeService } from './trade.service';
import { AfterSalesService } from './after-sales.service';
import { OrderJobs } from './order-jobs';
import { ReportsController, ReportsService } from './reports';
import {
  AdminAfterSalesController,
  AfterSalesController,
  FulfillmentController,
  MockFundsController,
  TradeController,
} from './trade.controller';
import { AdminController } from './admin.controller';
import { AdminService } from './admin.service';
import { FileController, Images, mockDirectory } from './files';
import { CatalogController } from './catalog.controller';
import { CatalogService } from './catalog.service';
import { listenOptions, ShopConfig } from './config';
import { PrismaService } from './prisma.service';

@Module({})
class AppModule {}

@Catch()
class ApiErrors implements ExceptionFilter {
  catch(error: unknown, host: ArgumentsHost) {
    const response = host.switchToHttp().getResponse<Response>();
    const requestId = randomUUID();
    let status = 500;
    let message = '服务内部错误';
    if (error instanceof HttpException) {
      status = error.getStatus();
      const body = error.getResponse();
      const detail = typeof body === 'object' && 'message' in body ? body.message : error.message;
      message = Array.isArray(detail) ? detail.join(', ') : String(detail);
    } else if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025') {
      status = 404;
      message = '记录不存在';
    } else if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      ['P2002', 'P2003', 'P2034'].includes(error.code)
    ) {
      status = 409;
      message = { P2002: '编码已存在', P2003: '关联记录冲突', P2034: '并发修改冲突，请刷新' }[
        error.code
      ]!;
    } else {
      console.error(requestId, error instanceof Error ? error.message : 'Unknown error');
    }
    response.status(status).json({ code: HttpStatus[status], message, requestId });
  }
}

export async function createApp() {
  const shop = new ShopConfig();
  const app = await NestFactory.create<NestExpressApplication>(
    {
      module: AppModule,
      imports: [
        JwtModule.register({
          secret: shop.secret,
          signOptions: { algorithm: 'HS256', expiresIn: '1h' },
          verifyOptions: { algorithms: ['HS256'] },
        }),
      ],
      controllers: [
        CatalogController,
        BuyerController,
        AdminController,
        WechatController,
        FileController,
        OrdersController,
        AdminOrdersController,
        DistributionController,
        DistributorAdminController,
        TradeController,
        FulfillmentController,
        AfterSalesController,
        AdminAfterSalesController,
        ReportsController,
        ...(shop.development
          ? [DevLoginController, DevReferralController, MockFundsController]
          : []),
      ],
      providers: [
        PrismaService,
        CatalogService,
        AdminService,
        OrdersService,
        TradeService,
        AfterSalesService,
        ReportsService,
        OrderJobs,
        AuthService,
        Images,
        SessionGuard,
        AdminGuard,
        { provide: ShopConfig, useValue: shop },
      ],
    },
    {
      abortOnError: false,
      logger: ['warn', 'error'],
    }
  );
  app.setGlobalPrefix('api/v1');
  app.useGlobalPipes(
    new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true })
  );
  app.useGlobalFilters(new ApiErrors());
  for (const folder of ['avatar', 'catalog', 'comment']) {
    app.useStaticAssets(join(shop.uploads, folder), {
      prefix: '/uploads/' + folder + '/',
      index: false,
    });
  }
  app.useStaticAssets(mockDirectory, {
    prefix: '/assets/mock/',
    index: false,
  });
  const config = new DocumentBuilder()
    .setTitle('极简电商 · 本地商城')
    .addBearerAuth()
    .setDescription(
      '价格单位为分，图片路径相对于本站。' +
        (shop.development
          ? ' 开发登录可选 buyer-a、buyer-b 或 manager，复制 accessToken 到 Authorize 即可调试。'
          : '')
    )
    .setVersion('1')
    .build();
  SwaggerModule.setup('docs', app, SwaggerModule.createDocument(app, config));
  return app;
}

async function start() {
  const { port, host } = listenOptions();
  const app = await createApp();
  app.enableShutdownHooks();
  try {
    await app.listen(port, host);
    console.info('商城接口已启动', await app.getUrl(), 'Swagger /docs');
  } catch (error) {
    await app.close();
    throw error;
  }
}

if (require.main === module) {
  start().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : '启动失败');
    process.exitCode = 1;
  });
}
