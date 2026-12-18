const fs = require('fs');
const path = require('path');

const miniprogramRoot = path.resolve(__dirname, '..');
const repoRoot = path.resolve(miniprogramRoot, '..');
const tenantName = process.argv[2];
const runtimeConfig = require('./validate-tenant-config');

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

function writeJson(filePath, value) {
  fs.writeFileSync(filePath, `${JSON.stringify(value, null, 2)}\n`);
}

function writeModule(filePath, value) {
  fs.writeFileSync(filePath, `module.exports = ${JSON.stringify(value, null, 2)};\n`);
}

const readDemoData = require('./demo-data');

function pickRuntimeConfig(value) {
  return {
    demoData: value.demoData,
    app: value.app,
    api: value.demoData ? undefined : value.api,
    wechat: value.wechat,
    assets: value.assets,
    afterService: value.afterService,
    customerService: value.customerService,
    features: value.features,
    invoice: value.invoice,
    logistics: value.logistics,
    order: value.demoData ? value.order : undefined,
  };
}

if (tenantName === 'local' && runtimeConfig.api.mode === 'development') {
  runtimeConfig.demoData = readDemoData();
  runtimeConfig.app.name += ' · 离线体验';
  runtimeConfig.customerService.showOnlineChat = false;
  runtimeConfig.customerService.phone = '';
  runtimeConfig.logistics.companies.forEach((company) => {
    company.phone = '';
  });
}

const appTemplatePath = path.join(miniprogramRoot, 'app.template.json');
const appOutputPath = path.join(miniprogramRoot, 'app.json');
const sitemapTemplatePath = path.join(miniprogramRoot, 'sitemap.template.json');
const sitemapOutputPath = path.join(miniprogramRoot, 'sitemap.json');
const runtimeConfigOutputPath = path.join(miniprogramRoot, 'config', 'runtime.js');
const projectTemplatePath = path.join(repoRoot, 'project.config.template.json');
const projectOutputPath = path.join(repoRoot, 'project.config.json');
const appConfig = readJson(appTemplatePath);
const sitemapConfig = readJson(sitemapTemplatePath);
const projectConfig = readJson(projectTemplatePath);
projectConfig.setting.urlCheck = runtimeConfig.api.mode === 'wechat';

const appName = runtimeConfig.app && runtimeConfig.app.name;
const permissionDesc = runtimeConfig.app && runtimeConfig.app.permissionDesc;
const appDescription = (runtimeConfig.app && runtimeConfig.app.description) || appName;
const wechatAppId = runtimeConfig.wechat && runtimeConfig.wechat.appId;
const wechatProjectName =
  (runtimeConfig.wechat && runtimeConfig.wechat.projectName) || appName || 'retail-oss';
const wechatProjectDescription =
  (runtimeConfig.wechat && runtimeConfig.wechat.projectDescription) || appDescription;

if (appName) {
  appConfig.window = appConfig.window || {};
  appConfig.window.navigationBarTitleText = appName;
}

if (permissionDesc) {
  appConfig.permission = appConfig.permission || {};
  appConfig.permission['scope.userLocation'] = appConfig.permission['scope.userLocation'] || {};
  appConfig.permission['scope.userLocation'].desc = permissionDesc;
}

if (appDescription) {
  sitemapConfig.desc = appDescription;
}

if (wechatAppId) {
  projectConfig.appid = wechatAppId;
}

if (wechatProjectName) {
  projectConfig.projectname = wechatProjectName;
}

if (wechatProjectDescription) {
  projectConfig.description = wechatProjectDescription;
}

writeJson(appOutputPath, appConfig);
writeJson(sitemapOutputPath, sitemapConfig);
writeJson(projectOutputPath, projectConfig);
writeModule(runtimeConfigOutputPath, pickRuntimeConfig(runtimeConfig));
process.stdout.write(
  `[sync-tenant-static] synced runtime files for tenant: ${tenantName} (${appName || 'default'})` +
    '\n'
);
