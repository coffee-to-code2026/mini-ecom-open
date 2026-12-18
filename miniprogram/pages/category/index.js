import { getCategoryList } from '../../services/good/fetchCategoryList';
import { catalogResource } from '../../services/platform';
Page({
  data: {
    list: [],
  },
  async loadCategoryList(force = false) {
    this.sequence = (this.sequence || 0) + 1;
    const sequence = this.sequence;
    const categories = catalogResource('categories', {}, getCategoryList);
    if (categories.data && this.current !== categories.data) {
      this.current = categories.data;
      this.setData({ list: categories.data });
    }
    if (!force && categories.fresh) return;
    try {
      const result = await categories.refresh(force);
      if (sequence !== this.sequence) return;
      this.current = result;
      this.setData({ list: result });
    } catch (error) {
      if (sequence !== this.sequence) return;
      console.warn('分类加载失败', error);
      wx.showToast({ title: '分类加载失败，请下拉重试', icon: 'none' });
    }
  },

  onShow() {
    this.getTabBar().init();
    return this.loadCategoryList();
  },

  onPullDownRefresh() {
    return this.loadCategoryList(true).finally(() => wx.stopPullDownRefresh());
  },

  handleCategoryChange(e) {
    const { item } = e.detail;
    // 传递分类 ID 和名称到商品列表页
    const categoryId = item.groupId || '';
    const categoryName = encodeURIComponent(item.name || '');
    wx.navigateTo({
      url: `/pages/goods/list/index?categoryId=${categoryId}&categoryName=${categoryName}`,
    });
  },
});
