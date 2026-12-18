import { Controller, Get, Param, Query } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';
import {
  CategoryDto,
  CommentPageDto,
  CommentSummaryDto,
  CommentsQueryDto,
  GoodsDetailDto,
  GoodsPageDto,
  GoodsQueryDto,
  HomeResponseDto,
  StoreDto,
} from './catalog.dto';
import { CatalogService } from './catalog.service';

@ApiTags('catalog')
@Controller()
export class CatalogController {
  constructor(private readonly catalog: CatalogService) {}

  @Get('home')
  @ApiOperation({ summary: '读取最新首页配置' })
  @ApiOkResponse({ type: HomeResponseDto })
  getHome(): Promise<HomeResponseDto> {
    return this.catalog.getHome();
  }

  @Get('categories')
  @ApiOperation({ summary: '读取两级分类' })
  @ApiOkResponse({ type: CategoryDto, isArray: true })
  getCategories(): Promise<CategoryDto[]> {
    return this.catalog.getCategories();
  }

  @Get('goods')
  @ApiOperation({ summary: '查询商品或按推荐 ID 顺序读取' })
  @ApiOkResponse({ type: GoodsPageDto })
  getGoods(@Query() query: GoodsQueryDto): Promise<GoodsPageDto> {
    if (query.ids !== undefined) {
      return this.catalog.listRecommendedGoods(query);
    }
    return this.catalog.listGoods(query);
  }

  @Get('goods/:id')
  @ApiOperation({ summary: '读取商品、规格和 SKU' })
  @ApiParam({ name: 'id' })
  @ApiOkResponse({ type: GoodsDetailDto })
  getGoodsDetail(@Param('id') id: string): Promise<GoodsDetailDto> {
    return this.catalog.getGoodsDetail(id);
  }

  @Get('goods/:id/comments')
  @ApiOperation({ summary: '读取商品评价' })
  @ApiParam({ name: 'id' })
  @ApiOkResponse({ type: CommentPageDto })
  getComments(@Param('id') id: string, @Query() query: CommentsQueryDto): Promise<CommentPageDto> {
    return this.catalog.listComments(id, query);
  }

  @Get('goods/:id/comments/summary')
  @ApiOperation({ summary: '读取商品评价统计' })
  @ApiParam({ name: 'id' })
  @ApiOkResponse({ type: CommentSummaryDto })
  getCommentSummary(@Param('id') id: string): Promise<CommentSummaryDto> {
    return this.catalog.getCommentSummary(id);
  }

  @Get('stores')
  @ApiOperation({ summary: '读取启用门店' })
  @ApiOkResponse({ type: StoreDto, isArray: true })
  getStores(): Promise<StoreDto[]> {
    return this.catalog.listStores();
  }
}
