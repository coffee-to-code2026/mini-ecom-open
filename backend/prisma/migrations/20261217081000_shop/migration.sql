BEGIN;

-- CreateTable
CREATE TABLE "user_info" (
    "id" TEXT NOT NULL,
    "tenant" TEXT NOT NULL,
    "identity" TEXT NOT NULL,
    "role" TEXT NOT NULL DEFAULT 'buyer',
    "distributorStatus" TEXT NOT NULL DEFAULT 'none',
    "nickName" TEXT NOT NULL DEFAULT '微信用户',
    "gender" INTEGER NOT NULL DEFAULT 0,
    "avatarUrl" TEXT NOT NULL DEFAULT '',
    "phoneNumber" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "user_info_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "address" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "provinceName" TEXT NOT NULL,
    "provinceCode" TEXT NOT NULL DEFAULT '',
    "cityName" TEXT NOT NULL,
    "cityCode" TEXT NOT NULL DEFAULT '',
    "districtName" TEXT NOT NULL,
    "districtCode" TEXT NOT NULL DEFAULT '',
    "detailAddress" TEXT NOT NULL,
    "fullAddress" TEXT NOT NULL,
    "addressTag" TEXT NOT NULL DEFAULT '',
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "isValid" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "address_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cart" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "skuId" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    "isSelected" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "cart_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "user_info_tenant_identity_key" ON "user_info"("tenant", "identity");

-- CreateIndex
CREATE INDEX "address_userId_isValid_idx" ON "address"("userId", "isValid");

-- CreateIndex
CREATE INDEX "cart_skuId_idx" ON "cart"("skuId");

-- CreateIndex
CREATE UNIQUE INDEX "cart_userId_skuId_key" ON "cart"("userId", "skuId");

-- AddForeignKey
ALTER TABLE "comments" ADD CONSTRAINT "comments_uid_fkey" FOREIGN KEY ("uid") REFERENCES "user_info"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "address" ADD CONSTRAINT "address_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user_info"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cart" ADD CONSTRAINT "cart_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user_info"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cart" ADD CONSTRAINT "cart_skuId_fkey" FOREIGN KEY ("skuId") REFERENCES "goods_sku"("skuId") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE UNIQUE INDEX "address_one_default" ON "address"("userId") WHERE "isValid" AND "isDefault";
ALTER TABLE "cart" ADD CONSTRAINT "cart_quantity_positive" CHECK ("quantity" > 0);

COMMIT;
