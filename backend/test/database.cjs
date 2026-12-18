const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { PrismaClient } = require('@prisma/client');
const { demoDatabaseUrl } = require('../dist/config');
const { createApp } = require('../dist/main');

async function testDatabase(t) {
  assert.equal(process.env.NODE_ENV, 'test', '请指定隔离测试环境');
  const target = new URL(demoDatabaseUrl());
  const schema = 'catalog_' + randomUUID().replaceAll('-', '');
  const admin = new PrismaClient({ datasourceUrl: target.href });
  target.searchParams.set('schema', schema);
  process.env.DATABASE_URL = target.href;
  const db = new PrismaClient({ datasourceUrl: target.href });
  let app;
  const folder = path.resolve(__dirname, '../../.local/tmp');
  fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
  const uploads = fs.mkdtempSync(path.join(folder, 'shop-'));
  process.env.UPLOAD_DIR = uploads;
  process.env.TENANT_ID = 'local';
  delete process.env.WECHAT_APP_ID;
  delete process.env.WECHAT_APP_SECRET;
  t.after(async () => {
    try {
      await app?.close();
    } finally {
      await db.$disconnect();
      try {
        await admin.$executeRawUnsafe('DROP SCHEMA IF EXISTS "' + schema + '" CASCADE');
      } finally {
        await admin.$disconnect();
        assert(
          !fs
            .readdirSync(uploads, { recursive: true })
            .some((file) => file.split(path.sep).includes('.git'))
        );
        fs.rmSync(uploads, { recursive: true });
      }
    }
  });
  const cli = path.join(
    path.dirname(require.resolve('prisma/package.json')),
    require('prisma/package.json').bin.prisma
  );
  execFileSync(process.execPath, [cli, 'migrate', 'deploy'], { stdio: 'inherit' });
  async function restart(port = 0, assetsDirectory) {
    await app?.close();
    app = await createApp(assetsDirectory);
    await app.listen(port, '127.0.0.1');
    return app.getUrl();
  }
  return {
    db,
    restart,
    stop: () => app.close(),
    origin: await restart(),
    service: (type) => app.get(type),
  };
}
module.exports = { testDatabase };
