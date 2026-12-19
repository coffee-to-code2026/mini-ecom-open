import updateManager from './utils/updateManager';
import { config } from './config/index';
import { startDemo } from './services/offline/state';
import { dispatchLogin } from './services/common/login';
import { returningUser } from './services/platform';
import './services/common/upload';
import './services/order/logistics';
import './utils/orderHelper';
import './utils/uploadHelper';
import './utils/util';

function resumeLogin() {
  returningUser().catch((error) => {
    if (error.code !== 'SESSION_CHANGED') console.warn('恢复微信登录失败', error.message);
  });
}

App({
  onLaunch() {
    if (config.useMock) return startDemo();
    if (!config.development) return resumeLogin();
    dispatchLogin().catch((error) => {
      console.error('开发登录失败', error);
      wx.showToast({ title: '登录失败，请检查本地服务', icon: 'none' });
    });
  },
  onShow() {
    if (!config.simulatedPayment) {
      resumeLogin();
      updateManager();
    }
  },
});
