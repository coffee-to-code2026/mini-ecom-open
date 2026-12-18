# 贡献指南

## 本地开发

1. 在 `miniprogram/` 目录安装依赖：

```bash
cd miniprogram
npm ci
```

2. 按[后端说明](./backend/README.md)启动本机 API，在小程序目录执行 `npm run sync:tenant -- default`。商户配置见[租户模板](./tenants/example/README.md)。
3. 用微信开发者工具打开仓库根目录，构建 npm 并编译。

## 提交前检查

在 `miniprogram/` 目录执行：

```bash
npm run check
```

常用命令：

- `npm run lint:fix`：修复 JS lint 问题
- `npm run format:write`：统一格式
- `npm run tenant:check`：校验默认和示例 tenant 配置结构
- `npm run tenant-boundary:check` 核对 Git 跟踪文件中的私有配置
- `npm run service-boundary:check` 检查页面请求、云端依赖与打包排除项

## 租户化边界

- `tenants/<tenant>/tenant.config.js` 只放稳定的租户差异配置
- `home_config`、`store` 等运营数据保留在各租户自己的 PostgreSQL 数据库中
- `logistics.companies[].code` 必须与微信物流助手后台已绑定的 `deliveryId` 一致
- `project.config.json`、`miniprogram/app.json`、`miniprogram/sitemap.json`、`miniprogram/config/runtime.js` 都是本地生成文件，不要手改，不要提交
- 新增租户配置项时，必须同步更新：
  - `tenants/default/tenant.config.js`
  - `tenants/example/tenant.config.js`
  - `miniprogram/scripts/validate-tenant-config.js`
  - `miniprogram/scripts/sync-tenant-static.js`

## 服务约定

页面通过主包或分包 Service 调用 HTTP 客户端，NestJS 校验数据归属、权限与业务约束。见[二次开发约束](./docs/SECONDARY_DEVELOPMENT.md)。

## 提交规范

- 提交信息遵循 Conventional Commits
- 仓库会在 `commit-msg` 阶段执行 `commitlint`
- 如需新增数据库表、接口权限、或初始化数据，必须同步更新文档：
  - `DATA_MODELS.md`
  - `backend/README.md`
  - `docs/SECONDARY_DEVELOPMENT.md`
