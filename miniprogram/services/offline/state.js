import { runtimeConfig } from '../../config/index';

const prefix = 'mini-ecom-open:local:v1:';
const snapshotKey = prefix + 'store';
let state;

export function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function initialState() {
  const user = {
    _id: 'demo-admin',
    _openid: 'local-user',
    role: 'admin',
    nickName: '体验店长',
    avatarUrl: '/assets/mock/avatar-1.png',
    phoneNumber: '13800000000',
    gender: 0,
  };
  const address = {
    _id: 'demo-address',
    _openid: user._openid,
    name: '体验用户',
    phone: user.phoneNumber,
    provinceName: '广东省',
    cityName: '深圳市',
    districtName: '南山区',
    provinceCode: '440000',
    cityCode: '440300',
    districtCode: '440305',
    detailAddress: '演示商城体验店',
    fullAddress: '广东省深圳市南山区演示商城体验店',
    isDefault: true,
    isValid: true,
    addressTag: '家',
    createdAt: Date.now(),
  };
  const applicant = {
    _id: 'demo-distributor',
    _openid: 'local-applicant',
    nickName: '演示分销员',
    avatarUrl: '/assets/mock/avatar-2.png',
    distributorStatus: 'PENDING',
    distributorApplyAt: Date.now(),
  };
  return {
    ...clone(runtimeConfig.demoData),
    user_info: [user, applicant],
    address: [address],
    sequence: 0,
    cart: [],
    order: [],
    'after-service': [],
  };
}

export const localStorage = {
  getStorageSync: (key) => wx.getStorageSync(prefix + key),
  setStorageSync: (key, value) => wx.setStorageSync(prefix + key, value),
  removeStorageSync: (key) => wx.removeStorageSync(prefix + key),
};

export function read() {
  return state;
}

export function commit(draft) {
  // 先持久化，再切换内存快照。存储写入失败时仍能继续读取原数据。
  wx.setStorageSync(snapshotKey, draft);
  state = draft;
}

export function startDemo() {
  state = wx.getStorageSync(snapshotKey) || initialState();
  localStorage.setStorageSync('userInfo', state.user_info[0]);
}
