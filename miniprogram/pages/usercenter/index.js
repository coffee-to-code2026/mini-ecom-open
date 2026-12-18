import { storage, accounts, currentAccount, selectAccount } from '../../services/platform';
import { fetchOrderTagInfos, fetchUserInfo } from '../../services/usercenter/fetchUsercenter';
import { dispatchLogin } from '../../services/common/login';
import { applyDistributor, setReferrer } from '../../services/usercenter/qrcode';
import { OrderStatus } from '../../services/order/orderConfig';
import { runtimeConfig, config } from '../../config/index';
import Toast from 'tdesign-miniprogram/toast/index';

function buildMenuData() {
  const firstGroup = [];
  if (runtimeConfig.features.distributor) {
    firstGroup.push({
      title: config.useMock ? '我的二维码' : '分销申请',
      tit: '',
      url: '',
      type: 'qrcode',
    });
  }
  firstGroup.push({
    title: '收货地址',
    tit: '',
    url: '',
    type: 'address',
  });

  const secondGroup = [
    {
      title: '帮助中心',
      tit: '',
      url: '',
      type: 'help-center',
    },
  ];

  if (runtimeConfig.customerService.phone || runtimeConfig.customerService.showOnlineChat) {
    secondGroup.push({
      title: '客服热线',
      tit: '',
      url: '',
      type: 'service',
      icon: 'service',
    });
  }

  return [firstGroup, secondGroup].filter((group) => group.length > 0);
}

const orderTagInfos = [
  {
    title: '待付款',
    iconName: 'wallet',
    orderNum: 0,
    orderStatus: OrderStatus.PENDING_PAYMENT,
  },
  {
    title: '待发货',
    iconName: 'deliver',
    orderNum: 0,
    orderStatus: OrderStatus.PENDING_DELIVERY,
  },
  {
    title: '待收货',
    iconName: 'package',
    orderNum: 0,
    orderStatus: OrderStatus.PENDING_RECEIPT,
  },
  {
    title: '待评价',
    iconName: 'comment',
    orderNum: 0,
    orderStatus: OrderStatus.COMPLETE,
  },
  {
    title: '退款/售后',
    iconName: 'exchang',
    orderNum: 0,
    orderStatus: 'AFTER_SERVICE',
  },
];

const getDefaultData = () => ({
  isAdmin: false,
  account: currentAccount(),
  showMakePhone: false,
  userInfo: {
    avatarUrl: '',
    nickName: '点击登录',
    phoneNumber: '',
  },
  menuData: buildMenuData(),
  orderTagInfos,
  customerServiceInfo: {
    servicePhone: runtimeConfig.customerService.phone,
    serviceTimeDuration: runtimeConfig.customerService.serviceTimeDuration,
  },
  currAuthStep: 1,
  showKefu: runtimeConfig.customerService.showOnlineChat,
  tenantFeatures: runtimeConfig.features,
  versionNo: 'v1.0.0',
});

const ONE = 1; // 未登录
const TWO = 2; // 已登录，未授权用户信息
const THREE = 3; // 已登录，已授权

