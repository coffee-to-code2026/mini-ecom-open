import { newId, paginate, requireAdmin } from './helpers';

function normalizeId(value) {
  if (!value) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'object') return value._id || value.id || '';
  return String(value);
}

function toNumber(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
}

function sortByUpdatedAtDesc(list) {
  return list
    .slice()
    .sort((left, right) => toNumber(right && right.updatedAt) - toNumber(left && left.updatedAt));
}

function removeWhere(list, predicate) {
  for (let index = list.length - 1; index >= 0; index -= 1) {
    if (predicate(list[index])) {
      list.splice(index, 1);
    }
  }
}

function listGoods(state, payload) {
  const keyword = typeof payload.keyword === 'string' ? payload.keyword.trim().toLowerCase() : '';
  const categoryId = normalizeId(payload.categoryId);

  const filtered = sortByUpdatedAtDesc(
    state.goods_spu.filter((spu) => {
      if (!spu) return false;
      if (categoryId && normalizeId(spu.categoryId) !== categoryId) return false;
      if (
        keyword &&
        !String(spu.title || '')
          .toLowerCase()
          .includes(keyword)
      ) {
        return false;
      }
      return true;
    })
  );

  const { list, ...pageInfo } = paginate(filtered, payload);
  return {
    success: true,
    data: {
      list: list.map((spu) => ({
        _id: spu._id,
        title: spu.title,
        primaryImage: spu.primaryImage,
        minSalePrice: spu.minSalePrice,
        spuStockQuantity: spu.spuStockQuantity,
        isPutOnSale: spu.isPutOnSale,
      })),
      ...pageInfo,
    },
  };
}

function listGoodsBrief(state, payload) {
  const ids = Array.isArray(payload.ids) ? Array.from(new Set(payload.ids.filter(Boolean))) : [];
  if (!ids.length) {
    return { success: true, data: {} };
  }

  const idSet = new Set(ids);
  const map = {};
  state.goods_spu.forEach((spu) => {
    if (!spu || !idSet.has(spu._id)) return;
    map[spu._id] = {
      title: spu.title,
      primaryImage: spu.primaryImage,
      minSalePrice: spu.minSalePrice,
    };
  });

  return { success: true, data: map };
}

function getGoodsDetail(state, payload) {
  const { id } = payload;
  if (!id) {
    throw new Error('ID required');
  }

  const spu = state.goods_spu.find((item) => item && item._id === id);
  if (!spu) {
    throw new Error('Goods not found');
  }

  const specs = state.goods_spec
    .filter((spec) => spec && normalizeId(spec.spuId) === id)
    .sort((left, right) => toNumber(left.sortOrder) - toNumber(right.sortOrder));
  const skus = state.goods_sku.filter((sku) => sku && normalizeId(sku.spuId) === id);

  return {
    success: true,
    data: {
      _id: spu._id,
      title: spu.title,
      categoryId: normalizeId(spu.categoryId),
      primaryImage: spu.primaryImage,
      images: Array.isArray(spu.images) ? spu.images.slice() : [],
      desc: Array.isArray(spu.desc) ? spu.desc.slice() : spu.desc,
      minSalePrice: spu.minSalePrice,
      maxLinePrice: spu.maxLinePrice,
      spuStockQuantity: spu.spuStockQuantity,
      isPutOnSale: spu.isPutOnSale,
      tags: Array.isArray(spu.tags) ? spu.tags.slice() : [],
      specList: specs.map((spec) => ({
        specId: spec.specId,
        title: spec.title,
        values: Array.isArray(spec.values) ? spec.values.map((value) => ({ ...value })) : [],
      })),
      skuList: skus.map((sku) => ({
        skuId: sku.skuId,
        price: toNumber(sku.price),
        stock: toNumber(sku.stock),
        image: sku.image,
        specValues: Array.isArray(sku.specValues)
          ? sku.specValues.map((value) => ({ ...value }))
          : [],
      })),
    },
  };
}

