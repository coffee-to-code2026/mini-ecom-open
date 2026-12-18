# 常见问题 FAQ

## 项目认知

### Q：这个仓库是 SaaS 还是源码交付？

A：源码交付。每个商家独占一套后端、数据库和上传目录。`tenants/<brand>/` 只保存与默认值的差异。

### Q：为什么不用 npm 包发布"内核 + 主题"？

A：微信小程序构建链路限制（无 webpack/vite，构建产物即源码）+ wxss 不支持 css-in-js 方案。直接源码 + overlay 是当前最务实的复用方式。

### Q：必须用 CloudBase 吗？

默认构建直接访问 NestJS 和 PostgreSQL 17。使用游客开发账号即可体验模拟交易。配置与离线体验见[快速开始](../README.md#rocket-快速开始5-步跑通-demo)。

## 二次开发

### Q：我新建一个租户最少要改几项？

商户需填写 API 根站点、服务端租户标识和小程序 AppID，并确认品牌、物流与退货资料。见[租户模板](../tenants/example/README.md)。

### Q：默认主色蓝色，我想换品牌色？

按[设计系统](./DESIGN_SYSTEM.md)调整小程序样式变量及组件覆盖。

### Q：能否只接管"我的"页头像 / 名称展示？

A：可以。改 `pages/usercenter/index.wxml` + `index.js`。资料更新统一由用户 Service 提交给后端。

### Q：如何新增一个独立页面（如"积分商城"）？

A：

1. 在 `miniprogram/pages/<your-page>/` 下新建 wxml/wxss/js/json
2. 同步注册到 [miniprogram/app.template.json](../miniprogram/app.template.json) 与 [miniprogram/sitemap.template.json](../miniprogram/sitemap.template.json)
3. 运行 `npm run sync:tenant -- <brand>` 重新生成 `app.json` / `sitemap.json`

### Q：能否禁用某个页面（如不需要分销员）？

A：当前需要从 `app.template.json` 的 `pages` 数组移除路径，并在所有指向它的入口（tabbar、跳转）中规避。后续会通过 `tenant.config.js` 的 `pages.disabled` 字段统一管理。

## 部署

### Q：修改代码后如何生效？

修改小程序模板或租户时重新生成配置，再用开发者工具编译。修改后端 TypeScript 后在 backend 目录执行 `npm run build` 并重启服务。数据库升级见[启动说明](../backend/README.md#从已有版本升级)。

### Q：CI 里能跑 `npm run check` 吗？

A：可以。仓库已带 [.github/workflows/lint.yml](../.github/workflows/lint.yml) 在每次 PR / push 触发完整 check。

## 数据

### Q：商品数据放哪里？

PostgreSQL 的 `goods_spu`、`goods_sku`、`goods_spec` 和两级分类表。见[数据模型](../DATA_MODELS.md)。

### Q：首页 banner 配置？

店长在商家工作台修改首页，数据写入 `home_config`。初始数据见[演示样本](../data/demo/home_config.mock.json)。

### Q：数据库怎么初始化？

见[创建数据库、迁移与导入样本](../backend/README.md#首次准备)。

## 其他

### Q：是否支持 H5 / App？

A：当前只面向微信小程序。Taro / uni-app 改造需大量适配，无规划。

### Q：是否兼容服务商代开发模式？

A：内核不耦合服务商模式，但需要二开者自行调整登录态获取与后端身份绑定方式。

### Q：遇到问题怎么办？

A：先查 [TROUBLESHOOTING.md](./TROUBLESHOOTING.md)；仍未解决请提 Issue（参见 [.github/ISSUE_TEMPLATE/](../.github/ISSUE_TEMPLATE/)）。
