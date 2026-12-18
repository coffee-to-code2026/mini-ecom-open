import { catalogResource, storage } from '../../services/platform';
import { config } from '../../config/index';
import { fetchHome } from '../../services/home/home';
import { fetchGoodsListBySpuIds } from '../../services/good/fetchGoods';
import Toast from 'tdesign-miniprogram/toast/index';
import Dialog from 'tdesign-miniprogram/dialog/index'; // 1. 引入 Dialog
import { addCart } from '../../services/cart/cart'; // 2. 引入加入购物车的服务
import { dispatchLogin } from '../../services/common/login';

const GoodsListLoadStatus = {
  NONE: 0, // 未加载/初始
  LOADING: 1, // 加载中
  NO_MORE: 2, // 没有更多
  ERROR: 3, // 加载失败
};

Page({
  data: {
    imgSrcs: [],
    swiperList: [],
    tabList: [],
    goodsList: [],
    goodsListLoadStatus: GoodsListLoadStatus.NONE,
    pageLoading: false,
    current: 1,
    autoplay: true,
    duration: '500',
    interval: 5000,
    navigation: { type: 'dots' },
    swiperImageProps: { mode: 'aspectFill' },

    // 当前选中的 Tab 索引（方案B：Tab 直接配置 spuIds）
    selectedTabIndex: 0,
  },

  goodListPagination: {
    pageSize: 10,
  },

  onShow() {
    this.getTabBar().init();
    return this.fetchHomePageData();
  },

  onReachBottom() {
    if (
      !this.loadingHome &&
      !this.loadingGoods &&
      this.data.goodsListLoadStatus === GoodsListLoadStatus.NONE
    ) {
      return this.fetchGoodsList(false);
    }
  },

  onPullDownRefresh() {
    return this.fetchHomePageData(true).finally(() => wx.stopPullDownRefresh());
  },

  showHome(home) {
    if (this.home === home) return;
    const { swiper, tabList, searchPlaceholder } = home;
    const selected = this.data.tabList[this.data.selectedTabIndex];
    const index =
      selected && tabList[this.data.selectedTabIndex]?.text === selected.text
        ? this.data.selectedTabIndex
        : tabList.findIndex((tab) => tab.text === selected?.text);
    this.home = home;
    this.setData({
      tabList,
      searchPlaceholder,
      swiperList: swiper,
      imgSrcs: swiper.map((item) => item.image),
      pageLoading: false,
      selectedTabIndex: Math.max(index, 0),
    });
    // 配置刷新前可能已有旧分组的商品请求在途。
    this.loadSequence = (this.loadSequence || 0) + 1;
    this.loadingGoods = false;
    this.restoreRecommendations();
  },

  async fetchHomePageData(force = false) {
    this.homeSequence = (this.homeSequence || 0) + 1;
    const sequence = this.homeSequence;
    const home = catalogResource('home', {}, fetchHome);
    if (home.data) this.showHome(home.data);
    if (!this.home) this.setData({ pageLoading: true });
    this.loadingHome = true;
    try {
      if (force || !home.fresh) {
        const result = await home.refresh(force);
        if (sequence !== this.homeSequence) return;
        this.showHome(result);
      }
      this.loadingHome = false;
      await this.fetchGoodsList(true, force);
      if (config.useMock && this.data.goodsList.length) {
        wx.setNavigationBarTitle({ title: '极简电商 · 离线体验' });
      }
    } catch (error) {
      if (sequence !== this.homeSequence) return;
      console.warn('首页加载失败', error);
      this.setData({ pageLoading: false });
      if (!this.loadingGoods && this.data.goodsListLoadStatus === GoodsListLoadStatus.LOADING) {
        this.retryFromStart = true;
        this.setData({ goodsListLoadStatus: GoodsListLoadStatus.ERROR });
      }
      wx.showToast({ title: '首页加载失败，请下拉重试', icon: 'none' });
    } finally {
      if (sequence === this.homeSequence) this.loadingHome = false;
    }
  },

  searchGoods(e) {
    wx.navigateTo({
      url: '/pages/goods/list/index?keyword=' + encodeURIComponent(e.detail.value.trim()),
    });
  },

  handleTabChange(e) {
    const selectedTabIndex = Number(e.detail.value) || 0;
    if (this.data.selectedTabIndex === selectedTabIndex) return;
    this.setData({ selectedTabIndex });
    wx.pageScrollTo({ scrollTop: 0 });
    return this.fetchGoodsList(true);
  },

  handleRetry() {
    return this.fetchGoodsList(this.retryFromStart, true);
  },

  recommendations(pageNum) {
    const ids = this.data.tabList[this.data.selectedTabIndex]?.spuIds || [];
    const { pageSize } = this.goodListPagination;
    if (!ids.length) return null;
    return catalogResource('recommendations', { ids, pageNum, pageSize }, () =>
      fetchGoodsListBySpuIds(ids, pageNum, pageSize)
    );
  },

  restoreRecommendations() {
    const ids = this.data.tabList[this.data.selectedTabIndex]?.spuIds || [];
    const key = JSON.stringify(ids);
    const first = this.recommendations(1);
    if (this.group !== key) {
      this.group = key;
      this.firstPage = null;
      this.nextPage = 1;
      this.setData({
        goodsList: [],
        goodsListLoadStatus: first ? GoodsListLoadStatus.LOADING : GoodsListLoadStatus.NO_MORE,
      });
    }
    if (first?.data && first.data !== this.firstPage) this.showGoods(first.data, 1);
    return first;
  },

  showGoods(result, page) {
    if (page === 1) this.firstPage = result;
    this.nextPage = page + 1;
    this.setData({
      goodsList: page === 1 ? result.nextList : this.data.goodsList.concat(result.nextList),
      goodsListLoadStatus: result.isLastPage
        ? GoodsListLoadStatus.NO_MORE
        : GoodsListLoadStatus.NONE,
    });
  },

  async fetchGoodsList(reset = false, force = false) {
    const page = reset ? 1 : this.nextPage;
    const goods = reset ? this.restoreRecommendations() : this.recommendations(page);
    if (
      !force &&
      goods?.fresh &&
      this.loadingGoods &&
      this.data.goodsListLoadStatus === GoodsListLoadStatus.LOADING
    )
      return;
    this.loadSequence = (this.loadSequence || 0) + 1;
    const sequence = this.loadSequence;
    this.loadingGoods = false;
    if (!goods) return;
    if (!force && goods.fresh) {
      if (this.data.goodsListLoadStatus === GoodsListLoadStatus.LOADING)
        this.showGoods(goods.data, 1);
      return;
    }
    this.loadingGoods = true;
    if (!reset || !this.firstPage)
      this.setData({ goodsListLoadStatus: GoodsListLoadStatus.LOADING });
    try {
      const result = await goods.refresh(force);
      if (sequence === this.loadSequence) this.showGoods(result, page);
    } catch (error) {
      if (sequence !== this.loadSequence) return;
      console.warn('首页商品加载失败', error);
      this.retryFromStart = reset;
      this.setData({ goodsListLoadStatus: GoodsListLoadStatus.ERROR });
    } finally {
      if (sequence === this.loadSequence) this.loadingGoods = false;
    }
  },

  navigateToGoodsDetail(e) {
    const { index } = e.currentTarget.dataset;
    const goods = this.data.goodsList[index];
    if (goods && goods.spuId) {
      wx.navigateTo({
        url: `/pages/goods/details/index?spuId=${goods.spuId}`,
      });
    }
  },

  /**
   * 首页商品列表“加入购物车”按钮点击事件
   */
  async handleAddCart(e) {
    const { index } = e.currentTarget.dataset;
    const goods = this.data.goodsList[index];

    if (!goods) {
      Toast({ context: this, selector: '#t-toast', message: '商品信息不存在' });
      return;
    }

    // 检查是否有默认 SKU
    if (!goods.defaultSku) {
      // 没有默认 SKU，跳转详情页选择规格
      wx.navigateTo({
        url: `/pages/goods/details/index?spuId=${goods.spuId}`,
      });
      return;
    }

    // 检查库存
    if (!goods.hasStock || goods.defaultSku.stock <= 0) {
      Toast({ context: this, selector: '#t-toast', message: '商品已售罄' });
      return;
    }

    const userInfo = storage.getStorageSync('userInfo');
    if (userInfo && userInfo._openid) {
      // 场景一：用户已登录，直接执行加购
      await this.performAddToCart(userInfo._openid, goods);
    } else {
      // 场景二：用户未登录，弹窗引导
      Dialog.confirm({
        title: '您尚未登录',
        content: '登录后即可将商品加入购物车',
        confirmBtn: '立即登录',
        cancelBtn: '暂不登录',
      })
        .then(() => {
          // 用户点击“立即登录”，执行登录并加购的流程
          this.handleLoginAndAddToCart(goods);
        })
        .catch(() => {
          // 用户点击“暂不登录”或关闭弹窗，不执行任何操作
        });
    }
  },

  /**
   * 封装的、执行登录并自动加入购物车的函数
   * @param {Object} goods 要加入购物车的商品信息
   */
  async handleLoginAndAddToCart(goods) {
    wx.showLoading({ title: '正在登录...', mask: true });
    try {
      const userData = await dispatchLogin();
      if (userData) {
        storage.setStorageSync('userInfo', userData);
        wx.hideLoading();
        // 登录成功后，立即执行添加购物车的核心逻辑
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

  /**
   * 封装的、实际执行“添加购物车”操作的核心函数
   * @param {string} openId 用户的 openId
   * @param {Object} goods 商品信息（含 defaultSku）
   */
  async performAddToCart(openId, goods) {
    try {
      // 构建购物车数据，使用默认 SKU 信息
      const specValues = goods.defaultSku.specValues || [];

      // 构建 specInfo，包含规格值文本
      // specValues 中应该有 specTitle 和 specValue（如果没有则为空）
      const specInfo = specValues.map((sv) => ({
        specId: sv.specId || '',
        specValueId: sv.specValueId || sv.valueId || '',
        specTitle: sv.specTitle || '', // 规格名称（如"颜色"）
        specValue: sv.specValue || sv.value || '', // 规格值（如"红色"）
      }));

      const cartData = {
        spuId: goods.spuId,
        skuId: goods.defaultSku.skuId,
        title: goods.title,
        thumb: goods.primaryImage,
        price: goods.defaultSku.price || goods.minSalePrice,
        quantity: 1,
        stockQuantity: goods.defaultSku.stock,
        specInfo,
        isSelected: true,
        valid: true,
      };

      await addCart(openId, cartData);
      Toast({ context: this, selector: '#t-toast', message: '已添加到购物车' });
      // 更新购物车角标
      this.getTabBar().init();
    } catch (error) {
      console.error('添加购物车失败:', error);
      Toast({
        context: this,
        selector: '#t-toast',
        message: `添加失败: ${error.message || '请重试'}`,
      });
    }
  },

  navigateToActivityDetail({ detail }) {
    const idx = detail && detail.index !== undefined ? Number(detail.index) : 0;
    const item = (this.data.swiperList || [])[idx];
    const linkType = (item && item.linkType) || 'spu';
    if (linkType === 'poi') {
      if (config.useMock) {
        Toast({
          context: this,
          selector: '#t-toast',
          message: '离线体验暂不支持打开地图',
        });
        return;
      }
      const poi = item && item.poi;
      const lat = poi ? Number(poi.latitude) : NaN;
      const lng = poi ? Number(poi.longitude) : NaN;
      if (!poi || !Number.isFinite(lat) || !Number.isFinite(lng)) return;
      wx.openLocation({
        latitude: lat,
        longitude: lng,
        name: poi.name || '',
        address: poi.address || '',
      });
      return;
    }
    const spuId = item && item.spuId;
    if (!spuId) return;
    wx.navigateTo({ url: `/pages/goods/details/index?spuId=${spuId}` });
  },
});
