const fs = require('fs');
const path = require('path');

const repoRoot = path.resolve(__dirname, '..', '..');
const defaultTenantPath = path.join(repoRoot, 'tenants', 'default', 'tenant.config.js');
const tenantName = process.argv[2];

if (!tenantName) {
  console.error(
    '[validate-tenant-config] missing tenant name, usage: npm run tenant:validate -- <tenant>'
  );
  process.exit(1);
}

// 校验可下发的公开字段。未知的嵌套配置也必须在写入 runtime.js 前报错。
const publicFields = {
  app: ['name', 'description', 'permissionDesc'],
  api: ['origin', 'tenant', 'mode'],
  wechat: ['appId', 'projectName', 'projectDescription'],
  assets: ['cdnBase', 'defaultGoodsDescImages'],
  afterService: ['returnAddress', 'reasonList'],
  customerService: ['phone', 'serviceTimeDuration', 'showOnlineChat'],
  features: ['distributor', 'invoice', 'pickup'],
  invoice: ['notice', 'taxCodeNotice'],
  logistics: ['companies'],
  order: ['shipping'],
};

function isPlainObject(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function deepMerge(base, override) {
  const result = { ...base };
  Object.keys(override || {}).forEach((key) => {
    const baseValue = result[key];
    const overrideValue = override[key];
    if (isPlainObject(baseValue) && isPlainObject(overrideValue)) {
      result[key] = deepMerge(baseValue, overrideValue);
      return;
    }
    result[key] = overrideValue;
  });
  return result;
}

function fail(message) {
  console.error(`[validate-tenant-config] ${message}`);
  process.exit(1);
}

function assertObject(value, fieldPath) {
  if (!isPlainObject(value)) {
    fail(`${fieldPath} must be an object`);
  }
}

function assertString(value, fieldPath) {
  if (typeof value !== 'string') {
    fail(`${fieldPath} must be a string`);
  }
}

function assertBoolean(value, fieldPath) {
  if (typeof value !== 'boolean') {
    fail(`${fieldPath} must be a boolean`);
  }
}

function assertNumber(value, fieldPath) {
  if (typeof value !== 'number' || Number.isNaN(value)) {
    fail(`${fieldPath} must be a number`);
  }
}

function checkFields(value, keys, label) {
  assertObject(value, label);
  for (const key of Object.keys(value)) {
    if (!keys.includes(key)) fail(label + ' contains unsupported field: ' + key);
  }
}

function validateFields(config, label) {
  checkFields(config, Object.keys(publicFields), label);
  for (const [key, value] of Object.entries(config))
    checkFields(value, publicFields[key], label + '.' + key);
}

function validateLogisticsCompanies(companies, label) {
  if (!Array.isArray(companies)) {
    fail(`${label} must be an array`);
  }
  companies.forEach((company, index) => {
    checkFields(company, ['name', 'code', 'phone'], `${label}[${index}]`);
    assertString(company.name, `${label}[${index}].name`);
    assertString(company.code, `${label}[${index}].code`);
    assertString(company.phone, `${label}[${index}].phone`);
  });
}

function validateStringList(value, label) {
  if (!Array.isArray(value)) {
    fail(`${label} must be an array`);
  }
  value.forEach((item, index) => {
    assertString(item, `${label}[${index}]`);
  });
}

function validateReasonList(value, label) {
  if (!Array.isArray(value)) {
    fail(`${label} must be an array`);
  }
  value.forEach((item, index) => {
    checkFields(item, ['id', 'desc'], `${label}[${index}]`);
    assertNumber(item.id, `${label}[${index}].id`);
    assertString(item.desc, `${label}[${index}].desc`);
  });
}

function validateTenantConfig(config, label) {
  assertObject(config, label);

  assertObject(config.app, `${label}.app`);
  assertString(config.app.name, `${label}.app.name`);
  assertString(config.app.description, `${label}.app.description`);
  assertString(config.app.permissionDesc, `${label}.app.permissionDesc`);

  assertObject(config.wechat, `${label}.wechat`);
  assertString(config.wechat.appId, `${label}.wechat.appId`);
  assertString(config.wechat.projectName, `${label}.wechat.projectName`);
  assertString(config.wechat.projectDescription, `${label}.wechat.projectDescription`);

  assertObject(config.assets, `${label}.assets`);
  assertString(config.assets.cdnBase, `${label}.assets.cdnBase`);
  validateStringList(
    config.assets.defaultGoodsDescImages,
    `${label}.assets.defaultGoodsDescImages`
  );

  assertObject(config.afterService, `${label}.afterService`);
  checkFields(
    config.afterService.returnAddress,
    ['name', 'phone', 'address'],
    `${label}.afterService.returnAddress`
  );
  assertString(config.afterService.returnAddress.name, `${label}.afterService.returnAddress.name`);
  assertString(
    config.afterService.returnAddress.phone,
    `${label}.afterService.returnAddress.phone`
  );
  assertString(
    config.afterService.returnAddress.address,
    `${label}.afterService.returnAddress.address`
  );
  validateReasonList(config.afterService.reasonList, `${label}.afterService.reasonList`);

  assertObject(config.customerService, `${label}.customerService`);
  assertString(config.customerService.phone, `${label}.customerService.phone`);
  assertString(
    config.customerService.serviceTimeDuration,
    `${label}.customerService.serviceTimeDuration`
  );
  assertBoolean(config.customerService.showOnlineChat, `${label}.customerService.showOnlineChat`);

  assertObject(config.features, `${label}.features`);
  assertBoolean(config.features.distributor, `${label}.features.distributor`);
  assertBoolean(config.features.invoice, `${label}.features.invoice`);
  assertBoolean(config.features.pickup, `${label}.features.pickup`);

  assertObject(config.invoice, `${label}.invoice`);
  validateStringList(config.invoice.notice, `${label}.invoice.notice`);
  validateStringList(config.invoice.taxCodeNotice, `${label}.invoice.taxCodeNotice`);

  assertObject(config.logistics, `${label}.logistics`);
  validateLogisticsCompanies(config.logistics.companies, `${label}.logistics.companies`);

  assertObject(config.order, `${label}.order`);
  checkFields(
    config.order.shipping,
    ['defaultFee', 'freeShippingThreshold'],
    `${label}.order.shipping`
  );
  assertNumber(config.order.shipping.defaultFee, `${label}.order.shipping.defaultFee`);
  assertNumber(
    config.order.shipping.freeShippingThreshold,
    `${label}.order.shipping.freeShippingThreshold`
  );

  const { api, wechat } = config;
  assertObject(api, 'api');
  assertString(api.origin, 'api.origin');
  assertString(api.tenant, 'api.tenant');
  if (!api.tenant.trim() || api.tenant !== api.tenant.trim()) fail('invalid api.tenant');
  if (!['wechat', 'development'].includes(api.mode)) fail('invalid api.mode');
  if (!/^https?:\/\/[\w.-]+(?::\d{1,5})?\/?$/.test(api.origin)) fail('invalid api.origin');
  let site;
  try {
    site = new URL(api.origin);
  } catch (error) {
    fail('invalid api.origin: ' + error.message);
  }
  if (
    !site.hostname ||
    site.port === '0' ||
    site.hostname.split('.').some((part) => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(part))
  )
    fail('invalid api.origin');
  const tourist = wechat.appId === 'touristappid';
  if (!tourist && !/^wx[0-9a-f]{16}$/i.test(wechat.appId)) fail('invalid wechat.appId');
  if (tenantName !== 'example' && /^wx0{16}$/i.test(wechat.appId))
    fail('replace example wechat.appId');
  if (api.mode === 'wechat' && (tourist || site.protocol !== 'https:'))
    fail('wechat requires HTTPS and a WeChat AppID');
  if (tenantName === 'local' && api.mode === 'development' && !tourist)
    fail('local demo requires touristappid');
}

if (!/^[a-zA-Z0-9_-]+$/.test(tenantName)) fail('invalid tenant directory');
if (!fs.existsSync(defaultTenantPath)) {
  fail(`default tenant config not found: ${defaultTenantPath}`);
}

const defaultTenantConfig = require(defaultTenantPath);
validateFields(defaultTenantConfig, 'tenants/default/tenant.config.js');

let targetConfig = defaultTenantConfig;
let targetLabel = 'tenants/default/tenant.config.js';

if (tenantName !== 'default') {
  const tenantPath = path.join(repoRoot, 'tenants', tenantName, 'tenant.config.js');
  if (!fs.existsSync(tenantPath)) {
    fail(`tenant config not found: ${tenantPath}`);
  }
  const tenantOverrideConfig = require(tenantPath);
  validateFields(tenantOverrideConfig, `tenants/${tenantName}/tenant.config.js`);
  targetConfig = deepMerge(defaultTenantConfig, tenantOverrideConfig);
  targetLabel = `tenants/${tenantName}/tenant.config.js (merged)`;
}

validateTenantConfig(targetConfig, targetLabel);
module.exports = targetConfig;
if (require.main === module)
  process.stdout.write('[validate-tenant-config] ok: ' + tenantName + '\n');
