import { Body, Controller, Get, Param, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { AdminGuard, CurrentUser, Profile, SessionGuard } from './auth';
import { AdminOrderQuery, OrderQuery, SubmitOrder } from './orders.dto';
import { OrdersService } from './orders.service';

@ApiTags('买家订单')
@ApiBearerAuth()
@UseGuards(SessionGuard)
@Controller('orders')
export class OrdersController {
  constructor(private orders: OrdersService) {}

  @Post()
  create(@CurrentUser() user: Profile, @Body() body: SubmitOrder) {
    return this.orders.create(user.id, body);
  }

  @Get()
  list(@CurrentUser() user: Profile, @Query() query: OrderQuery) {
    return this.orders.list(query, user.id);
  }

  @Get('counts')
  counts(@CurrentUser() user: Profile) {
    return this.orders.counts(user.id);
  }

  @Get('shipping')
  shipping() {
    return this.orders.shipping();
  }

  @Get(':id')
  detail(@CurrentUser() user: Profile, @Param('id') id: string) {
    return this.orders.detail(id, user.id);
  }
}

@ApiTags('店长订单')
@ApiBearerAuth()
@UseGuards(SessionGuard, AdminGuard)
@Controller('admin/orders')
export class AdminOrdersController {
  constructor(private orders: OrdersService) {}

  @Get()
  list(@Query() query: AdminOrderQuery) {
    return this.orders.list(query);
  }

  @Get(':id')
  detail(@Param('id') id: string) {
    return this.orders.detail(id);
  }
}
