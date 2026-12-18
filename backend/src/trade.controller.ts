import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  Param,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { AfterSalesService } from './after-sales.service';
import { AdminGuard, CurrentUser, Profile, SessionGuard } from './auth';
import {
  Cancellation,
  Claim,
  CommentBatch,
  EmptyAction,
  Logistics,
  PaymentInput,
  ReceiveReturn,
  RefundInput,
  Remark,
  ReviewClaim,
  SaleQuery,
  TransferProof,
  TransferReview,
} from './trade.dto';
import { TradeService } from './trade.service';

@ApiTags('买家交易')
@ApiBearerAuth()
@UseGuards(SessionGuard)
@Controller('orders')
export class TradeController {
  constructor(private trade: TradeService) {}

  @Get(':id/payment')
  payment(@Param('id') id: string, @CurrentUser() user: Profile) {
    return this.trade.payment(id, user.id);
  }

  @Get(':id/transfer-code')
  @Header('Cache-Control', 'private, no-store')
  transferCode(@Param('id') id: string, @CurrentUser() user: Profile) {
    return this.trade.transferCode(id, user);
  }

  @Post(':id/transfer')
  submitTransfer(
    @Param('id') id: string,
    @CurrentUser() user: Profile,
    @Body() body: TransferProof
  ) {
    return this.trade.submitTransfer(id, user, body.imageId);
  }

  @Post(':id/cancel')
  cancel(@Param('id') id: string, @CurrentUser() user: Profile, @Body() body: Cancellation) {
    return this.trade.cancel(id, user.id, body.reason);
  }

  @Post(':id/confirm')
  confirm(@Param('id') id: string, @CurrentUser() user: Profile, @Body() _body: EmptyAction) {
    return this.trade.confirm(id, user.id);
  }

  @Delete(':id')
  remove(@Param('id') id: string, @CurrentUser() user: Profile) {
    return this.trade.remove(id, user.id);
  }

  @Post(':id/comments')
  comment(@Param('id') id: string, @CurrentUser() user: Profile, @Body() body: CommentBatch) {
    return this.trade.comment(id, user, body);
  }
}

@ApiTags('店长履约')
@ApiBearerAuth()
@UseGuards(SessionGuard, AdminGuard)
@Controller('admin/orders')
export class FulfillmentController {
  constructor(private trade: TradeService) {}

  @Post(':id/review-transfer')
  reviewTransfer(
    @Param('id') id: string,
    @CurrentUser() user: Profile,
    @Body() body: TransferReview
  ) {
    return this.trade.reviewTransfer(id, user, body.received);
  }

  @Post(':id/ship')
  ship(@Param('id') id: string, @CurrentUser() user: Profile, @Body() body: Logistics) {
    return this.trade.fulfill(id, user, 'ship', body);
  }

  @Post(':id/pickup')
  pickup(@Param('id') id: string, @CurrentUser() user: Profile, @Body() body: Remark) {
    return this.trade.fulfill(id, user, 'pickup', body);
  }

  @Put(':id/logistics')
  update(@Param('id') id: string, @CurrentUser() user: Profile, @Body() body: Logistics) {
    return this.trade.fulfill(id, user, 'edit', body);
  }
}

@ApiTags('买家售后')
@ApiBearerAuth()
@UseGuards(SessionGuard)
@Controller('after-sales')
export class AfterSalesController {
  constructor(private sales: AfterSalesService) {}

  @Get()
  list(@CurrentUser() user: Profile, @Query() query: SaleQuery) {
    return this.sales.list(query, user.id);
  }

  @Get(':id')
  detail(@CurrentUser() user: Profile, @Param('id') id: string) {
    return this.sales.detail(id, user.id);
  }

  @Post()
  apply(@CurrentUser() user: Profile, @Body() body: Claim) {
    return this.sales.apply(user, body);
  }

  @Post(':id/revoke')
  revoke(@Param('id') id: string, @CurrentUser() user: Profile, @Body() _body: EmptyAction) {
    return this.sales.close(id, user, 'REVOKE');
  }

  @Put(':id/logistics')
  logistics(@Param('id') id: string, @CurrentUser() user: Profile, @Body() body: Logistics) {
    return this.sales.logistics(id, user, body);
  }
}

@ApiTags('店长售后')
@ApiBearerAuth()
@UseGuards(SessionGuard, AdminGuard)
@Controller('admin/after-sales')
export class AdminAfterSalesController {
  constructor(private sales: AfterSalesService) {}

  @Get()
  list(@Query() query: SaleQuery) {
    return this.sales.list(query);
  }

  @Get(':id')
  detail(@Param('id') id: string) {
    return this.sales.detail(id);
  }

  @Post(':id/review')
  review(@Param('id') id: string, @CurrentUser() user: Profile, @Body() body: ReviewClaim) {
    return this.sales.review(id, user, body);
  }

  @Post(':id/receive')
  receive(@Param('id') id: string, @CurrentUser() user: Profile, @Body() body: ReceiveReturn) {
    return this.sales.receive(id, user, body);
  }

  @Post(':id/close')
  close(@Param('id') id: string, @CurrentUser() user: Profile, @Body() body: Remark) {
    return this.sales.close(id, user, 'CLOSE', body.remark);
  }
}

@ApiTags('本地模拟资金')
@ApiBearerAuth()
@UseGuards(SessionGuard)
@Controller()
export class MockFundsController {
  constructor(private sales: AfterSalesService, private trade: TradeService) {}

  @Post('orders/:id/mock-pay')
  pay(@Param('id') id: string, @CurrentUser() user: Profile, @Body() body: PaymentInput) {
    return this.trade.pay(id, user.id, body.confirm);
  }

  @Post('admin/after-sales/:id/mock-refund')
  @UseGuards(AdminGuard)
  refund(@Param('id') id: string, @CurrentUser() user: Profile, @Body() body: RefundInput) {
    return this.sales.refund(id, user, body);
  }
}