Page({
  data: getDefaultData(),

  onLoad() {
    this.getLocalVersionInfo();
  },

  onShow() {
    this.getTabBar().init();
    // 每次进入页面都检查登录状态
    this.loadLoginStatus();
  },
  onPullDownRefresh() {
    this.handlePullDownRefresh();
  },

  async handlePullDownRefresh() {
    try {
      await this.loadLoginStatus();
    } finally {
      wx.stopPullDownRefresh();
    }
  },

  init() {
    return this.loadLoginStatus();
  },

  async loadLoginStatus() {
    try {
      const userInfo = await fetchUserInfo();
      if (!userInfo._openid) {
        this.setData(getDefaultData());
        return;
      }
      this.setData({
        userInfo,
        account: currentAccount(),
        isAdmin: userInfo.role === 'admin',
        currAuthStep: userInfo.phoneNumber ? THREE : TWO,
      });
      const counts = await fetchOrderTagInfos();
      this.setData({ orderTagInfos: counts });
    } catch (error) {
      if (error.code === 'SESSION_CHANGED') return;
      this.setData({ isAdmin: false });
      wx.showToast({ title: error.message || '加载失败，请下拉重试', icon: 'none' });
    }
  },

  switchAccount() {
    wx.showActionSheet({
      itemList: ['买家甲 · buyer-a', '买家乙 · buyer-b', '店长 · manager'],
      success: ({ tapIndex }) => {
        selectAccount(accounts[tapIndex]);
        wx.reLaunch({ url: '/pages/usercenter/index' });
      },
    });
  },

  editReferrer() {
    wx.showModal({
      title: '设置推荐人',
      editable: true,
      placeholderText: '已通过审核的分销员 ID',
      success: async ({ confirm, content }) => {
        if (!confirm || !content.trim()) return;
        try {
          await setReferrer(content.trim());
          wx.showToast({ title: '推荐人已设置' });
        } catch (error) {
          wx.showToast({ title: error.message, icon: 'none' });
        }
      },
    });
  },

  // 用户卡片点击统一入口
  handleUserCardClick() {
    const { currAuthStep } = this.data;

    if (currAuthStep === ONE) {
      // 状态一：未登录，执行登录
      this.executeLogin();
    } else {
      // 状态二/三：已登录，统一跳转到个人信息页进行完善/修改
      wx.navigateTo({ url: '/pages/user/person-info/index' });
    }
  },

  // 执行登录流程
  async executeLogin() {
    wx.showLoading({ title: '正在登录...' });
    try {
      const userData = await dispatchLogin();
      storage.setStorageSync('userInfo', userData);
      await this.init();
    } catch (err) {
      Toast({ context: this, selector: '#t-toast', message: `登录调用失败: ${err.message}` });
    } finally {
      wx.hideLoading();
    }
  },

  handleCellClick({ currentTarget }) {
    const { type } = currentTarget.dataset;

    switch (type) {
      case 'qrcode': {
        this.handleGenerateQRCode();
        break;
      }
      case 'address': {
        wx.navigateTo({ url: '/pages/user/address/list/index' });
        break;
      }

      case 'service': {
        this.handleOpenMakePhone();
        break;
      }
      case 'help-center': {
        Toast({
          context: this,
          selector: '#t-toast',
          message: '你点击了帮助中心',
          icon: '',
          duration: 1000,
        });
        break;
      }
      case 'point': {
        Toast({
          context: this,
          selector: '#t-toast',
          message: '你点击了积分菜单',
          icon: '',
          duration: 1000,
        });
        break;
      }
      case 'coupon': {
        wx.navigateTo({ url: '/pages/coupon/coupon-list/index' });
        break;
      }
      default: {
        Toast({
          context: this,
          selector: '#t-toast',
          message: '未知跳转',
          icon: '',
          duration: 1000,
        });
        break;
      }
    }
  },

  async handleGenerateQRCode() {
    if (!this.data.tenantFeatures.distributor) {
      Toast({ context: this, selector: '#t-toast', message: '当前版本未开启分销二维码' });
      return;
    }

    const { userInfo } = this.data;
    if (!userInfo || !userInfo.nickName) {
      Toast({ context: this, selector: '#t-toast', message: '请先登录' });
      return;
    }

    try {
      const result = await applyDistributor();
      if (result.distributorStatus === 'APPROVED') {
        wx.showModal({
          title: '分销审核已通过',
          content: '微信推广码尚未接入。分销员 ID 为 ' + result.id,
          confirmText: '复制 ID',
          success: ({ confirm }) => {
            if (confirm) wx.setClipboardData({ data: result.id });
          },
        });
      } else wx.showToast({ title: result.message || '已提交申请，等待店长审核', icon: 'none' });
    } catch (error) {
      wx.showToast({ title: error.message, icon: 'none' });
    }
  },

  handleOrderNav(e) {
    const orderStatus = e.detail.orderStatus;

    if (orderStatus === 'AFTER_SERVICE') {
      wx.navigateTo({ url: '/pages/order/after-service-list/index' });
    } else {
      wx.navigateTo({ url: `/pages/order/order-list/index?currentStatus=${orderStatus}` });
    }
  },

  handleAllOrderNav() {
    wx.navigateTo({ url: '/pages/order/order-list/index' });
  },

  handleOpenMakePhone() {
    if (!this.data.customerServiceInfo.servicePhone && !this.data.showKefu) {
      Toast({ context: this, selector: '#t-toast', message: '当前版本未配置客服入口' });
      return;
    }
    this.setData({ showMakePhone: true });
  },

  handleCloseMakePhone() {
    this.setData({ showMakePhone: false });
  },

  handleCall() {
    if (!this.data.customerServiceInfo.servicePhone) {
      Toast({ context: this, selector: '#t-toast', message: '当前版本未配置客服电话' });
      return;
    }
    wx.makePhoneCall({
      phoneNumber: this.data.customerServiceInfo.servicePhone,
    });
  },

  getLocalVersionInfo() {
    const versionInfo = wx.getAccountInfoSync();
    // Default to 'develop' if envVersion is not available (rare)
    const { version, envVersion = 'develop' } = versionInfo.miniProgram;
    this.setData({
      versionNo: envVersion === 'release' ? version : envVersion,
    });
  },
});