function createGoods(state, payload) {
  const {
    title,
    categoryId,
    primaryImage,
    images,
    minSalePrice,
    maxLinePrice,
    spuStockQuantity,
    specList,
    skuList,
    desc,
    isPutOnSale,
    tags,
  } = payload;

  if (!title || !minSalePrice) {
    throw new Error('Title and Price are required');
  }

  const now = Date.now();
  const spuId = newId(state, 'spu');
  const image = primaryImage || '';
  const specsInput = Array.isArray(specList) ? specList.filter(Boolean) : [];
  const skusInput = Array.isArray(skuList) ? skuList.filter(Boolean) : [];
  const normalizedSkus = skusInput.map((sku) => ({
    skuId: sku.skuId || '',
    price: toNumber(sku.price),
    stock: toNumber(sku.stock),
    image: sku.image || image,
    specValues: Array.isArray(sku.specValues) ? sku.specValues.map((value) => ({ ...value })) : [],
  }));
  const totalStock = normalizedSkus.length
    ? normalizedSkus.reduce((total, sku) => total + sku.stock, 0)
    : toNumber(spuStockQuantity);

  state.goods_spu.push({
    _id: spuId,
    ...(payload.spuId ? { spuId: payload.spuId } : {}),
    title,
    categoryId: normalizeId(categoryId),
    primaryImage: image,
    images: Array.isArray(images) ? images.slice() : images || [],
    desc: Array.isArray(desc) ? desc.slice() : desc || [],
    minSalePrice: toNumber(minSalePrice),
    maxLinePrice: toNumber(maxLinePrice),
    spuStockQuantity: totalStock,
    isPutOnSale: isPutOnSale !== false,
    tags: Array.isArray(tags) ? tags.slice() : [],
    soldNum: 0,
    createdAt: now,
    updatedAt: now,
  });

  specsInput.forEach((spec, index) => {
    const recordId = newId(state, 'spec');
    state.goods_spec.push({
      _id: recordId,
      spuId,
      specId: spec.specId || recordId,
      title: spec.title || '',
      values: Array.isArray(spec.values) ? spec.values.map((value) => ({ ...value })) : [],
      sortOrder: index,
      createdAt: now,
      updatedAt: now,
    });
  });

  normalizedSkus.forEach((sku) => {
    const recordId = newId(state, 'sku');
    state.goods_sku.push({
      _id: recordId,
      spuId,
      skuId: sku.skuId || recordId,
      price: sku.price,
      stock: sku.stock,
      image: sku.image,
      specValues: sku.specValues,
      createdAt: now,
      updatedAt: now,
    });
  });

  return { success: true, id: spuId };
}

