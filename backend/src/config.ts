import { randomBytes } from 'node:crypto';
import { isAbsolute, resolve } from 'node:path';

export function databaseUrl(): string {
  const value = process.env.DATABASE_URL;
  if (
    !value ||
    !URL.canParse(value) ||
    !['postgresql:', 'postgres:'].includes(new URL(value).protocol)
  ) {
    throw new Error('DATABASE_URL 必须为有效的 PostgreSQL 地址');
  }
  return value;
}

export function demoDatabaseUrl(allowTestSchema = false): string {
  const value = databaseUrl();
  const url = new URL(value);
  const environment = process.env.NODE_ENV;
  const schema = url.searchParams.get('schema');
  if (
    allowTestSchema &&
    environment === 'test' &&
    schema &&
    /^(catalog|shop)_[a-f0-9]{32}$/.test(schema) &&
    url.searchParams.getAll('schema').length === 1
  ) {
    url.searchParams.delete('schema');
  }
  const expected = environment === 'test' ? '/mini_ecom_test' : '/mini_ecom_dev';
  const socket = resolve(__dirname, '../../.local/project-resources/dev');
  const native =
    url.hostname === 'localhost' &&
    url.port === '55432' &&
    url.searchParams.get('host') === socket &&
    url.searchParams.size === 1;
  const compose = url.hostname === 'db' && url.port === '5432' && !url.search;
  if (
    (environment !== 'development' && environment !== 'test') ||
    url.pathname !== expected ||
    (!native && !compose)
  ) {
    throw new Error('演示数据仅可写入当前项目的开发库或测试库，请检查 NODE_ENV 与 DATABASE_URL');
  }
  return value;
}

function shippingCents(name: string, defaultValue: number) {
  const value = process.env[name];
  if (value === undefined) return defaultValue;
  if (!/^[0-9]+$/.test(value) || Number(value) > 2_147_483_647) {
    throw new Error(name + ' 必须是 0 至 2147483647 的整数分');
  }
  return Number(value);
}

export class ShopConfig {
  readonly shippingFeeCents = shippingCents('SHIPPING_FEE_CENTS', 1000);
  readonly freeShippingThresholdCents = shippingCents('FREE_SHIPPING_THRESHOLD_CENTS', 9900);
  readonly development = ['development', 'test'].includes(process.env.NODE_ENV ?? '');
  readonly tenant: string;
  readonly secret: string;
  readonly uploads: string;

  constructor() {
    if (this.development) demoDatabaseUrl(true);
    else databaseUrl();
    const { TENANT_ID, JWT_SECRET, UPLOAD_DIR } = process.env;
    this.tenant = TENANT_ID?.trim() || (this.development ? 'local' : '');
    this.secret = this.development ? randomBytes(32).toString('hex') : JWT_SECRET ?? '';
    this.uploads =
      UPLOAD_DIR ||
      (this.development ? resolve(__dirname, '../../.local/project-resources/dev/uploads') : '');
    if (!this.tenant || Buffer.byteLength(this.secret.trim()) < 32 || !isAbsolute(this.uploads)) {
      throw new Error('请配置 TENANT_ID、至少 32 字节的 JWT_SECRET 和绝对路径 UPLOAD_DIR');
    }
  }
}

export function listenOptions() {
  const port = process.env.PORT ?? '3100';
  if (!/^[0-9]+$/.test(port) || Number(port) < 1 || Number(port) > 65535) {
    throw new Error('PORT 必须是 1 至 65535 的整数');
  }
  const host = process.env.HOST ?? '127.0.0.1';
  return { port: Number(port), host };
}
