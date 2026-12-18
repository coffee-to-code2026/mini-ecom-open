const { spawnSync } = require('node:child_process');
const { resolve } = require('node:path');

// 只为项目专用 Unix socket 构造连接，避免继承当前终端中其他项目的数据库。
const task = process.argv[2] ?? 'start';
const tasks = [
  'start',
  'migrate',
  'seed',
  'test:catalog',
  'test:shop',
  'test:orders',
  'test:trade',
  'test:pages',
  'test:go',
];
if (!tasks.includes(task)) {
  throw new Error('本地命令支持 ' + tasks.join('、'));
}
const testing = task.startsWith('test:');
const url = new URL('postgresql://mini_ecom@localhost:55432/');
url.pathname = testing ? 'mini_ecom_test' : 'mini_ecom_dev';
url.searchParams.set('host', resolve(__dirname, '../../.local/project-resources/dev'));

const child = spawnSync(process.execPath, [process.env.npm_execpath, 'run', task], {
  stdio: 'inherit',
  env: {
    ...process.env,
    NODE_ENV: testing ? 'test' : 'development',
    TENANT_ID: 'local',
    UPLOAD_DIR: resolve(__dirname, '../../.local/project-resources/dev/uploads'),
    DATABASE_URL: url.href,
    HOST: '127.0.0.1',
  },
});
if (child.error) throw child.error;
process.exitCode = child.status ?? 1;
