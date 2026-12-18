import {
  BadGatewayException,
  CanActivate,
  Controller,
  createParamDecorator,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  Post,
  Body,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ApiProperty, ApiTags } from '@nestjs/swagger';
import { IsIn, IsString, Matches } from 'class-validator';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import type { Request } from 'express';
import { PrismaService } from './prisma.service';
import { ShopConfig } from './config';

export const userFields = {
  id: true,
  nickName: true,
  gender: true,
  avatarUrl: true,
  phoneNumber: true,
  role: true,
  distributorStatus: true,
} satisfies Prisma.UserInfoSelect;
export type Profile = Prisma.UserInfoGetPayload<{ select: typeof userFields }>;
type UserRequest = Request & { user: Profile };
export const CurrentUser = createParamDecorator(
  (_data: unknown, context: ExecutionContext) =>
    context.switchToHttp().getRequest<UserRequest>().user
);

@Injectable()
export class AuthService {
  constructor(private db: PrismaService, private jwt: JwtService, private config: ShopConfig) {}

  async login(identity: string, role = 'buyer', nickName?: string) {
    const { tenant } = this.config;
    const user = await this.db.userInfo.upsert({
      where: { tenant_identity: { tenant, identity } },
      create: { tenant, identity, role, nickName },
      update: { identity },
      select: userFields,
    });
    const accessToken = this.jwt.sign({ tenant }, { subject: user.id, jwtid: randomUUID() });
    return { accessToken, tenant, user };
  }

  async authenticate(header?: string) {
    const token = /^Bearer (\S+)$/i.exec(header ?? '')?.[1];
    if (!token) throw new UnauthorizedException('请登录');
    let claims: { tenant: string; sub: string; exp: number };
    try {
      claims = this.jwt.verify(token);
    } catch {
      throw new UnauthorizedException('登录已失效');
    }
    if (
      claims.tenant !== this.config.tenant ||
      !Number.isInteger(claims.exp) ||
      typeof claims.sub !== 'string'
    ) {
      throw new UnauthorizedException('登录已失效');
    }
    const user = await this.db.userInfo.findUnique({
      where: { id: claims.sub, tenant: this.config.tenant },
      select: userFields,
    });
    if (!user) throw new UnauthorizedException('用户不存在');
    return user;
  }
}

@Injectable()
export class SessionGuard implements CanActivate {
  constructor(private auth: AuthService) {}

  async canActivate(context: ExecutionContext) {
    const req = context.switchToHttp().getRequest<UserRequest>();
    req.user = await this.auth.authenticate(req.headers.authorization);
    return true;
  }
}

@Injectable()
export class AdminGuard implements CanActivate {
  canActivate(context: ExecutionContext) {
    const { user } = context.switchToHttp().getRequest<UserRequest>();
    if (user.role !== 'admin') throw new ForbiddenException('需要店长权限');
    return true;
  }
}

const accounts = { 'buyer-a': '买家甲', 'buyer-b': '买家乙', manager: '店长' };
class DevLogin {
  @ApiProperty({ enum: Object.keys(accounts), example: 'buyer-a' })
  @IsIn(Object.keys(accounts))
  account!: keyof typeof accounts;
}

@ApiTags('开发登录')
@Controller('auth')
export class DevLoginController {
  constructor(private auth: AuthService) {}

  @Post('dev-login')
  login(@Body() { account }: DevLogin) {
    return this.auth.login(
      'dev:' + account,
      account === 'manager' ? 'admin' : 'buyer',
      accounts[account]
    );
  }
}

class WechatLogin {
  @ApiProperty({ description: 'wx.login 临时码' })
  @IsString()
  @Matches(/\S/)
  code!: string;
}

@ApiTags('微信登录')
@Controller('auth')
export class WechatController {
  constructor(private auth: AuthService) {}

  @Post('wechat')
  async login(@Body() body: WechatLogin) {
    const { WECHAT_APP_ID: appid, WECHAT_APP_SECRET: secret } = process.env;
    if (!appid || !secret) throw new ServiceUnavailableException('微信登录未配置');
    const url = new URL('https://api.weixin.qq.com/sns/jscode2session');
    url.search = new URLSearchParams({
      appid,
      secret,
      js_code: body.code,
      grant_type: 'authorization_code',
    }).toString();
    let result: { openid?: string; errcode?: number };
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(8000), redirect: 'error' });
      if (!response.ok) throw new BadGatewayException('微信登录服务返回 HTTP ' + response.status);
      result = await response.json();
    } catch (error) {
      if (error instanceof BadGatewayException) throw error;
      throw new BadGatewayException('微信登录服务请求失败', { cause: error });
    }
    if (result?.errcode === 40029 || result?.errcode === 40163) {
      throw new UnauthorizedException('微信登录码无效或已使用');
    }
    if (result?.errcode || !result?.openid || typeof result.openid !== 'string') {
      throw new BadGatewayException('微信登录服务返回异常，错误码 ' + (result?.errcode ?? '未知'));
    }
    return this.auth.login('wx:' + appid + ':' + result.openid);
  }
}
