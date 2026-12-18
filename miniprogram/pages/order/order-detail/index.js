import { requestPayment } from '../../../services/platform';
import { formatTime } from '../../../utils/util';
import { OrderStatus } from '../../../services/order/orderConfig';
import Toast from 'tdesign-miniprogram/toast/index';
import Dialog from 'tdesign-miniprogram/dialog/index';
import { fetchOrderDetail, cancelOrder, deleteOrder } from '../services/orderDetail';
import {
  getPaymentParams,
  transferCodeUrl,
  uploadTransferProof,
  submitTransfer,
} from '../services/payment';
import { getOrderButtons, getOrderStatusDesc } from '../../../utils/orderHelper';
import { INVOICE_TYPES, TITLE_TYPES, CONTENT_TYPES } from '../services/invoiceConstants';
import { config, runtimeConfig } from '../../../config/index';

Page({
  data: {
    pageLoading: true,
    order: {}, // 订单原始数据
    orderNo: '', // 当前订单短ID
    formatedCreatedAt: '', // 格式化后的创建时间
    orderId: '', // 订单ID，_id
    transferCode: '',
    transferError: '',
    proofPath: '',
    submitting: false,
    canTransfer: false,
  },

  onLoad(query) {
    const orderId = query.orderId || query._id;
    if (!orderId) {
      Toast({
        context: this,
        selector: '#t-toast',
        message: '订单ID缺失',
        icon: 'error-circle',
      });
      wx.navigateBack();
      return;
    }
    this.setData({ orderId });
    this.fetchDetail();
  },

  // 下拉刷新
  handlePullDownRefresh(e) {
    const { callback } = e.detail;
    this.fetchDetail().then(() => callback && callback());
  },

  async fetchDetail() {
    const request = {};
    this.detailRequest = request;
    try {
      this.setData({ pageLoading: true });
      const order = await fetchOrderDetail(this.data.orderId);
      if (this.detailRequest !== request) return;
      this.releaseCode();
      const hasAfterService = (order.goodsList || []).some((g) => g.afterServiceStatus);
      const hasAfterServiceInProgress = (order.goodsList || []).some((g) => {
        const status = Number(g.afterServiceStatus);
        return [10, 20, 30, 40, 70].includes(status);
      });
      order.buttons = getOrderButtons(
        order.status,
        hasAfterService,
        order.isCommented,
        hasAfterServiceInProgress,
        order.manualTransfer
      );
      order.orderId = order._id;
      this.setData({ orderStatusDesc: getOrderStatusDesc(order.status, order.deliveryType) });

      // 如果是待支付状态，计算并设置倒计时
      if (order.status === OrderStatus.PENDING_PAYMENT) {
        const EXPIRE_DURATION = 60 * 60 * 1000; // 1 小时有效期
        const expireTime = order.createdAt + EXPIRE_DURATION;
        const remainingTime = expireTime - Date.now();
        this.setData({ countdownTime: remainingTime > 0 ? remainingTime : 0 });
      } else {
        this.setData({ countdownTime: 0 }); // 其他状态不显示倒计时
      }

      const transferPending = order.manualTransfer && order.status === OrderStatus.PENDING_PAYMENT;
      if (transferPending) order.buttons = [];
      this.setData({
        order: order,
        transferCode: '',
        transferError: '',
        canTransfer: false,
        proofPath: transferPending ? this.data.proofPath : '',
        pageLoading: false,
        formatedCreatedAt: formatTime(order.createdAt, 'YYYY-MM-DD HH:mm'),
        orderNo: order.orderNo || '', // 订单短ID，展示用
        invoiceDesc: this.getInvoiceDescSummary(order.invoiceData),
      });
      if (transferPending && this.data.countdownTime > 0) await this.loadTransferCode(request);
    } catch (e) {
      if (this.detailRequest !== request) return;
      console.error('获取订单详情失败:', e);
      Toast({
        context: this,
        selector: '#t-toast',
        message: '订单加载失败',
        icon: 'error-circle',
      });
      this.setData({ pageLoading: false });
    }
  },

  async loadTransferCode(request) {
    try {
      const url = await transferCodeUrl(this.data.orderId);
      if (request !== this.detailRequest) return wx.revokeBufferURL(url);
      this.setData({ transferCode: url, canTransfer: true });
    } catch (error) {
      if (request !== this.detailRequest) return;
      this.setData({
        transferError: error.message || '收款码加载失败，请下拉刷新',
        canTransfer: error.status !== 403,
      });
    }
  },

  releaseCode() {
    if (this.data.transferCode) wx.revokeBufferURL(this.data.transferCode);
  },

  onUnload() {
    this.unloaded = true;
    this.detailRequest = null;
    this.releaseCode();
  },

  handleCodeError() {
    this.releaseCode();
    this.setData({ transferCode: '', transferError: '收款码无法显示，请联系商家核实' });
  },

  previewTransferImage(e) {
    const { url } = e.currentTarget.dataset;
    wx.previewImage({ urls: [url], current: url });
  },

  async chooseProof() {
    if (this.data.submitting) return;
    try {
      const { tempFiles } = await wx.chooseMedia({
        count: 1,
        mediaType: ['image'],
        sourceType: ['album'],
      });
      const image = tempFiles[0];
      if (image.size > 5 * 1024 * 1024) throw new Error('请选择 5 MiB 以内的付款截图');
      this.proofId = '';
      this.setData({ proofPath: image.tempFilePath });
    } catch (error) {
      if (!error.errMsg?.includes('cancel'))
        wx.showToast({ title: error.message || error.errMsg || '选择失败', icon: 'none' });
    }
  },

  async submitProof() {
    const { orderId, proofPath, submitting, canTransfer } = this.data;
    if (!proofPath || submitting || !canTransfer) return;
    this.setData({ submitting: true });
    try {
      // 上传已成功时沿用原图标识，提交回执丢失也能安全重试。
      if (!this.proofId) this.proofId = await uploadTransferProof(proofPath);
      const result = await submitTransfer(orderId, this.proofId);
      if (this.unloaded) return;
      this.detailRequest = null;
      this.releaseCode();
      this.setData({
        transferCode: '',
        canTransfer: false,
        proofPath: '',
        countdownTime: 0,
        'order.status': result.status,
        orderStatusDesc: getOrderStatusDesc(result.status, result.deliveryType),
      });
      if (result.status === OrderStatus.PENDING_REVIEW) {
        wx.showToast({ title: '截图已提交，等待核款', icon: 'none' });
      }
      await this.fetchDetail();
    } catch (error) {
      if (this.unloaded) return;
      wx.showToast({ title: error.message || '提交失败，请重试', icon: 'none' });
      if (error.status === 409) await this.fetchDetail();
    } finally {
      if (!this.unloaded) this.setData({ submitting: false });
    }
  },

  getDetail() {
    return this.fetchDetail();
  },

  // 倒计时结束后触发
  handleCountdownFinish() {
    Toast({
      context: this,
      selector: '#t-toast',
      message: '支付时间已到，正在核对订单状态',
    });
    this.fetchDetail();
  },

  // 跳转商品详情
  handleGoodsCardTap(e) {
    const { index } = e.currentTarget.dataset;
    const goods = this.data.order.goodsList[index];
    wx.navigateTo({ url: `/pages/goods/details/index?spuId=${goods.spuId}&skuId=${goods.skuId}` });
  },

  // 复制订单号
  handleOrderNumCopy() {
    wx.setClipboardData({
      data: this.data.orderNo || '',
    });
  },

  // 查看发票
  handleInvoiceView() {
    const invoice = this.data.order.invoiceData;
    if (!invoice || invoice.invoiceType === INVOICE_TYPES.NONE) {
      wx.showModal({
        title: '发票信息',
        content: '暂不开发票',
        showCancel: false,
      });
      return;
    }

    const { invoiceType, titleType, buyerName, buyerTaxNo, contentType, email } = invoice;

    const typeStr = invoiceType === INVOICE_TYPES.ELECTRONIC ? '电子普通发票' : '不开发票';
    const titleTypeStr = titleType === TITLE_TYPES.COMPANY ? '公司' : '个人';
    const contentStr = contentType === CONTENT_TYPES.GOODS_CATEGORY ? '商品类别' : '商品明细';

    const infoList = [
      `发票类型：${typeStr}`,
      `抬头类型：${titleTypeStr}`,
      `发票抬头：${buyerName || '-'}`,
    ];

    if (titleType === TITLE_TYPES.COMPANY) {
      infoList.push(`税号：${buyerTaxNo || '-'}`);
    }

    infoList.push(`发票内容：${contentStr}`);
    infoList.push(`电子邮箱：${email || '-'}`);

    Dialog.alert({
      context: this,
      selector: '#t-dialog',
      title: '发票信息',
      content: infoList.join('\n'),
      confirmBtn: '确认',
    });
  },

  getInvoiceDescSummary(invoiceData) {
    if (!invoiceData || invoiceData.invoiceType === INVOICE_TYPES.NONE) {
      return '暂不开发票';
    }
    const title = invoiceData.titleType === TITLE_TYPES.COMPANY ? '公司' : '个人';
    const content =
      invoiceData.contentType === CONTENT_TYPES.GOODS_CATEGORY ? '商品类别' : '商品明细';
    return `电子普通发票 (${content} - ${title})`;
  },

  // 联系客服
  handleContactService() {
    if (!runtimeConfig.customerService.phone) {
      Toast({
        context: this,
        selector: '#t-toast',
        message: '当前版本未配置客服电话',
        icon: 'error-circle',
      });
      return;
    }
    wx.makePhoneCall({
      phoneNumber: runtimeConfig.customerService.phone,
    });
  },

  // 取消订单按钮
  handleCancelOrder() {
    const order = this.data.order;
    wx.showModal({
      title: '取消订单',
      content: order.manualTransfer
        ? '已转账请提交截图，切勿取消。确认尚未转账并取消订单？'
        : '确定要取消此订单吗？',
      success: async (res) => {
        if (res.confirm) {
          try {
            await cancelOrder(order);
            Toast({
              context: this,
              selector: '#t-toast',
              message: '订单已取消',
            });
            this.fetchDetail(); // 重新加载订单详情
          } catch (e) {
            console.error('取消订单失败:', e);
            Toast({
              context: this,
              selector: '#t-toast',
              message: '取消订单失败，请稍后再试',
              icon: 'error-circle',
            });
          }
        }
      },
    });
  },
  // 删除订单按钮
  handleDeleteOrder() {
    const order = this.data.order;
    wx.showModal({
      title: '删除订单',
      content: '确定要删除此订单吗？',
      success: async (res) => {
        if (res.confirm) {
          try {
            await deleteOrder(order);
            Toast({
              context: this,
              selector: '#t-toast',
              message: '订单已取消',
            });

            // 应该跳转到order-list 页面？
            wx.navigateTo({ url: '/pages/order/order-list/index' });
          } catch (e) {
            console.error('取消订单失败:', e);
            Toast({
              context: this,
              selector: '#t-toast',
              message: '取消订单失败，请稍后再试',
              icon: 'error-circle',
            });
          }
        }
      },
    });
  },

  async handlePayOrder() {
    const { order } = this.data;
    if (!order || !order._id) {
      Toast({ context: this, selector: '#t-toast', message: '订单信息错误' });
      return;
    }

    wx.showLoading({ title: '正在拉起支付...' });

    try {
      // 1. 获取支付参数
      const paymentParams = await getPaymentParams({
        orderId: order._id,
      });

      wx.hideLoading();

      // 2. 调用 requestPayment 唤起支付
      if (paymentParams.manualTransfer) return this.fetchDetail();
      await requestPayment({
        ...paymentParams,
      });

      // 3. 支付成功后的处理
      Toast({
        context: this,
        selector: '#t-toast',
        message: config.simulatedPayment ? '模拟支付成功' : '支付成功',
      });
      // 立即刷新订单详情，页面会显示为“待发货”
      this.fetchDetail();
    } catch (err) {
      wx.hideLoading();
      console.error('支付流程失败:', err);
      // 根据错误类型判断是用户取消还是API失败
      if (err.errMsg === 'requestPayment:fail cancel') {
        Toast({ context: this, selector: '#t-toast', message: '您已取消支付' });
      } else {
        Toast({
          context: this,
          selector: '#t-toast',
          message: `支付失败: ${err.message || '请稍后重试'}`,
          icon: 'error-circle',
        });
      }
    }
  },
});
