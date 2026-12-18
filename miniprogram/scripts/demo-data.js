const fs = require('node:fs');
const path = require('node:path');
const repoRoot = path.resolve(__dirname, '../..');

module.exports = function readDemoData() {
  const data = {};
  const collections = [
    'category1',
    'category2',
    'goods_spu',
    'goods_spec',
    'goods_sku',
    'comments',
    'home_config',
    'store',
  ];
  for (const name of collections) {
    const file = path.join(repoRoot, 'data', 'demo', name + '.mock.json');
    const rows = JSON.parse(fs.readFileSync(file, 'utf8'), (key, value) => {
      if (['category1Id', 'categoryId', 'spuId'].includes(key) && value && value._id) {
        return value._id;
      }
      return value;
    });
    rows.forEach((row, index) => {
      if (!row._id) row._id = 'demo-' + name + '-' + index;
      // 种子金额以分计，商城展示及结算使用元。
      if (name === 'goods_sku') row.price /= 100;
      if (name === 'goods_spu') {
        row.minSalePrice /= 100;
        row.maxLinePrice /= 100;
      }
    });
    data[name] = rows;
  }
  return data;
};