function updateGoods(state, payload) {
  const { id } = payload;
  if (!id) {
    throw new Error('ID required for update');
  }

  const spu = state.goods_spu.find((item) => item && item._id === id);
  if (!spu) {
    throw new Error('Goods not found');
  }

  const now = Date.now();
  const {
    title,
    categoryId,
    primaryImage,
    images,
    minSalePrice,
    maxLinePrice,
    spuStockQuantity,
    specList,
    skuList,
    desc,
    isPutOnSale,
    tags,
  } = payload;

  const image = primaryImage === undefined ? spu.primaryImage || '' : primaryImage || '';
  const specsInput = Array.isArray(specList) ? specList.filter(Boolean) : [];
  const skusInput = Array.isArray(skuList) ? skuList.filter(Boolean) : [];
  const normalizedSkus = skusInput.map((sku) => ({
    skuId: sku.skuId || '',
    price: toNumber(sku.price),
    stock: toNumber(sku.stock),
    image: sku.image || image,
    specValues: Array.isArray(sku.specValues) ? sku.specValues.map((value) => ({ ...value })) : [],
  }));
  const totalStock = normalizedSkus.length
    ? normalizedSkus.reduce((total, sku) => total + sku.stock, 0)
    : toNumber(spuStockQuantity);

  const previousSpecs = state.goods_spec.filter((spec) => spec && normalizeId(spec.spuId) === id);
  const previousSkus = state.goods_sku.filter((sku) => sku && normalizeId(sku.spuId) === id);
  const specMap = new Map();
  previousSpecs.forEach((spec) => {
    if (spec.specId) specMap.set(spec.specId, spec);
  });
  const skuMap = new Map();
  previousSkus.forEach((sku) => {
    if (sku.skuId) skuMap.set(sku.skuId, sku);
  });

  Object.assign(spu, {
    title: title === undefined ? spu.title : title,
    categoryId: categoryId === undefined ? normalizeId(spu.categoryId) : normalizeId(categoryId),
    primaryImage: image,
    images:
      images === undefined
        ? spu.images || []
        : Array.isArray(images)
        ? images.slice()
        : images || [],
    desc: desc === undefined ? spu.desc || [] : Array.isArray(desc) ? desc.slice() : desc || [],
    minSalePrice: minSalePrice === undefined ? spu.minSalePrice : toNumber(minSalePrice),
    maxLinePrice: maxLinePrice === undefined ? spu.maxLinePrice : toNumber(maxLinePrice),
    spuStockQuantity: totalStock,
    isPutOnSale: isPutOnSale === undefined ? spu.isPutOnSale : isPutOnSale !== false,
    tags: tags === undefined ? spu.tags || [] : Array.isArray(tags) ? tags.slice() : [],
    updatedAt: now,
  });

  const specs = state.goods_spec;
  const skus = state.goods_sku;
  removeWhere(specs, (spec) => spec && normalizeId(spec.spuId) === id);
  removeWhere(skus, (sku) => sku && normalizeId(sku.spuId) === id);

  specsInput.forEach((spec, index) => {
    const previous = spec.specId ? specMap.get(spec.specId) : null;
    const recordId = previous && previous._id ? previous._id : newId(state, 'spec');
    specs.push({
      ...(previous || {}),
      _id: recordId,
      spuId: id,
      specId: spec.specId || recordId,
      title: spec.title || '',
      values: Array.isArray(spec.values) ? spec.values.map((value) => ({ ...value })) : [],
      sortOrder: index,
      createdAt: previous && previous.createdAt !== undefined ? previous.createdAt : now,
      updatedAt: now,
    });
  });

  normalizedSkus.forEach((sku) => {
    const previous = sku.skuId ? skuMap.get(sku.skuId) : null;
    const recordId = previous && previous._id ? previous._id : newId(state, 'sku');
    skus.push({
      ...(previous || {}),
      _id: recordId,
      spuId: id,
      skuId: sku.skuId || recordId,
      price: sku.price,
      stock: sku.stock,
      image: sku.image,
      specValues: sku.specValues,
      createdAt: previous && previous.createdAt !== undefined ? previous.createdAt : now,
      updatedAt: now,
    });
  });

  return { success: true };
}

function deleteGoods(state, payload) {
  const { id } = payload;
  if (!id) {
    throw new Error('ID required');
  }

  const spus = state.goods_spu;
  removeWhere(spus, (spu) => spu && spu._id === id);
  removeWhere(state.goods_spec, (spec) => spec && normalizeId(spec.spuId) === id);
  removeWhere(state.goods_sku, (sku) => sku && normalizeId(sku.spuId) === id);
  return { success: true };
}

function buildSpecMap(specList) {
  const map = {};
  specList.forEach((spec) => {
    if (!spec) return;
    const spuId = normalizeId(spec.spuId);
    if (!spuId) return;
    if (!map[spuId]) map[spuId] = {};
    const values = {};
    (spec.values || []).forEach((item) => {
      if (item && item.valueId) {
        values[item.valueId] = item.value || '';
      }
    });
    map[spuId][spec.specId] = {
      title: spec.title || '',
      values,
    };
  });
  return map;
}

