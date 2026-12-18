import {
  Body,
  ConflictException,
  Controller,
  Get,
  Param,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiProperty,
  ApiPropertyOptional,
  ApiTags,
  PickType,
} from '@nestjs/swagger';
import { IsIn, IsString, IsUUID, Matches, MaxLength } from 'class-validator';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { AdminQuery } from './admin.dto';
import { AdminGuard, CurrentUser, Profile, SessionGuard } from './auth';
import { CatalogService } from './catalog.service';
import { ShopConfig } from './config';
import { PrismaService } from './prisma.service';

const statuses = ['PENDING', 'APPROVED', 'REJECTED'];
const application = {
  id: true,
  nickName: true,
  avatarUrl: true,
  distributorStatus: true,
  applicationId: true,
  appliedAt: true,
  reviewedAt: true,
  rejectReason: true,
} satisfies Prisma.UserInfoSelect;
const mine = { ...application, referrerId: true, referrerAt: true };

function normalized<T extends { distributorStatus: string }>(row: T) {
  const status = row.distributorStatus.toUpperCase();
  return { ...row, distributorStatus: status === 'NONE' ? 'none' : status };
}

export const approvedDistributor = { equals: 'APPROVED', mode: 'insensitive' } as const;

class ApplicationBody {}

class Referral {
  @ApiProperty()
  @IsString()
  @Matches(/\S/)
  referrerId!: string;
}

class DistributorQuery extends PickType(AdminQuery, ['keyword', 'page', 'pageSize']) {
  @ApiPropertyOptional({ enum: ['ALL', ...statuses] })
  @IsIn(['ALL', ...statuses])
  status = 'ALL';
}

class Review {
  @ApiProperty()
  @IsUUID()
  applicationId!: string;

  @ApiProperty({ enum: ['APPROVED', 'REJECTED'] })
  @IsIn(['APPROVED', 'REJECTED'])
  status!: string;

  @ApiPropertyOptional()
  @IsString()
  @MaxLength(500)
  reason = '';
}

@ApiTags('分销')
@ApiBearerAuth()
@UseGuards(SessionGuard)
@Controller('distribution')
export class DistributionController {
  constructor(private db: PrismaService) {}

  @Get('me')
  async detail(@CurrentUser() user: Profile) {
    return normalized(
      await this.db.userInfo.findUniqueOrThrow({ where: { id: user.id }, select: mine })
    );
  }

  @Post('apply')
  apply(@CurrentUser() user: Profile, @Body() _body: ApplicationBody) {
    return this.db.forUser(user.id, async (tx) => {
      const where = { id: user.id };
      const current = normalized(await tx.userInfo.findUniqueOrThrow({ where, select: mine }));
      if (['PENDING', 'APPROVED'].includes(current.distributorStatus)) return current;
      if (!['none', 'REJECTED'].includes(current.distributorStatus))
        throw new ConflictException('分销状态异常');
      return tx.userInfo.update({
        where,
        data: {
          distributorStatus: 'PENDING',
          applicationId: randomUUID(),
          appliedAt: new Date(),
          reviewedAt: null,
          rejectReason: null,
        },
        select: mine,
      });
    });
  }
}

@ApiTags('开发推荐关系')
@ApiBearerAuth()
@UseGuards(SessionGuard)
@Controller('distribution')
export class DevReferralController {
  constructor(private db: PrismaService, private config: ShopConfig) {}

  @Put('referrer')
  setReferrer(@CurrentUser() user: Profile, @Body() { referrerId }: Referral) {
    if (user.id === referrerId) throw new ConflictException('不能推荐自己');
    return this.db.forUser(user.id, async (tx) => {
      const referrer = await tx.userInfo.findUniqueOrThrow({
        where: { id: referrerId, tenant: this.config.tenant },
        select: { distributorStatus: true },
      });
      if (normalized(referrer).distributorStatus !== 'APPROVED')
        throw new ConflictException('推荐人尚未通过审核');
      const row = await tx.userInfo.update({
        where: { id: user.id },
        data: { referrerId, referrerAt: new Date() },
        select: mine,
      });
      return normalized(row);
    });
  }
}

@ApiTags('店长分销审核')
@ApiBearerAuth()
@UseGuards(SessionGuard, AdminGuard)
@Controller('admin/distributors')
export class DistributorAdminController {
  constructor(
    private db: PrismaService,
    private config: ShopConfig,
    private catalog: CatalogService
  ) {}

  @Get()
  async list(@Query() { page, pageSize, keyword, status }: DistributorQuery) {
    const where: Prisma.UserInfoWhereInput = {
      tenant: this.config.tenant,
      distributorStatus: { in: status === 'ALL' ? statuses : [status], mode: 'insensitive' },
    };
    if (keyword?.trim())
      where.nickName = {
        contains: this.catalog.escapeLikePattern(keyword.trim()),
        mode: 'insensitive',
      };
    const [total, rows] = await this.db.$transaction(
      [
        this.db.userInfo.count({ where }),
        this.db.userInfo.findMany({
          where,
          select: application,
          orderBy: [{ appliedAt: { sort: 'desc', nulls: 'last' } }, { id: 'asc' }],
          skip: (page - 1) * pageSize,
          take: pageSize,
        }),
      ],
      { isolationLevel: 'RepeatableRead' }
    );
    return { items: rows.map(normalized), total, page, pageSize };
  }

  @Post(':id/review')
  review(@Param('id') id: string, @Body() body: Review) {
    return this.db.forUser(id, async (tx) => {
      const where = { id, tenant: this.config.tenant };
      const current = normalized(
        await tx.userInfo.findUniqueOrThrow({ where, select: application })
      );
      if (current.distributorStatus !== 'PENDING' || current.applicationId !== body.applicationId)
        throw new ConflictException('申请已处理或已更新，请刷新');
      return tx.userInfo.update({
        where,
        data: {
          distributorStatus: body.status,
          reviewedAt: new Date(),
          rejectReason: body.status === 'REJECTED' ? body.reason.trim() || '审核拒绝' : null,
        },
        select: application,
      });
    });
  }
}
