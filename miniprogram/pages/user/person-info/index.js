import { storage, logout } from '../../../services/platform';
import { config } from '../../../config/index';
import { updateUserInfo } from '../../../services/usercenter/fetchUsercenter';
import { uploadFile } from '../../../services/common/upload';
import Toast from 'tdesign-miniprogram/toast/index';

Page({
  data: {
    personInfo: {
      avatarUrl: '',
      nickName: '',
      gender: 0,
      phoneNumber: '',
    },
    genderMap: ['不展示', '男', '女'],
    showUnbindConfirm: false,
    pickerOptions: [
      { name: '不展示', code: '0' },
      { name: '男', code: '1' },
      { name: '女', code: '2' },
    ],
    typeVisible: false,
    offline: config.useMock,
    development: config.development,
  },

  onShow() {
    this.loadPersonData();
  },

  loadPersonData() {
    // 从本地缓存同步最新数据 (已经在 usercenter/index 中更新过)
    const userInfo = storage.getStorageSync('userInfo') || {};
    this.setData({
      personInfo: userInfo,
    });
  },

  // 1. 处理头像选择 (微信开放能力)
  async handleChooseAvatar(e) {
    if (config.useMock) {
      Toast({
        context: this,
        selector: '#t-toast',
        message: '离线体验暂不支持修改头像',
      });
      return;
    }
    const { avatarUrl } = e.detail;

    if (!avatarUrl) {
      console.error('onChooseAvatar: No avatarUrl returned');
      return;
    }

    const { personInfo } = this.data;
    if (!personInfo || !personInfo._openid) {
      Toast({ context: this, selector: '#t-toast', message: '用户信息缺失，无法上传' });
      return;
    }

    try {
      wx.showLoading({ title: '上传中...', mask: true });
      const uploaded = await uploadFile('avatar', avatarUrl);
      const saved = await updateUserInfo({ avatarUrl: uploaded.fileID });
      this.setData({ personInfo: saved });

      wx.hideLoading();
      Toast({ context: this, selector: '#t-toast', message: '头像修改成功', theme: 'success' });
    } catch (err) {
      console.error('onChooseAvatar failed:', err);
      wx.hideLoading();
      Toast({
        context: this,
        selector: '#t-toast',
        message: '头像上传失败: ' + (err.errMsg || err.message || '请重试'),
      });
    }
  },

  // 2. 处理昵称编辑 (跳转到 name-edit 页面，那里应该处理 input type="nickname")
  handleCellClick({ currentTarget }) {
    const { dataset } = currentTarget;
    const { nickName } = this.data.personInfo;

    switch (dataset.type) {
      case 'gender':
        this.setData({ typeVisible: true });
        break;
      case 'name':
        wx.navigateTo({
          url: `/pages/user/name-edit/index?name=${nickName || ''}`,
        });
        break;
      default:
        break;
    }
  },

  handleFilterPopupClose() {
    this.setData({ typeVisible: false });
  },

  async handleFilterConfirm(e) {
    this.setData({ typeVisible: false });
    try {
      const saved = await updateUserInfo({ gender: Number(e.detail.value) });
      this.setData({ personInfo: saved });
    } catch (error) {
      wx.showToast({ title: error.message, icon: 'none' });
    }
  },

  handleLogout() {
    if (config.development) {
      wx.switchTab({ url: '/pages/usercenter/index' });
      return;
    }
    wx.showModal({
      title: '提示',
      content: '确定要退出登录吗？',
      success: (res) => {
        if (res.confirm) {
          logout();
          wx.navigateBack();
        }
      },
    });
  },
});