function buildSpecText(specMap = {}, specValues = []) {
  if (!specValues.length) return '默认';
  const parts = specValues
    .map((item) => {
      const specInfo = specMap[item.specId] || {};
      const valueText =
        (specInfo.values && specInfo.values[item.specValueId]) || item.specValueId || '';
      return specInfo.title ? `${specInfo.title}:${valueText}` : valueText;
    })
    .filter(Boolean);
  return parts.length ? parts.join(' / ') : '默认';
}

function listStock(state, payload) {
  const keyword = typeof payload.keyword === 'string' ? payload.keyword.trim().toLowerCase() : '';
  const category1Id = normalizeId(payload.category1Id);
  const category2Id = normalizeId(payload.category2Id);
  let category2Ids = null;

  if (!category2Id && category1Id) {
    category2Ids = new Set(
      state.category2
        .filter((item) => item && normalizeId(item.category1Id) === category1Id)
        .map((item) => item._id)
    );
    if (!category2Ids.size) {
      return { success: true, data: paginate([], payload) };
    }
  }

  const filtered = sortByUpdatedAtDesc(
    state.goods_spu.filter((spu) => {
      if (!spu) return false;
      const spuCategoryId = normalizeId(spu.categoryId);
      if (category2Id && spuCategoryId !== category2Id) return false;
      if (category2Ids && !category2Ids.has(spuCategoryId)) return false;
      if (
        keyword &&
        !String(spu.title || '')
          .toLowerCase()
          .includes(keyword)
      ) {
        return false;
      }
      return true;
    })
  );

  const paged = paginate(filtered, payload);
  const spuIds = new Set(paged.list.map((spu) => spu._id));
  const specMap = buildSpecMap(
    state.goods_spec.filter((spec) => spec && spuIds.has(normalizeId(spec.spuId)))
  );
  const skuMap = {};

  state.goods_sku.forEach((sku) => {
    if (!sku) return;
    const spuId = normalizeId(sku.spuId);
    if (!spuIds.has(spuId)) return;
    if (!skuMap[spuId]) skuMap[spuId] = [];
    skuMap[spuId].push({
      skuId: sku.skuId,
      stock: toNumber(sku.stock),
      specText: buildSpecText(specMap[spuId], Array.isArray(sku.specValues) ? sku.specValues : []),
    });
  });

  return {
    success: true,
    data: {
      ...paged,
      list: paged.list.map((spu) => ({
        _id: spu._id,
        title: spu.title,
        categoryId: normalizeId(spu.categoryId),
        spuStockQuantity: toNumber(spu.spuStockQuantity),
        skuList: skuMap[spu._id] || [],
      })),
    },
  };
}

function addStock(state, payload) {
  const { skuId } = payload;
  const amount = Number(payload.amount);
  if (!skuId) {
    throw new Error('缺少 skuId');
  }
  if (!Number.isInteger(amount) || amount <= 0) {
    throw new Error('请输入大于0的整数');
  }

  const sku = state.goods_sku.find((item) => item && item.skuId === skuId);
  if (!sku) {
    throw new Error('SKU 不存在');
  }
  const spuId = normalizeId(sku.spuId);
  if (!spuId) {
    throw new Error('SKU 缺少 spuId');
  }
  const spu = state.goods_spu.find((item) => item && item._id === spuId);
  if (!spu) {
    throw new Error('商品不存在');
  }

  const now = Date.now();
  sku.stock = toNumber(sku.stock) + amount;
  sku.updatedAt = now;
  spu.spuStockQuantity = state.goods_sku
    .filter((item) => item && normalizeId(item.spuId) === spuId)
    .reduce((total, item) => total + toNumber(item.stock), 0);
  spu.updatedAt = now;

  return { success: true };
}

function listCategory1(state) {
  const list = sortByUpdatedAtDesc(state.category1.filter(Boolean)).slice(0, 200);
  return { success: true, data: { list } };
}

