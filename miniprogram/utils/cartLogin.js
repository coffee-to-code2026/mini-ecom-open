import Dialog from 'tdesign-miniprogram/dialog/index';
import { dispatchLogin } from '../services/common/login';
import { returningUser } from '../services/platform';

export async function cartUser() {
  try {
    const user = await returningUser();
    if (user?._openid) return user;
    try {
      await Dialog.confirm({
        title: '您尚未登录',
        content: '登录后即可将商品加入购物车',
        confirmBtn: '立即登录',
        cancelBtn: '暂不登录',
      });
    } catch {
      return;
    }
    wx.showLoading({ title: '正在登录...', mask: true });
    try {
      return await dispatchLogin();
    } finally {
      wx.hideLoading();
    }
  } catch (error) {
    if (error.code !== 'SESSION_CHANGED') {
      wx.showToast({ title: error.message || '登录失败，请重试', icon: 'none' });
    }
  }
}
