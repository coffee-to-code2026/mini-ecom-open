const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const repo = path.dirname(root);
const violations = [];
const forbidden =
  /wx\s*\.\s*cloud\b|cloudModels|\.callFunction\s*\(|cloud:\/\/|wxCloudClientSDK|@cloudbase\/|wx-server-sdk|(?:refund)?workflowName|payerOpenId|uploadCloudFunction|cloud(?:functions|base)[/\\]|check-cloudfunctions/i;
const sdk = 'utils/wxCloudClientSDK.umd.js';

function scan(file) {
  const absolute = path.join(root, file);
  file = file.split(path.sep).join('/');
  if (fs.statSync(absolute).isDirectory()) {
    for (const name of fs.readdirSync(absolute)) scan(path.join(file, name));
    return;
  }
  if (!/\.(js|ts|json|wxml|wxs|wxss|map|yml)$/.test(file) || file === sdk) return;
  const source = fs.readFileSync(absolute, 'utf8');
  const found = forbidden.exec(source);
  if (found) violations.push(file + ' 引用 ' + found[0]);
  if (
    (file === 'app.js' || /^(pages|components|custom-tab-bar)\//.test(file)) &&
    !file.includes('/services/') &&
    /wx\s*\.\s*(request|uploadFile)\s*\(/.test(source)
  )
    violations.push(file + ' 页面直接请求，请改用 Service');
}

for (const name of fs.readdirSync(root)) {
  if (!['node_modules', 'scripts', '.eslintrc.js'].includes(name)) scan(name);
}
for (const file of ['app.template.json', 'sitemap.template.json']) {
  if (fs.existsSync(path.join(root, file)))
    violations.push(file + ' 是构建模板，请放在仓库根目录，避免真机编译时被识别为页面');
  scan(path.join('..', file));
}
for (const file of ['project.config.template.json', 'project.config.json']) {
  const project = JSON.parse(fs.readFileSync(path.join(repo, file), 'utf8'));
  const settings = {
    ...project,
    packOptions: {
      ...project.packOptions,
      ignore: project.packOptions.ignore.filter((entry) => entry.value !== sdk),
    },
  };
  if (forbidden.test(JSON.stringify(settings))) violations.push(file + ' 包含云端依赖');
  if ('cloudfunctionRoot' in project || 'cloudfunctionTemplateRoot' in project)
    violations.push(file + ' 仍配置云函数目录');
  for (const [type, value] of [
    ['file', sdk],
    ['folder', 'scripts'],
  ]) {
    if (!project.packOptions.ignore.some((entry) => entry.type === type && entry.value === value))
      violations.push(file + ' 未排除 ' + value);
  }
}
for (const file of [
  'scripts/sync-tenant-static.js',
  'scripts/demo-data.js',
  'scripts/validate-tenant-config.js',
  'scripts/husky-install.js',
  'scripts/run-prettier.js',
  '../data/demo',
  '../.github/workflows/lint.yml',
  '../.github/workflows/release.yml',
  '../tenants/default/tenant.config.js',
  '../tenants/example/tenant.config.js',
  '../backend/package.json',
  '../backend/package-lock.json',
])
  scan(file);
const runtime = require('../config/runtime');
if (runtime.cloud || Boolean(runtime.api) === Boolean(runtime.demoData))
  violations.push('运行配置的数据源错误');
if (violations.length) throw new Error(violations.join('\n'));
process.stdout.write('[check-service-boundary] 主包、分包、生成配置和安装清单通过' + '\n');