function listCategory2(state, payload) {
  const category1Id = normalizeId(payload.category1Id);
  const list = sortByUpdatedAtDesc(
    state.category2.filter(
      (item) => item && (!category1Id || normalizeId(item.category1Id) === category1Id)
    )
  ).slice(0, 500);
  return { success: true, data: { list } };
}

function createCategory1(state, payload, admin) {
  const { category1Name, thumbnail } = payload;
  if (!category1Name) {
    throw new Error('分类名称不能为空');
  }
  if (!thumbnail) {
    throw new Error('请上传分类缩略图');
  }

  const now = Date.now();
  const id = newId(state, 'category1');
  state.category1.push({
    _id: id,
    ...(payload.category1Id ? { category1Id: payload.category1Id } : {}),
    category1Name,
    thumbnail,
    createdAt: now,
    updatedAt: now,
    createBy: admin.nickName,
    updateBy: admin.nickName,
  });
  return { success: true, id };
}

function updateCategory1(state, payload, admin) {
  const { id, category1Name, thumbnail } = payload;
  if (!id) {
    throw new Error('ID required');
  }
  if (!category1Name) {
    throw new Error('分类名称不能为空');
  }
  if (!thumbnail) {
    throw new Error('请上传分类缩略图');
  }

  const item = state.category1.find((row) => row && row._id === id);
  if (!item) {
    throw new Error('Category not found');
  }
  Object.assign(item, {
    category1Name,
    thumbnail,
    updatedAt: Date.now(),
    updateBy: admin.nickName,
  });
  return { success: true };
}

function deleteCategory1(state, payload) {
  const { id } = payload;
  if (!id) {
    throw new Error('ID required');
  }
  const hasChildren = state.category2.some((item) => item && normalizeId(item.category1Id) === id);
  if (hasChildren) {
    throw new Error('该一级分类下仍有二级分类，无法删除');
  }
  removeWhere(state.category1, (item) => item && item._id === id);
  return { success: true };
}

function createCategory2(state, payload, admin) {
  const { category2Name, thumbnail } = payload;
  const category1Id = normalizeId(payload.category1Id);
  if (!category2Name) {
    throw new Error('分类名称不能为空');
  }
  if (!thumbnail) {
    throw new Error('请上传分类缩略图');
  }
  if (!category1Id) {
    throw new Error('请选择所属一级分类');
  }

  const now = Date.now();
  const id = newId(state, 'category2');
  state.category2.push({
    _id: id,
    ...(payload.category2Id ? { category2Id: payload.category2Id } : {}),
    category2Name,
    thumbnail,
    category1Id,
    createdAt: now,
    updatedAt: now,
    createBy: admin.nickName,
    updateBy: admin.nickName,
  });
  return { success: true, id };
}

function updateCategory2(state, payload, admin) {
  const { id, category2Name, thumbnail } = payload;
  const category1Id = normalizeId(payload.category1Id);
  if (!id) {
    throw new Error('ID required');
  }
  if (!category2Name) {
    throw new Error('分类名称不能为空');
  }
  if (!thumbnail) {
    throw new Error('请上传分类缩略图');
  }
  if (!category1Id) {
    throw new Error('请选择所属一级分类');
  }

  const item = state.category2.find((row) => row && row._id === id);
  if (!item) {
    throw new Error('Category not found');
  }
  Object.assign(item, {
    category2Name,
    thumbnail,
    category1Id,
    updatedAt: Date.now(),
    updateBy: admin.nickName,
  });
  return { success: true };
}

function deleteCategory2(state, payload) {
  const { id } = payload;
  if (!id) {
    throw new Error('ID required');
  }
  const hasGoods = state.goods_spu.some((item) => item && normalizeId(item.categoryId) === id);
  if (hasGoods) {
    throw new Error('该二级分类下仍有关联商品，无法删除');
  }
  removeWhere(state.category2, (item) => item && item._id === id);
  return { success: true };
}

