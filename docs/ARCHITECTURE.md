# 架构说明

## Go 后端迁移

Go 服务按下文的目录、会话与商家、交易契约逐步接入，最后与小程序和原服务做双向验收。Gin 提供相同的 /api/v1 和 Swagger，GORM 通过 pgx 使用原 PostgreSQL 17 的五次迁移和上传卷。生产沿用租户、JWT 密钥、图片相对路径、订单提交摘要与凭证。开发会话随服务重启失效。开发及测试保留 77 个操作，生产移除开发登录、设置推荐人、模拟支付和模拟退款四项。

Go 启动额外校验 MOCK_DIR、当前 schema 和 22 张业务表。生产默认 public，隔离验证允许 catalog_ 或 shop_ 加 32 位小写十六进制，测试环境必须指定其中一种，测试夹具只生成 catalog_。开发使用 public。连接拒绝重复或大小写变体的 schema 及 options、search_path。单一 schema 内执行事务，分页用可重复读，提交按用户及有序商品行加锁，巡检每分钟串行执行。同库只运行一个后端，切换与回退步骤见 [后端说明](../backend/README.md)。

## 自建后端第一阶段 · 商品只读服务

[独立后端](../backend/README.md)用 NestJS 提供 HTTP 接口，通过 Prisma 访问 PostgreSQL。商品目录使用独立开发库和本地图片，初始化采用公开样本。买家及店长页面共用[第四阶段接入方式](#第四阶段--小程序接入自建后端)。

启动需显式提供数据库地址，连接失败时启动失败。演示初始化是单独命令，限定本地开发或测试库。按记录 ID 补缺，已有记录保留现场值。8 组数据共享事务，关系、图片或格式异常时整批失败，错误包含来源。静态图片路径相对 API 所在站点，前缀为 `/assets/mock/`。所有价格均以整数分传递，字段以 `Cents` 结尾。消费端适配时转换为元。

公开读取使用 `GET /api/v1`，接口交互文档位于 `/docs`。分页响应含 `items`、`total`、`page`、`pageSize`。页码从 1 开始，页大小为 1 至 100，商品默认 30，评论默认 10。越界页保留总数，返回空列表。参数错误返回 400，首页未配置或商品不存在时返回 404。错误正文含 `code`、`message`、`requestId`。

| 路径 | 读取规则 |
| --- | --- |
| `/home`、`/categories` | 最新首页配置，一级分类携带二级分类 |
| `/goods?ids=…` | 逗号分隔的推荐 ID 按原序先切页，再过滤下架及零库存。总数为原 ID 个数 |
| `/goods` | 上架且总库存大于零。按二级分类、标题关键词和价格闭区间（分）筛选。按更新时间降序或最低售价升降序，同值以 ID 排序 |
| `/goods/{id}` | 商品、规格、SKU。列表和详情优先默认 SKU，其次取最低价有库存 SKU |
| `/goods/{id}/comments`、`/goods/{id}/comments/summary` | 按创建时间倒序。好评 4 至 5 分、中评 3 分、差评 1 至 2 分，带图筛选和汇总均要求 commentResources 至少一个资源的 type 为 image。汇总覆盖全部匹配该商品的评论 |
| `/stores` | 仅启用门店，地址取 geoLoc.address 或 address |

### 本阶段的消费端契约

独立验证下列映射，图片均由消费端把站点根相对路径解析为 API 站点的绝对地址。数据库时间使用 DateTime，HTTP 时间使用 ISO 8601。

| API 返回 | 页面 Service 目标 |
| --- | --- |
| home 的 swiper、tabList、searchPlaceholder | 保留轮播链接及分组顺序，转换图片地址。轮播优先读 image 和 spuId，兼容 imageUrl 和 skuId。导入演示数据时将 SKU 编码解析为所属商品 ID |
| categories 的 id、name、thumbnail、children | 一级 groupId 下加同名分组（ID 后缀 _sub），再列出二级 groupId |
| goods 的 id、spuCode、minSalePriceCents、maxLinePriceCents、defaultSku | id 对应页面 spuId，原业务码单列。金额含 defaultSku.priceCents 均转元。defaultSku.specValues 包含 specId、specValueId、specTitle、specValue。推荐页返回 nextList、isLastPage，搜索页返回 spuList、totalCount |
| 商品详情的 specs、skus | specList 提供规格值，skuList 提供 skuId、skuImage、元价、specInfo 和 stockInfo.stockQuantity |
| comments 的 items、total | commentList、total。id 转 commentId，createdAt 转毫秒 commentTime，保留评价快照。详情页取最新一条作为 homePageComments |
| summary 的数值 | commentCount、goodCount、middleCount、badCount、hasImageCount、uidCount 转字符串，无用户标识时人数为零。goodRate 保留数值百分比，四舍五入至一位小数 |
| stores 的 id、address | id 转 _id，保留地址、名称、电话及营业时间 |

## 自建后端第二阶段 · 会话、买家与店长

每个商户独占数据库与上传卷，服务端固定 `TENANT_ID`。小程序的[独立客户端](../miniprogram/services/api/index.js)直接调用下表接口。推荐归属见下文交易接口，真实微信联调及手机号按[迁移方案](./plans/计划-20261217T062352-自建后端迁移.md)安排。

### 接口与数据

路径前缀为 `/api/v1`。方法参数中的 `body` 为下述对应资源的可写字段。GET 返回资源或数组，分页沿用第一阶段结构，管理页默认 20 条，上限 100。POST 默认返回 201，其他成功返回 200。更新返回保存结果，删除及批量选择返回 `{count}`。ID 均为字符串，商品 `id` 对应引用中的 `spuId`，`skuId` 为 SKU 业务码。客户端保留 API 字段名、整数分和 ISO 时间。

| 权限 | HTTP 操作 | 客户端调用 |
| --- | --- | --- |
| 公开 | POST /auth/dev-login 传 `{account}` 或 POST /auth/wechat 传 `{code}` | `login(account)`，省略账号时通过 wx.login 取码 |
| 本人 | GET、PUT /users/me | `profile()`、`updateProfile(body)` |
| 本人 | GET、POST /addresses，GET、PUT、DELETE /addresses/:id，PUT /addresses/:id/default | `addresses()`、`addAddress(body)`、`address(id)`、`updateAddress(id,body)`、`deleteAddress(id)`、`setDefault(id)` |
| 本人 | GET、POST /cart，PUT、DELETE /cart/items/:skuId，PUT /cart/selection，DELETE /cart/invalid | `cart()`、`addCart(skuId,quantity)`、`updateCart(skuId,body)`、`removeCart(skuId)`、`selectAll(isSelected)`、`clearInvalid()` |
| 登录 | POST /files/:purpose，multipart 字段 `file` | `upload(purpose,filePath)` |
| 店长 | GET、POST /admin/categories/:level，PUT、DELETE /admin/categories/:level/:id | `categories(level,parentId)`、`addCategory(level,body)`、`updateCategory(level,id,body)`、`deleteCategory(level,id)` |
| 店长 | GET、POST /admin/goods，GET /admin/goods/brief?ids=…，GET、PUT、DELETE /admin/goods/:id | `goods(query)`、`addGoods(body)`、`brief(ids)`、`product(id)`、`updateGoods(id,body)`、`deleteGoods(id)` |
| 店长 | GET /admin/stock，POST /admin/stock/:skuId 传 `{amount}` | `stock(query)`、`addStock(skuId,amount)` |
| 店长 | GET、PUT /admin/home | `home()`、`saveHome(body)` |

- 登录返回 `{accessToken,tenant,user}`。用户含 `id,nickName,gender,avatarUrl,phoneNumber,role,distributorStatus`，只可修改昵称、性别（0 至 3）和本人头像。服务端以租户及登录来源标识定位用户。开发和测试的专用库可用 `buyer-a`、`buyer-b` 和 `manager`，首次创建分别为 buyer、buyer 和 admin，之后沿用数据库角色。微信码由后端调用 code2Session 换取 openid，缺配置返回 503，上游失败返回 502，无效码返回 401。微信身份与演示身份分开。正式进程仅注册微信入口。
- 受保护请求使用 `Authorization: Bearer <JWT>`。固定 HS256，Go 微信登录有效期 2 小时，开发登录和旧版 NestJS 有效期 1 小时，校验租户和用户 ID，每次按库复核角色。分销状态独立。开发测试进程使用随机密钥，重启后重登，正式运行须指定租户、至少 32 字节的签名密钥与独立文件目录。请求体多传身份、角色或价格等非授权字段返回 400。无有效会话返回 401，权限不足返回 403，他人或已删除的私有记录返回 404。
- 地址必填 `name,phone,provinceName,cityName,districtName,detailAddress`，可传对应的 `provinceCode,cityCode,districtCode,addressTag,isDefault`。服务端拼接 fullAddress，按默认优先和更新时间倒序返回有效地址。默认地址至多一条，删除时软删并清除默认标记，由用户再指定。用户行锁和事务保护并发切换。
- 购物车新增传 `{skuId,quantity}`，修改传 `quantity` 或 `isSelected`，全选传 `{isSelected}`。按用户、SKU 唯一合并，首次勾选，重复加购保留原勾选。数量为正整数且不超过当前库存。读取含 `id,spuId,skuId,quantity,isSelected,valid,title,thumb,priceCents,stockQuantity,specInfo`，价格和库存来自当前 SKU。下架和售罄行失效，可清理。库存仍为正但低于原数量时保留该行供减量。并发修改按用户串行，新增及改量校验商品状态和库存。
- 分类 level 为 1 或 2，写入 `name,thumbnail`，二级增加 `parentId`，可按其筛选。商品和库存页支持 `keyword,category1Id,category2Id,page,pageSize`，含下架商品。简表按逗号分隔 ID 返回 `id,title,primaryImage` 列表。商品写入 `title,categoryId,primaryImage,images,desc,tags,maxLinePriceCents,isPutOnSale,specs,skus`，详情可读取编辑字段，更新另带上次 `updatedAt`。规格如 `{specId,title,values:[{valueId,value}]}`，SKU 如 `{skuId,priceCents,stock,image,isDefault,specValues:[{specId,specValueId}]}`。无规格时使用空规格数组和一个 SKU。SKU 编码和规格组合唯一，每个 SKU 对应每种规格的一个有效值，至多一个默认项。事务内按业务码更新，保留销量，最低价和总库存由 SKU 汇总。库存页含 SKU 明细，正整数补货原子更新 SKU 及总量。价格、库存非负且不超过 PostgreSQL Int 上限。首页写入 `searchPlaceholder,swiper,tabList`，保留第一阶段的顺序、商品或地点链接，校验商品引用。
- 格式错误返回 400。409 统一为 `CONFLICT`，消息区分库存不足、已下架、编辑过期、重复编码、引用冲突。分类仍有子类或商品、商品仍在首页或有评论、SKU 仍被购物车或评论引用时拒绝删除。批次写入失败整笔回滚。
- `avatar` 仅限当前用户上传和绑定，`catalog` 限店长上传，用于分类、商品和首页。文件内容限 PNG、JPEG、WebP，每张至多 5 MiB。成功返回 `{key,url}`，url 为 `/uploads/…` 根路径。保存时检查用途、归属及文件存在，兼容原 `/assets/mock/…` 图片。公开 URL 可用于展示和预览。文件写完再返回，失败清理本次未完成文件，已成功上传的文件持久保留，引用变动时避免删除共享图片。

### 客户端会话与错误

`createClient({origin,tenant,wx,onConflict})` 接受仅含协议与主机端口的 API 站点和预期租户，开发可用 HTTP，正式使用 HTTPS。wx 缺省使用小程序全局对象。登录响应租户须与预期一致，客户端无权指定服务端租户。`switchTenant(origin,tenant)`、`logout()` 和显式登录均清空当前会话。默认客户端和开发账号仅在内存保留登录态。按会话对象识别过期回调，切换前的异步结果以 `SESSION_CHANGED` 拒绝。

- 微信小程序按站点、租户和 AppID 隔离本地登录记录，仅保存短期 JWT、用户 ID、昵称、头像和最近活动时间。活跃时滚动保留 30 天，到期恢复游客流程。冷启动异步恢复有效凭证并用 `users/me` 更新资料。进入前台或发起受保护请求时，距 JWT `exp` 不足或等于 5 分钟（含已过期）共用一次 `wx.login` 换码。客户端读取到期时间仅用于调度，权限始终由后端判断。
- 401 按发出请求时的凭证代次合并重登，迟到的 401 复用新凭证。微信重新取码，开发身份沿用原账号。身份或租户不符时拒绝旧操作并清除关联会话与页面缓存。微信临时换码或网络失败保留登录记录供重试。GET 最多重试一次，写入和上传交还原错误。登录接口自身不重试。
- HTTP 错误保留 `status,code,message,requestId`。403 通过 wx.showToast 提示权限不足。409 提示冲突并自动重新读取相关列表或配置，`onConflict(error,latest)` 可接收最新数据，刷新失败附在 `error.refreshError`，最终仍拒绝原错误。上传失败提示且拒绝，由调用者仅在成功后替换原图。
- `imageUrl(path)` 拼接自建站点和图片根路径，`preview(path)` 调用 wx.previewImage。本地资源路径及对应绝对 URL 保留协议和原路径，`cosThumb` 对其跳过 COS 参数。临时文件、已有查询参数和外部 COS 图片沿用原规则。

## 自建后端第三阶段 · 下单与分销

[迁移方案](./plans/计划-20261217T062352-自建后端迁移.md)首批覆盖创建待付订单和读取。路径前缀、会话、错误、图片、管理权限和分页沿用第二阶段。新接口只使用字符串 ID、ISO 时间、整数分和 JSON 数值。页面 Service 转换原字段、元价及时间。

### 交易接口

| 权限 | HTTP 操作 | 独立客户端 |
| --- | --- | --- |
| 本人 | POST /orders | `createOrder(body)` |
| 本人 | GET /orders、/orders/counts、/orders/:id | `orders(query)`、`orderCounts()`、`order(id)` |
| 店长 | GET /admin/orders、/admin/orders/:id | `adminOrders(query)`、`adminOrder(id)` |
| 本人 | GET /distribution/me、POST /distribution/apply 传空对象 | `distribution()`、`applyDistribution()` |
| 店长 | GET /admin/distributors、POST /admin/distributors/:id/review | `distributors(query)`、`reviewDistributor(id,body)` |
| 开发或测试环境的本人 | PUT /distribution/referrer 传 `{referrerId}` | `setReferrer(referrerId)` |

- 下单传 `submissionId`（1 至 128 个非空白字符）、非空数组 `items`、`deliveryType`。行含 `skuId,quantity,priceCents`，可带 `cartId`，每个 SKU 一行。数量为正整数，单价为所见单价。快递 1 另传本人有效 `addressId`，自提 2 另传启用门店的 `storeId,pickupName,pickupPhone`，手机号为 1 开头的 11 位数字，两组互斥。可选字符串 `orderRemark` 默认空串。省略 `invoiceData` 表示不开票。电子发票传 `invoiceType=5,titleType,contentType,buyerName,email`，内容 1 明细或 2 类别，抬头 1 个人需 buyerPhone、2 公司需 buyerTaxNo。姓名、邮箱、电话与税号为字符串，必填项不得为空白。
- 只接受约定字段，格式错误、重复 SKU、非整数或超出数据库 Int 范围的价格、数量及合计返回 400。地址、门店、SKU 或车行不可用或无权读取返回 404。下架、库存不足、单价变化、本人车行的 SKU 或数量不符返回 409。直接购买省略 cartId。按用户加锁，同一用户和提交标识的相同请求返回原单，忽略对象字段顺序，保留数组行序，内容变化返回 409。重试先定位已有提交，再对新单校验实时数据。
- 新单按商品 ID 顺序锁定，按库内 SKU 单价计算。运费配置 `SHIPPING_FEE_CENTS`、`FREE_SHIPPING_THRESHOLD_CENTS` 启动时从后端进程环境读取，未提供默认 1000、9900。必须为 0 至 2147483647 的十进制整数字符串，错误时停止启动。仅快递且商品合计低于门槛收运费，优惠为零。扣 SKU、更新 SPU 总库存与编辑版本、保存订单和行、清理本人所购车行在同一事务提交。移除订单行关联的 SKU 或商品返回 409，整次编辑回滚。
- 创建返回 `{orderId,orderNo,status,orderSummary}`。初始状态 PENDING_PAYMENT。汇总含 `totalGoodsCount,totalSalePriceCents,deliveryFeeCents,promotionAmountCents,totalPayAmountCents`。列表页的 items 与详情均返回上述字段和 `createdAt,updatedAt,deliveryType,orderRemark,goodsList,userAddress,pickupStore`。goodsList 按提交顺序含 `spuId,skuId,title,thumb,specInfo,quantity,priceCents`，specInfo 同购物车。快递 userAddress 保存 `id,name,phone,provinceName,cityName,districtName,provinceCode,cityCode,districtCode,detailAddress,fullAddress,addressTag`。自提 pickupStore 保存 `storeId,storeName,storeAddress,storeBusinessHours,pickupName,pickupPhone`，地址按公开门店规则。另一种配送快照为 null。仅详情增加 invoiceData（缺省 null）。仅店长可见 `distributorId,distributorNickName`，未归属时均为 null。订单所有展示信息按购买时快照读取。
- 列表按创建时间降序、ID 升序，传 page、pageSize（默认 1、20，每页至多 100）和可选 [status](../miniprogram/services/order/orderConfig.js)。省略或 ALL 时买家查本人全部，店长查待核款、待发货与待收货。店长另可传 keyword 按订单号进行字面子串搜索。角标为 `[{orderStatus,orderNum}]`，按待支付、待发货、待收货、完成的顺序返回本人各状态计数，缺项计零。

### 分销与推荐

- 本人查询、申请、设置推荐人返回 `id,nickName,avatarUrl,distributorStatus,applicationId,appliedAt,reviewedAt,rejectReason,referrerId,referrerAt`。审核结果和管理分页项省略最后两个推荐字段。id 是用户 ID，申请标识为 UUID。未申请状态为 none，已申请状态为 PENDING、APPROVED、REJECTED，新增记录及接口使用上述大小写，输入严格匹配。升级时保留既有用户字段，分销接口和下单按大小写不敏感读取历史状态，历史待审记录补申请标识。申请、审核、推荐标识和时间缺省 null，拒绝理由缺省 null。
- 仅本人可申请。首次及拒绝后重提生成新申请标识并清空审核信息，待审或已通过时重复申请返回原记录。店长列表按同租户筛选，status 省略或 ALL 时包含三种已申请状态，可指定其中一种。keyword 按昵称字面子串匹配，忽略大小写。按申请时间降序（缺失在后）、ID 升序分页。同租户店长按用户 ID 审核，传 `{applicationId,status,reason?}`，status 为 APPROVED 或 REJECTED。reason 为可选字符串，至多 500 个字符，拒绝时空白或省略取“审核拒绝”，通过时忽略。审核只接受当前待审申请，过期或重复返回 409，用户不存在返回 404。分销审核仅更新分销字段和更新时间，角色始终由管理员权限体系决定。
- 仅本地开发与测试注册按 ID 指定推荐人的路由。来源须是同租户已通过审核的其他用户，缺失或跨租户返回 404，自荐或资格无效返回 409。保存最后一次有效来源及时间。下单重新检查，来源缺失或失效时正常下单且无分销归属，数据库异常则整笔回滚。

## 自建后端第三阶段 · 支付、履约、售后与经营

沿用交易接口的会话、租户、分页、时间与金额约定。所有订单变更均在事务内锁定订单、复核归属和当前状态。格式、数量或金额错误返回 400，缺失、已删除或越权访问他人订单和售后返回 404，角色不足 403，状态冲突 409。响应沿用订单详情或售后详情，另列返回值的操作除外。订单列表和详情补充 `payTime,shippedTime,receiptTime,cancelTime,cancelReason,logistics,isCommented,afterSale`，时间和对象在相应动作前为空，afterSale 含 id、rightsNo、type、status、申请/审核/已退金额与所选行。goodsList 含原 quantity、canceledQuantity 和实际履约数量 fulfillQuantity。删除仅隐藏订单，重复提交原标识也无法重建。

### 人工转账核款

首次创建订单时读取商家私有上传目录的 `transfer.png`（PNG，最多 5 MiB），按 SHA-256 去重保存快照并绑定订单。无文件时开发环境沿用模拟支付，正式环境在建单时返回 409 并提示未配置收款码，保留购物车和库存。文件无效时建单失败。重试、换码、删除源文件和重启均沿用订单原渠道和快照。离线体验使用原模拟流程。

1. 本人订单与查单结果用 `manualTransfer: true` 标识转账。买家在下单、列表和详情付款时进入订单详情，核对金额、复制订单编号。仅本人有效待付单通过 GET /orders/:id/transfer-code 读取快照（base64）。快照异常时提示联系商家，可取消未付单或提交已付凭证。店长账号不能看码或提交截图。
2. 买家 POST /files/transfer 上传一张 PNG、JPEG 或 WebP（最多 5 MiB），以返回的 key 提交 POST /orders/:id/transfer，正文为 {imageId}。仅待付一小时内、应付大于零、本人专用图片可绑定。同单同图可重试，换图或跨单复用冲突。GET /files/transfer/:id 仅本人及同租户店长可读，店长只能读已绑定图。图片按需加载，在页面退出时释放。
3. 提交后进入 PENDING_REVIEW（待核款），保留库存，在买家全部订单及店长订单列表可见。暂停超时关单，禁止取消、再付和发货。店长核对实际入账后在订单列表二次确认，POST /admin/orders/:id/review-transfer，正文为 {received: boolean}，禁止自审。凭证提交前已超时的转账、少付或多付需联系商家核实。
4. 足额到账时，事务内记录核款人与时间，生成一笔 MANUAL- 开头的本地支付流水，按订单应付写入金额和支付时间，进入 PENDING_DELIVERY，参与履约、销售和分销统计。确未到账才可关单，记录 TRANSFER_NOT_RECEIVED，进入 CANCELED_NOT_PAYMENT 并一次性回补库存。两种结果均保留凭证，订单行锁保证互斥，同结果可重试，反向请求返回 409。
5. 人工单通过凭证关联和审核记录校验资金一致性，待核款必须有本人截图且无核款、无支付，核后实付须与应付及核款时间一致。模拟支付、模拟退款和微信通知均不参与，人工订单售后由商家线下核实。下文的模拟支付和售后规则适用于原模拟订单。

### 支付与履约

| 操作者 | 路径与客户端 | 规则 |
| --- | --- | --- |
| 买家 | POST /orders/:id/mock-pay，`payOrder(id,confirm=true)` | 仅开发与测试注册。传布尔 confirm，false 表示退出支付，仍待付。true 只按库内应付记账，生成一笔支付和成功通知，进入 PENDING_DELIVERY。重复确认返回已支付的当前结果。GET /orders/:id/payment（`payment(id)`）返回 status、orderId、payment（为空或含 transactionId、amountCents、paidAt）。冲突或响应丢失后查单，核对支付与订单一致性 |
| 买家 | POST /orders/:id/cancel，`cancelOrder(id,reason)` | 待付可传可选字符串 reason，进入 CANCELED_NOT_PAYMENT。支付后须申请退款。关闭订单和库存回补同事务，仅一次 |
| 买家 | DELETE /orders/:id，`deleteOrder(id)` | 仅已取消或超时可软删，返回 {count:1} |
| 店长 | POST /admin/orders/:id/ship 或 /pickup，PUT /admin/orders/:id/logistics，`shipOrder(id,body)`、`confirmPickup(id,remark)`、`updateLogistics(id,body)` | 快递发货与改物流传 logisticsNo、companyCode、companyName 和可选 remark，自提仅可传 remark。发货或确认提货从待发货转 PENDING_RECEIPT，保存首次发货时间。仅快递待收货可改物流。待发货售后处理中暂停履约 |
| 买家 | POST /orders/:id/confirm，`confirmReceipt(id)` | 空对象。待收货且无进行中售后可进入 COMPLETE |
| 买家 | POST /orders/:id/comments，`commentOrder(id,items)` | 仅已完成订单，一次提交 {items}，每个仍有履约数量的 SKU 一条。传 skuId、commentScore（整数 1 至 5）、可选 commentContent、isAnonymity、images（公开评价图 URL 数组）。按订单快照及本人资料生成公开评价，匿名时用匿名用户和空头像。整批原子写入，返回 {count}，重复 409 |

- 只有创建时间严格早于当前时刻减 1 小时的待付款订单才超时，进入 PAYMENT_TIMEOUT。届时支付请求拒绝并由关单任务处理。主动取消或到期关闭按原数量加回，按 SPU 顺序锁定并重新汇总 SKU，更新编辑版本。发货或自提确认严格超过 10 天，满足手动收货条件时自动完成。API 进程每分钟执行内部巡检，按批处理，两类任务分别推进，锁内重查。失败记录错误，下轮重试。测试用指定时刻直接调用同一入口。
- 模拟资金动作均以库内订单及已成功交易为依据。每单唯一支付、每份售后至多一次成功退款，通知事件 ID 唯一，业务结果和通知一起持久化。已付状态与资金记录冲突返回 409，保留现场供查单核对。真实微信调用与异步回调在第五阶段。

### 售后与库存（方案 A）

路径前缀为 /after-sales，店长使用 /admin/after-sales。买家和店长分别用 `afterSales(query),afterSale(id)` 与 `adminAfterSales(query),adminAfterSale(id)` 请求 GET 列表或 /:id 详情。分页与订单一致，可按 status（省略或 ALL 表示全部）、orderId 筛选，keyword 匹配售后号，创建时间降序、ID 升序。返回 id、rightsNo、orderId、orderNo、type、status、reason、desc、images、items、logistics、applyAmountCents、approvedAmountCents、refundedAmountCents、createdAt、updatedAt，详情附 history（动作、状态、时间、操作者角色、原因及金额）。金额未审核时为 null，未退为 0。items 保存 skuId、quantity 和 resalableQuantity，关联原单商品快照。每单只允许一次申请，包括撤销或拒绝的记录。

| 操作者 | HTTP 操作与客户端 | 条件与结果 |
| --- | --- | --- |
| 买家 | POST /，`applyAfterSale(body)` | 传 orderId、type（10 退货退款或 20 仅退款）、非空 items（skuId、正整数 quantity，按 SKU 唯一且不超过实购）、reason，可选 desc、images 和 applyAmountCents。待发货限仅退款，待收货和完成可选两种。初始 10 待审 |
| 买家 | POST /:id/revoke，`revokeAfterSale(id)` | 空对象，待审撤销转 60 已关闭 |
| 店长 | POST /:id/review，`reviewAfterSale(id,body)` | 待审传布尔 approve、可选 approvedAmountCents 和 remark。拒绝转 60，同意转 20，默认批准申请额，最多为申请额 |
| 买家 | PUT /:id/logistics，`returnLogistics(id,body)` | 已审核退货填写或修改寄回物流，字段同快递发货 |
| 店长 | POST /:id/receive，`receiveReturn(id,body)` | 已审核退货传布尔 abnormal 和可选 remark。正常需运单和 items（每个申请 SKU 的 skuId、resalableQuantity，0 至所申请数量的整数），转 30 已收货。异常转 40，回补量为零 |
| 店长 | POST /:id/mock-refund，`refundAfterSale(id,body)` | 仅开发与测试注册。仅退款须已批准，退货须 30 或 40。传可选 amountCents、remark、result（SUCCESS 默认，FAILED 模拟失败）。改额需备注。失败转 70 退款异常，可重试。成功转 50，重复同额成功请求返回原结果。每次处理保留金额及结果 |
| 店长 | POST /:id/close，`closeAfterSale(id,remark)` | 可选 remark，未完成且未关闭可转 60 |

- 10、20、30、40、70 均阻止手动与自动收货，撤销、拒绝、关闭或失败均不回补。所有退款为正整数分，申请额默认按所选商品快照单价乘件数合计，上限为该合计与实付的较小值。已发货仅退款不补库存，退货仅在成功退款时按确认可售数量补一次，原订单保留履约状态。实际退款默认审核额，店长可备注改额，累计不得超过实付。
- 待发货整单取消的申请、批准和退款额均为实付（含运费），成功后进入 CANCELED_PAYMENT。部分取消按选中数量回补并从履约数量中扣除，剩余商品继续待发货，运费保留，退款不得用尽整单实付。原始订单金额、购买数量始终保留。
- `upload('comment',filePath)` 返回公开评价图，`upload('evidence',filePath)` 返回私有凭证，两者沿用原图片约束和 {key,url} 响应。仅本人可绑定自身对应用途的上传。私有图通过 GET /files/evidence/:id（`evidence(id)`，id 为返回的 key）读取 {mimeType,base64}，仅归属本人或同租户店长授权，静态资源仅开放头像、商品和评价目录。

- 查单针对可读订单返回 200 和 {orderId,status,totalPayAmountCents,payTime,payment,consistent}，人工单另含 manualTransfer。payment 无记录为 null，有记录含成功交易的 transactionId、amountCents、paidAt。待支付、待核款、未付取消、超时应无支付和支付时间；待发货、待收货、完成、已付取消或拒收应有一笔支付，金额与时间分别等于订单应付额与 payTime。冲突置 consistent=false，资金写入和关单返回 409，需核对后再处理。
- 沿用[原支付校验](../cloudfunctions/unifiedOrder/index.js)及[离线模拟](../miniprogram/services/offline/orders.js)，应付 0 分可创建待付单，确认支付返回 400，保留待付供取消或超时回补，不生成资金与通知记录。仅选中合计为零的部分商品无法申请正额退款，返回 400，整单取消按实付含运费。部分取消的实际退款至多为所选商品小计。
- 评价另可按行传 serviceScore 和 logisticsScore（各为 1 至 5 的整数）。公开评论同名返回，省略和历史评论均为 null。
- 售后上传的 key 为 UUID，url 为受保护的 /api/v1/files/evidence/{key}。申请、保存、返回的 images 均为该用途的 key 字符串数组。逐个校验租户、本人、用途及文件存在，已绑定其他售后的凭证返回 409。读取时他人、跨租户、跨用途返回 404。

### 经营报表

店长 GET /admin/reports/overview（`reportOverview()`）按北京时间支付日统计未删除且状态为待发货、待收货或完成的交易，沿用原销售额口径（实付含运费，部分退款保留原销售额），同时列明成功退款与净额。summary 含 day、week（周一至今）、month，各含 orderCount、salesAmountCents、refundedAmountCents、netAmountCents。dayRows 最近 30 日、monthRows 最近 12 个月含当期，按 label（YYYY-MM-DD 或 YYYY-MM）倒序补零。GET /admin/reports/distributors/:id/orders（`distributorOrders(id,query)`）按下单时推荐人 ID 筛选相同有效状态的所有历史订单，按支付时间倒序、ID 升序分页，返回店长订单列表结构。

## 第四阶段 · 小程序接入自建后端

### 构建与数据源

- 沿用原生小程序、TDesign、路由、主包及分包 Service。运行链为页面 → Service → [API 客户端](../miniprogram/services/api/index.js) → NestJS → PostgreSQL。公开模板 `default` 是本机开发入口，使用 touristappid、API 根站点 http://127.0.0.1:3100、预期租户 local。商户从 example 覆盖 API 站点、租户及微信配置。api.origin 只接受 http(s) 协议、主机和可选端口，api.tenant 为非空标识，api.mode 为 development 或 wechat，wechat 要求 HTTPS、有效非游客 AppID 并开启域名检查。开发构建可指定可达地址，关闭开发者工具域名检查。运行配置只含展示配置、客户端身份模式和公开站点信息，服务端持有凭据。
- 保留 `local` 游客租户的离线体验及已有独立缓存，使用本地演示用户、业务处理器和文件保存。数据源由同步命令的租户目录名和合并配置唯一决定，api.tenant 只供核对服务端身份。仅目录名 local 且 AppID 为 touristappid、api.mode 为 development 时生成 demoData，运行期只看生成物有无 demoData 选择离线。目录名 default 和其余非 local 目录的 development 构建均生成 HTTP 版，即使 AppID 为 touristappid 且 api.tenant 为 local。wechat 构建统一生成 HTTPS 版。local 目录的 development 模式配非游客 AppID、wechat 配游客 AppID、地址或模式无效均在写入前报错。后端初始化、镜像与离线构建共用 `data/demo` 的八份分价样本及包内图片，离线转换为元。API 构建统一走 HTTP，断连保留错误、允许重试，禁止回落到演示状态。
- 仓库根目录保存 app.template.json、sitemap.template.json 和 project.config.template.json，避免微信真机编译器将构建模板识别为页面入口。校验合并后的租户配置再生成 miniprogram/ 下的 app.json、sitemap.json、config/runtime.js 和根 project.config.json。模板和生成项目去除两个云函数目录。旧函数、云端部署资料和 SDK 仅作为历史源码保留在运行与打包范围外，安装、同步、CI 和构建无需云端目录、SDK、云函数私有配置或上传脚本。检查主包、分包、配置、安装清单、构建产物的依赖及资源引用，保留租户隔离检查。

### 图片和公开目录缓存

- 上传的商品、轮播、分类图用 UUID 文件名，公开缓存 30 天，头像 7 天，换图产生新 URL。评价上传图沿用协商缓存，售后、转账凭证和收款码使用 private, no-store。
- 后端启动时按文件名排序，将示例 PNG 名称及内容 SHA-256 摘要组成的清单再做 SHA-256，前 16 位小写十六进制作为所有 /api/v1 响应的 X-Mock-Assets-Version。小程序按当前站点最近收到的 wx.request 响应更新版本，含 HTTP 错误。头名忽略大小写，缺失、非法或换站清空，传输失败、上传和旧站点迟到响应跳过更新。仅给无查询的 /assets/mock/ 单层 PNG 路径追加唯一的 ?v=版本，保存时去掉本站前缀及该格式参数。上传、已有查询、外站和私有地址沿用原规则。版本匹配时公开缓存 30 天（avatar- 开头 7 天），其余协商。旧服务和旧客户端可继续使用原路径。
- API 模式仅持久化匿名展示数据和对应版本图地址。首页配置 5 分钟、分类 30 分钟、推荐和商品列表第一页 2 分钟。同店账号共享，按站点、租户、格式版本 v1、类型、完整查询（含有序 ID、分页、价格和排序）隔离。关键词搜索、后续分页和商品详情实时读取。单店保留最近写入的 16 条，单条和整桶序列化均以 240000 个 UTF-16 单元为限，最早写入的先淘汰，单条超限丢弃该键，超过 24 小时不再复用。存储损坏或读写、清除失败记录错误并回源，本次运行隔离故障存储。
- 进入或返回时先显示可用缓存，新鲜时保留已加载分页，过期后后台更新，下拉强制刷新。普通同键请求合并，强刷取代旧请求。首页新配置成功后保留同名分组，移除时选首组，推荐 ID 变化时清空旧商品。刷新期间暂停翻页，首屏成功后替换旧分页，失败只保留相同查询的已有数据，提示重试。切组、筛选和排序按新查询展示。分类选中项越界时回到首项。
- 本机保存首页、增删改分类或商品、补库存、下单、取消订单、审核转账或退款成功后，先失效在途请求再清除本店目录缓存。其他设备的变化随下一次到期刷新或下拉刷新取得。下单按后端价格和库存校验。

### 身份与页面

- 公开首页、分类、商品、评论、门店支持匿名读取。沿用第一阶段字段映射和分组、筛选、分页。公开图片用站点根路径，上传保存前还原为后端相对路径。临时文件经 wx.uploadFile 按用途上传。售后凭证只绑定 key，详情通过鉴权读取，图片在内存中生成临时 URL，刷新或退出详情时释放。上传或保存失败提示并保留原图。服务层负责请求、协议转换及错误传播，页面提供失败提示、可重试操作并区分空结果。
- 开发构建默认 buyer-a，在“我的”切换 buyer-a、buyer-b、manager。选择按站点和租户隔离，重启恢复所选开发身份。切换清除旧内存会话和页面状态，资料、购物车、地址、订单按当前身份重取，沿用第二阶段凭证更新、过期响应拒绝和写操作冲突约定。显示管理入口依据后端角色，接口执行最终权限校验。微信模式下公开浏览商品无需登录，首次进入个人中心时通过 `wx.login` 换码，首次登录自动创建买家账号，之后复用同一微信身份的账号、资料和角色。个人中心并发加载共用登录请求，换码失败显示错误并允许重试。个人中心和购物车恢复期间显示加载状态，失败可重试，首页、列表、详情加购等待恢复结果。主动退出后清除登录记录并跨启动记住退出状态，进入个人中心显示「请登录」。点击个人中心登录、购物车登录或确认加购登录可重建会话，后两者继续当前操作。其他受保护操作提示先去个人中心登录，由用户重新发起。手机号、小程序码、真实物流轨迹、微信支付和退款依第五阶段接入，开发版明确提示其状态，显示已有物流公司和单号。个人中心的「设置推荐人」「分销申请」「帮助中心」保留原展示条件，点击仅提示「功能暂未开放」。店长可继续审核分销，离线版沿用「我的二维码」入口。
- 资料、地址、购物车、订单、售后、评价和管理操作沿用第二、三阶段字段白名单。页面可保留原 ID 别名，HTTP 仅使用对应业务 ID，身份与金额按后端核实。管理编辑保留 SKU 编码、商品 updatedAt 和分销 applicationId，报表显示有效支付、退款和净额。运费预览读取新增的登录接口 GET /api/v1/orders/shipping，返回当前 shippingFeeCents、freeShippingThresholdCents 两个整数分，结算和支付按后端回执。自提独立于快递地址，购物车结算逐行关联 cartId。同一次提交防连点，网络失败重试同一订单内容沿用 submissionId，变更内容生成新标识。模拟支付弹窗按查单金额，退出保留待付，异常查单核实，只有确认已付才显示成功。
- 方案 A 贯穿用户和店长页面。待付可直接取消，已付款按售后审核，发货前整单含运费、部分按选中数量，履约及评价以剩余数量为准。售后进行中暂停相应操作，寄回验收时店长逐 SKU 填可售数量，异常按零，退款改额填写备注。售后号用于展示，变更绑定售后记录 ID。离线演示按原本地快照和处理规则运行。
