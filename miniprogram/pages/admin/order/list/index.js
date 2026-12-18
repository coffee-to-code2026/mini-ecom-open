import { fetchAdminOrders, transferProofUrl, reviewTransfer } from '../../services/orderMgr';
import { config } from '../../../../config/index';
import { getOrderStatusDesc } from '../../../../utils/orderHelper';
import { formatTime } from '../../../../utils/util';
import Toast from 'tdesign-miniprogram/toast/index';

const STATUS_TABS = [
  { key: 'ALL', text: '全部' },
  ...(!config.useMock ? [{ key: 'PENDING_REVIEW', text: '待核款' }] : []),
  { key: 'PENDING_DELIVERY', text: '待发货' },
  { key: 'PENDING_RECEIPT', text: '待收货' },
];

const formatOperatorTime = (timestamp) => {
  if (!timestamp) return '';
  return formatTime(timestamp, 'YYYY-MM-DD HH:mm');
};

Page({
  data: {
    statusTabs: STATUS_TABS,
    currentStatus: 'ALL',
    keyword: '',
    orderList: [],
    loading: false,
    finished: false,
    page: 1,
    pageSize: 20,
    backRefresh: false,
    proofOrder: '',
    proofUrl: '',
    proofReady: false,
    reviewing: false,
  },

  onLoad() {
    this.init();
  },

  onShow() {
    if (!this.data.backRefresh) return;
    this.setData({ backRefresh: false }, () => this.refresh());
  },

  onPullDownRefresh() {
    this.refresh();
  },

  onReachBottom() {
    if (this.data.loading || this.data.finished) return;
    this.loadOrders(false);
  },

  init() {
    this.setData({
      orderList: [],
      page: 1,
      finished: false,
      loading: true,
    });
    this.loadOrders(true);
  },

  async refresh() {
    this.setData({
      orderList: [],
      page: 1,
      finished: false,
    });
    try {
      await this.loadOrders(true);
    } finally {
      wx.stopPullDownRefresh();
    }
  },

  async loadOrders(reset) {
    if (reset) this.clearProof();
    const request = {};
    this.listRequest = request;
    const { page, pageSize, currentStatus, keyword } = this.data;
    try {
      this.setData({ loading: true });
      const res = await fetchAdminOrders({
        page,
        pageSize,
        status: currentStatus,
        keyword,
      });
      const { list, total } = res;
      if (request !== this.listRequest) return;

      const mapped = (list || []).map((order) => {
        const goodsList = order.goodsList || [];
        const goodsCount = goodsList.length;
        const firstTitle = goodsCount > 0 ? goodsList[0].title : '';
        const goodsBrief =
          goodsCount > 1 ? `${firstTitle} 等${goodsCount}件` : firstTitle || '无商品';
        const totalPayAmount = order.orderSummary ? order.orderSummary.totalPayAmount : '';
        const totalSalePrice = order.orderSummary ? order.orderSummary.totalSalePrice : '';
        const deliveryFee = order.orderSummary ? order.orderSummary.deliveryFee : '';
        const deliveryTypeText = Number(order.deliveryType) === 2 ? '门店自提' : '快递配送';
        const isPickup = Number(order.deliveryType) === 2;
        const logistics = order.logistics || {};
        const operatorName = logistics.operator || '';
        const operatorTime = formatOperatorTime(logistics.updatedAt);
        let actionText = '';
        let actionDisabled = false;
        let actionMode = 'ship';

        if (order.status === 'PENDING_REVIEW') {
          actionText = '查看付款截图';
          actionMode = 'review';
        } else if (isPickup) {
          if (order.status === 'PENDING_DELIVERY') {
            actionText = '确认提货';
            actionMode = 'pickup';
          } else {
            actionText = '已提货';
            actionDisabled = true;
          }
        } else if (order.status === 'PENDING_DELIVERY') {
          actionText = '发货';
          actionMode = 'ship';
        } else {
          actionText = '修改物流';
          actionMode = 'update';
        }

        if (
          order.status === 'PENDING_DELIVERY' &&
          [10, 20, 30, 40, 70].includes(order.afterSale?.status)
        ) {
          actionDisabled = true;
          actionText = '退款处理中';
        }
        return {
          ...order,
          goodsBrief,
          totalPayAmount,
          totalSalePrice,
          deliveryFee,
          deliveryTypeText,
          statusDesc: getOrderStatusDesc(order.status, order.deliveryType),
          logistics,
          operatorName,
          operatorTime,
          actionText,
          actionDisabled,
          actionMode,
        };
      });

      const nextList = reset ? mapped : this.data.orderList.concat(mapped);
      this.setData({
        orderList: nextList,
        loading: false,
        finished: mapped.length < pageSize || pageSize * page >= total,
        page: page + 1,
      });
    } catch (err) {
      if (request !== this.listRequest) return;
      console.error(err);
      this.setData({ loading: false });
      Toast({ context: this, selector: '#t-toast', message: err.message || '加载失败' });
    }
  },

  onStatusTabTap(e) {
    const { key } = e.currentTarget.dataset;
    this.setData({ currentStatus: key }, () => this.init());
  },

  onKeywordChange(e) {
    this.setData({ keyword: e.detail.value });
  },

  onSearch() {
    this.init();
  },

  onShipTap(e) {
    const { id, mode } = e.currentTarget.dataset;
    if (mode === 'review') return this.openProof(id);
    wx.navigateTo({ url: `/pages/admin/order/ship/index?orderId=${id}&mode=${mode}` });
  },

  clearProof() {
    this.proofRequest = null;
    if (this.data.proofUrl) wx.revokeBufferURL(this.data.proofUrl);
    this.setData({ proofOrder: '', proofUrl: '', proofReady: false });
  },

  onUnload() {
    this.listRequest = null;
    this.clearProof();
  },

  async openProof(id) {
    if (this.data.reviewing) return;
    const order = this.data.orderList.find((row) => row._id === id);
    if (!order?.transferImageId) return;
    this.clearProof();
    const request = {};
    this.proofRequest = request;
    this.setData({ proofOrder: id });
    try {
      const url = await transferProofUrl(order.transferImageId);
      if (request !== this.proofRequest) return wx.revokeBufferURL(url);
      this.setData({ proofUrl: url });
    } catch (error) {
      if (request !== this.proofRequest) return;
      this.clearProof();
      wx.showToast({ title: error.message || '截图加载失败，请重试', icon: 'none' });
    }
  },

  onProofLoad(e) {
    if (e.currentTarget.dataset.url === this.data.proofUrl) this.setData({ proofReady: true });
  },

  onProofError(e) {
    if (e.currentTarget.dataset.url !== this.data.proofUrl) return;
    this.clearProof();
    wx.showToast({ title: '截图无法显示，请重新查看', icon: 'none' });
  },

  previewProof() {
    wx.previewImage({ urls: [this.data.proofUrl], current: this.data.proofUrl });
  },

  async onReviewTap(e) {
    const { id, received } = e.currentTarget.dataset;
    if (!this.data.proofReady || id !== this.data.proofOrder || this.data.reviewing) return;
    const order = this.data.orderList.find((row) => row._id === id);
    if (order?.status !== 'PENDING_REVIEW') return;
    this.setData({ reviewing: true });
    try {
      const { confirm } = await wx.showModal({
        title: received ? '确认已足额到账？' : '确认未到账并关闭订单？',
        content:
          '订单 ' +
          order.orderNo +
          '，应收 ¥' +
          order.totalPayAmount +
          '。' +
          (received
            ? '请以收款账户实际入账为准。确认后可发货或提货。'
            : '关单将释放库存。少付、多付或到账延迟时，请先联系买家核实。'),
        confirmText: received ? '确认到账' : '确认关单',
        cancelText: '再核实',
      });
      if (!confirm || this.data.proofOrder !== id) return;
      await reviewTransfer(id, received);
      await this.refresh();
      wx.showToast({ title: received ? '已确认到账' : '订单已关闭', icon: 'success' });
    } catch (error) {
      wx.showToast({ title: error.message || '核款失败，请刷新核实', icon: 'none' });
      if (error.status === 409 || error.code === 'NETWORK_ERROR') await this.refresh();
    } finally {
      this.setData({ reviewing: false });
    }
  },
});