function normalizeSwiperItem(item) {
  const source = item || {};
  const image = source.image || source.imageUrl || '';
  const linkType = source.linkType || 'spu';
  if (linkType === 'poi') {
    const poi = source.poi || {};
    return {
      ...source,
      image,
      linkType: 'poi',
      poi: {
        ...poi,
        name: poi.name || '',
        address: poi.address || '',
        latitude: poi.latitude,
        longitude: poi.longitude,
      },
    };
  }
  return {
    ...source,
    image,
    linkType: 'spu',
    spuId: source.spuId || source.skuId || '',
  };
}

function normalizeTabItem(item) {
  const source = item || {};
  return {
    ...source,
    text: source.text || '',
    spuIds: Array.isArray(source.spuIds) ? source.spuIds.slice() : [],
  };
}

function normalizeHomeConfig(raw) {
  return {
    ...raw,
    swiper: Array.isArray(raw.swiper) ? raw.swiper.filter(Boolean).map(normalizeSwiperItem) : [],
    tabList: Array.isArray(raw.tabList) ? raw.tabList.filter(Boolean).map(normalizeTabItem) : [],
  };
}

function findLatestHomeConfig(state) {
  const configs = sortByUpdatedAtDesc(state.home_config.filter(Boolean));
  return configs[0] || null;
}

function getHomeConfig(state) {
  const latest = findLatestHomeConfig(state);
  return {
    success: true,
    data: {
      config: latest ? normalizeHomeConfig(latest) : null,
    },
  };
}

function normalizeSwiperForSave(item, index) {
  if (!item || typeof item !== 'object') {
    throw new Error(`swiper[${index}].image required`);
  }
  const image = item.image || item.imageUrl || '';
  if (!image || typeof image !== 'string') {
    throw new Error(`swiper[${index}].image required`);
  }

  const linkType = item.linkType || 'spu';
  if (linkType === 'poi') {
    const poi = item.poi || {};
    const name = typeof poi.name === 'string' ? poi.name : '';
    const address = typeof poi.address === 'string' ? poi.address : '';
    const latitude = Number(poi.latitude);
    const longitude = Number(poi.longitude);
    if (!name || !address) {
      throw new Error(`swiper[${index}].poi required`);
    }
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
      throw new Error(`swiper[${index}].poi invalid`);
    }
    return {
      image,
      linkType: 'poi',
      poi: {
        name,
        address,
        latitude,
        longitude,
      },
    };
  }

  const spuId = item.spuId || item.skuId || '';
  if (!spuId || typeof spuId !== 'string') {
    throw new Error(`swiper[${index}].spuId required`);
  }
  return {
    image,
    linkType: 'spu',
    spuId,
  };
}

function normalizeTabForSave(item, index) {
  if (!item || typeof item !== 'object') {
    throw new Error(`tabList[${index}].text required`);
  }
  const { text } = item;
  if (!text || typeof text !== 'string' || !text.trim()) {
    throw new Error(`tabList[${index}].text required`);
  }
  if (item.spuIds !== undefined && !Array.isArray(item.spuIds)) {
    throw new Error(`tabList[${index}].spuIds must be an array`);
  }
  const spuIds = (item.spuIds || []).map((spuId, spuIndex) => {
    if (!spuId || typeof spuId !== 'string') {
      throw new Error(`tabList[${index}].spuIds[${spuIndex}] invalid`);
    }
    return spuId;
  });
  return {
    ...(typeof item.key === 'string' ? { key: item.key } : {}),
    text,
    spuIds,
  };
}

