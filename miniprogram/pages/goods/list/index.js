import { catalogResource, storage } from '../../../services/platform';
import { fetchGoodsList as fetchGoodsListService } from '../services/fetchGoodsList';
import { addCart } from '../../../services/cart/cart';
import { dispatchLogin } from '../../../services/common/login';
import Toast from 'tdesign-miniprogram/toast/index';
import Dialog from 'tdesign-miniprogram/dialog/index';

const SORT_FIELD = {
  OVERALL: 0,
  PRICE: 1,
};

const SORT_DIRECTION = {
  // 1: desc, 0: asc
  ASC: 'asc',
  DESC: 'desc',
};

const LOAD_STATUS = {
  MORE: 0,
  LOADING: 1,
  NO_MORE: 2,
  ERROR: 3,
};

const initFilters = {
  isOverallSort: true,
  priceSortDirection: '',
};

Page({
  data: {
    keyword: '',
    goodsList: [],
    filter: initFilters,
    hasLoaded: false,
    loadMoreStatus: LOAD_STATUS.MORE,
    loading: true,
    showFilterPopup: false,
    minVal: '',
    maxVal: '',
  },

  pageNum: 1,
  pageSize: 30,
  total: 0,
  categoryId: '',

  onLoad(options) {
    const { categoryId, categoryName } = options;
    this.categoryId = categoryId || '';
    this.setData({ keyword: decodeURIComponent(options.keyword || '') });
    if (categoryName) {
      wx.setNavigationBarTitle({ title: decodeURIComponent(categoryName) });
    }
    this.firstShow = true;
    return this.resetAndFetch();
  },

  onShow() {
    if (this.firstShow) {
      this.firstShow = false;
      return;
    }
    if (!this.data.keyword) return this.fetchGoodsList(true);
  },

  onPullDownRefresh() {
    return this.fetchGoodsList(true, true).finally(() => wx.stopPullDownRefresh());
  },

  searchGoods(e) {
    this.setData({ keyword: e.detail.value.trim() });
    this.resetAndFetch();
  },

  onReachBottom() {
    const { goodsList, loadMoreStatus } = this.data;
    if (this.fetching || loadMoreStatus !== LOAD_STATUS.MORE) return;
    if (goodsList.length >= this.total) {
      this.setData({ loadMoreStatus: LOAD_STATUS.NO_MORE });
      return;
    }
    return this.fetchGoodsList(false);
  },

  // ========== 排序/筛选 ==========
  handleOverallSort() {
    this.setData({
      filter: { isOverallSort: true, priceSortDirection: '' },
    });
    this.resetAndFetch();
  },

  handlePriceSort() {
    const { filter } = this.data;
    // 逻辑优化：默认升序，如果当前是升序则切降序，否则（包括空和降序）切升序
    const nextSort =
      filter.priceSortDirection === SORT_DIRECTION.ASC ? SORT_DIRECTION.DESC : SORT_DIRECTION.ASC;

    this.setData({
      filter: { isOverallSort: false, priceSortDirection: nextSort },
    });
    this.resetAndFetch();
  },

  openFilterPopup() {
    this.setData({ showFilterPopup: true });
  },

  handleFilterPopupChange(e) {
    this.setData({ showFilterPopup: e.detail.visible });
  },

  handleMinPriceInput(e) {
    this.setData({ minVal: e.detail.value });
  },

  handleMaxPriceInput(e) {
    this.setData({ maxVal: e.detail.value });
  },

  handleFilterReset() {
    this.setData({ minVal: '', maxVal: '' });
  },

  handleFilterConfirm() {
    const { minVal, maxVal } = this.data;
    if (minVal && maxVal && Number(minVal) > Number(maxVal)) {
      Toast({ context: this, selector: '#t-toast', message: '请输入正确的价格范围' });
      return;
    }
    this.setData({ showFilterPopup: false });
    this.resetAndFetch();
  },

  resetAndFetch() {
    this.query = this.getQueryParams(true);
    return this.fetchGoodsList(true);
  },

  handleRetry() {
    return this.fetchGoodsList(this.retryFromStart, true);
  },

  // ========== 数据加载 ==========
  getQueryParams(reset = false) {
    const { filter, minVal, maxVal } = this.data;
    const { priceSortDirection, isOverallSort } = filter;

    const params = {
      categoryId: this.categoryId,
      keyword: this.data.keyword,
      pageNum: reset ? 1 : this.pageNum + 1,
      pageSize: this.pageSize,
      minPrice: minVal ? Number(minVal) * 100 : 0,
      maxPrice: maxVal ? Number(maxVal) * 100 : undefined,
    };

    if (isOverallSort) {
      params.sortField = SORT_FIELD.OVERALL;
      params.sortDirection = SORT_DIRECTION.DESC; // 综合排序，默认降序
    } else {
      params.sortField = SORT_FIELD.PRICE;
      params.sortDirection = priceSortDirection || SORT_DIRECTION.ASC; // 默认为升序，虽然逻辑上不应为空
    }

    return params;
  },

  showPage(result, pageNum) {
    if (pageNum === 1) this.firstPage = result;
    this.pageNum = pageNum;
    this.total = result.totalCount;
    const goodsList = pageNum === 1 ? result.spuList : this.data.goodsList.concat(result.spuList);
    this.setData({
      goodsList,
      loadMoreStatus: goodsList.length >= this.total ? LOAD_STATUS.NO_MORE : LOAD_STATUS.MORE,
      hasLoaded: true,
      loading: false,
    });
  },

  async fetchGoodsList(reset = true, force = false) {
    if (!reset && this.fetching) return;
    if (!this.query) this.query = this.getQueryParams(true);
    const key = JSON.stringify(this.query);
    const params = { ...this.query, pageNum: reset ? 1 : this.pageNum + 1 };
    const goods = catalogResource('goods', params, () => fetchGoodsListService(params));
    if (!force && goods.fresh && goods.data === this.firstPage && this.queryKey === key) return;
    this.loadSequence = (this.loadSequence || 0) + 1;
    const sequence = this.loadSequence;
    if (this.queryKey !== key) {
      this.queryKey = key;
      this.firstPage = null;
      this.setData({ hasLoaded: false, goodsList: [] });
    }
    if (goods.data && goods.data !== this.firstPage) this.showPage(goods.data, 1);
    this.fetching = false;
    if (!force && goods.fresh) return;
    this.fetching = true;
    if (!reset || !this.firstPage) {
      this.setData({ loadMoreStatus: LOAD_STATUS.LOADING, loading: true });
    }
    try {
      const result = await goods.refresh(force);
      if (sequence === this.loadSequence) this.showPage(result, params.pageNum);
    } catch (error) {
      if (sequence !== this.loadSequence) return;
      wx.showToast({ title: error.message || '商品加载失败，请重试', icon: 'none' });
      this.retryFromStart = reset;
      this.setData({ loading: false, loadMoreStatus: LOAD_STATUS.ERROR });
    } finally {
      if (sequence === this.loadSequence) this.fetching = false;
    }
  },

  // ========== 商品点击 ==========
  navigateToGoodsDetail(e) {
    const { index } = e.currentTarget.dataset;
    const goods = this.data.goodsList[index];
    if (goods) {
      wx.navigateTo({
        url: `/pages/goods/details/index?spuId=${goods.spuId}`,
      });
    }
  },

  // ========== 加入购物车（带登录检测） ==========
  async handleAddCart(e) {
    const { index } = e.currentTarget.dataset;
    const goods = this.data.goodsList[index];

    if (!goods) {
      Toast({ context: this, selector: '#t-toast', message: '商品信息不存在' });
      return;
    }

    // 检查是否有默认 SKU
    if (!goods.defaultSku) {
      wx.navigateTo({ url: `/pages/goods/details/index?spuId=${goods.spuId}` });
      return;
    }

    // 检查库存
    if (!goods.hasStock || goods.defaultSku.stock <= 0) {
      Toast({ context: this, selector: '#t-toast', message: '商品已售罄' });
      return;
    }

    const userInfo = storage.getStorageSync('userInfo');
    if (userInfo && userInfo._openid) {
      await this.performAddToCart(userInfo._openid, goods);
    } else {
      Dialog.confirm({
        title: '您尚未登录',
        content: '登录后即可将商品加入购物车',
        confirmBtn: '立即登录',
        cancelBtn: '暂不登录',
      })
        .then(() => this.handleLoginAndAddToCart(goods))
        .catch(() => {});
    }
  },

  async handleLoginAndAddToCart(goods) {
    wx.showLoading({ title: '正在登录...', mask: true });
    try {
      const userData = await dispatchLogin();
      if (userData) {
        storage.setStorageSync('userInfo', userData);
        wx.hideLoading();
        await this.performAddToCart(userData._openid, goods);
      } else {
        wx.hideLoading();
        Toast({ context: this, selector: '#t-toast', message: '登录失败，请重试' });
      }
    } catch (err) {
      wx.hideLoading();
      Toast({ context: this, selector: '#t-toast', message: `登录失败: ${err.errMsg || ''}` });
    }
  },

  async performAddToCart(openId, goods) {
    try {
      const cartData = {
        spuId: goods.spuId,
        skuId: goods.defaultSku.skuId,
        title: goods.title,
        thumb: goods.thumb,
        price: goods.defaultSku.price || goods.price,
        quantity: 1,
        stockQuantity: goods.defaultSku.stock,
        specInfo: (goods.defaultSku.specValues || []).map((sv) => ({
          specId: sv.specId,
          specValueId: sv.specValueId,
          specTitle: sv.specTitle,
          specValue: sv.specValue,
        })),
        isSelected: true,
        valid: true,
      };
      await addCart(openId, cartData);
      Toast({ context: this, selector: '#t-toast', message: '已添加到购物车' });
    } catch (error) {
      console.error('添加购物车失败:', error);
      Toast({
        context: this,
        selector: '#t-toast',
        message: `添加失败: ${error.message || '请重试'}`,
      });
    }
  },
});
