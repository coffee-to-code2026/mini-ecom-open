import { config, runtimeConfig } from '../config/index';
import { localStorage } from './offline/state';
import { createConsumer } from './api/catalog';
import { createClient } from './api/index';
import { createCatalogCache } from './catalogCache';

const settings = runtimeConfig.api;
const cache = new Map();
export const demo = config.useMock ? require('./offline/index').demo : null;
let directory = demo ? null : createCatalogCache(settings, wx);
export const api = demo
  ? null
  : createClient({
      ...settings,
      wechatAppId: settings.mode === 'wechat' ? runtimeConfig.wechat.appId : undefined,
      onProfile: saveProfile,
      onSessionClear: () => cache.clear(),
      onCatalogChange: () => directory.clear(),
      onSiteChange(site) {
        directory.clear();
        directory = createCatalogCache(site, wx);
      },
    });
export function catalogResource(kind, query, fetch) {
  return demo ? { refresh: fetch } : directory.resource(kind, query, fetch);
}
export const catalog = demo ? null : createConsumer(settings.origin, api.imageUrl);
export const accounts = ['buyer-a', 'buyer-b', 'manager'];
const accountKey =
  config.development && 'shop:' + settings.origin + ':' + settings.tenant + ':account';
let account = accountKey && wx.getStorageSync(accountKey);
if (!accounts.includes(account)) account = accounts[0];

// 页面间传值只在当前身份的进程内有效。离线演示沿用自己的持久快照。
export const storage = demo
  ? localStorage
  : {
      getStorageSync: (key) => cache.get(key),
      setStorageSync: (key, value) => cache.set(key, value),
      removeStorageSync: (key) => cache.delete(key),
    };

export function currentAccount() {
  return config.development ? account : '';
}

export function logout() {
  if (demo) return localStorage.removeStorageSync('userInfo');
  api.logout();
}

export function selectAccount(next) {
  if (!config.development || !accounts.includes(next)) throw new Error('无效开发账号');
  wx.setStorageSync(accountKey, next);
  logout();
  account = next;
}

export function saveProfile(user) {
  const profile = demo
    ? user
    : { ...user, _id: user.id, _openid: user.id, avatarUrl: api.imageUrl(user.avatarUrl) };
  storage.setStorageSync('userInfo', profile);
  return profile;
}

export async function returningUser() {
  if (!demo) await api.resume();
  return storage.getStorageSync('userInfo');
}

export async function shop({ explicitLogin = false } = {}) {
  if (api.hasSession()) {
    await api.resume();
  } else if (api.signedOut() && !explicitLogin) {
    wx.switchTab({ url: '/pages/usercenter/index' });
    wx.showToast({ title: '请先登录', icon: 'none' });
    throw Object.assign(new Error('请先登录'), { code: 'UNAUTHORIZED', status: 401 });
  } else {
    await api.login(config.development ? account : undefined);
  }
  return api;
}

export function imagePath(url) {
  return demo ? url : api.imagePath(url);
}

export async function requestPayment({ orderId, amount }) {
  if (!config.simulatedPayment) throw new Error('微信支付尚未接入');
  const { confirm } = await wx.showModal({
    title: '模拟支付',
    content: '订单金额 ¥' + amount + '，仅供本地体验，不会扣款。',
    confirmText: '确认支付',
    cancelText: '暂不支付',
  });
  if (!confirm) {
    const canceled = new Error('已取消模拟支付');
    canceled.errMsg = 'requestPayment:fail cancel';
    throw canceled;
  }
  if (demo) return demo.run('confirmPayment', { orderId });
  const client = await shop();
  try {
    await client.payOrder(orderId);
  } catch (error) {
    if (error.code !== 'NETWORK_ERROR') throw error;
    const check = await client.payment(orderId);
    if (!check.consistent || !check.payment) throw error;
  }
}