function saveHomeConfig(state, payload, admin) {
  if (payload.swiper !== undefined && !Array.isArray(payload.swiper)) {
    throw new Error('swiper must be an array');
  }
  if (payload.tabList !== undefined && !Array.isArray(payload.tabList)) {
    throw new Error('tabList must be an array');
  }

  const configs = state.home_config;
  let target = null;
  if (payload.id) {
    target = configs.find((item) => item && item._id === payload.id) || null;
    if (!target) {
      throw new Error('Home config not found');
    }
  } else {
    target = findLatestHomeConfig(state);
  }

  const swiperInput =
    payload.swiper !== undefined
      ? payload.swiper
      : target && Array.isArray(target.swiper)
      ? target.swiper
      : [];
  const tabInput =
    payload.tabList !== undefined
      ? payload.tabList
      : target && Array.isArray(target.tabList)
      ? target.tabList
      : [];
  const swiper = swiperInput.map((item, index) => normalizeSwiperForSave(item, index));
  const tabList = tabInput.map((item, index) => normalizeTabForSave(item, index));
  const searchPlaceholder =
    payload.searchPlaceholder !== undefined
      ? typeof payload.searchPlaceholder === 'string'
        ? payload.searchPlaceholder
        : ''
      : target && typeof target.searchPlaceholder === 'string'
      ? target.searchPlaceholder
      : '';

  const now = Date.now();
  if (target) {
    Object.assign(target, {
      searchPlaceholder,
      swiper,
      tabList,
      updatedAt: now,
      updateBy: admin.nickName,
    });
    return { success: true };
  }

  const id = newId(state, 'home_config');
  configs.push({
    _id: id,
    searchPlaceholder,
    swiper,
    tabList,
    createdAt: now,
    updatedAt: now,
    createBy: admin.nickName,
    updateBy: admin.nickName,
    owner: admin.openId,
  });
  return { success: true, id };
}

function adminManageGoods(state, data = {}) {
  requireAdmin(state);
  const { action, payload = {} } = data || {};
  const actionPayload = payload || {};

  switch (action) {
    case 'list':
      return listGoods(state, actionPayload);
    case 'briefList':
      return listGoodsBrief(state, actionPayload);
    case 'detail':
      return getGoodsDetail(state, actionPayload);
    case 'create':
      return createGoods(state, actionPayload);
    case 'update':
      return updateGoods(state, actionPayload);
    case 'delete':
      return deleteGoods(state, actionPayload);
    default:
      throw new Error('Unknown action');
  }
}

function adminManageStock(state, data = {}) {
  requireAdmin(state);
  const { action, payload = {} } = data || {};
  const actionPayload = payload || {};

  switch (action) {
    case 'list':
      return listStock(state, actionPayload);
    case 'addStock':
      return addStock(state, actionPayload);
    default:
      throw new Error('Unknown action');
  }
}

function adminManageCategory(state, data = {}) {
  const admin = requireAdmin(state);
  const { action, payload = {} } = data || {};
  const actionPayload = payload || {};

  switch (action) {
    case 'listCategory1':
      return listCategory1(state);
    case 'listCategory2':
      return listCategory2(state, actionPayload);
    case 'createCategory1':
      return createCategory1(state, actionPayload, admin);
    case 'updateCategory1':
      return updateCategory1(state, actionPayload, admin);
    case 'deleteCategory1':
      return deleteCategory1(state, actionPayload);
    case 'createCategory2':
      return createCategory2(state, actionPayload, admin);
    case 'updateCategory2':
      return updateCategory2(state, actionPayload, admin);
    case 'deleteCategory2':
      return deleteCategory2(state, actionPayload);
    default:
      throw new Error('Unknown action');
  }
}

function adminManageHomeConfig(state, data = {}) {
  const admin = requireAdmin(state);
  const { action, payload = {} } = data || {};
  const actionPayload = payload || {};

  switch (action) {
    case 'get':
      return getHomeConfig(state);
    case 'save':
      return saveHomeConfig(state, actionPayload, admin);
    default:
      throw new Error('Unknown action');
  }
}

export const catalogHandlers = {
  adminManageGoods,
  adminManageStock,
  adminManageCategory,
  adminManageHomeConfig,
};
