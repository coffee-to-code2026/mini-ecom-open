BEGIN;

-- AlterTable
ALTER TABLE "user_info" ADD COLUMN     "applicationId" TEXT,
ADD COLUMN     "appliedAt" TIMESTAMP(3),
ADD COLUMN     "referrerAt" TIMESTAMP(3),
ADD COLUMN     "referrerId" TEXT,
ADD COLUMN     "rejectReason" TEXT,
ADD COLUMN     "reviewedAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "order" (
    "id" TEXT NOT NULL,
    "orderNo" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "submissionId" TEXT NOT NULL,
    "requestHash" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING_PAYMENT',
    "deliveryType" INTEGER NOT NULL,
    "userAddress" JSONB,
    "pickupStore" JSONB,
    "orderRemark" TEXT NOT NULL DEFAULT '',
    "invoiceData" JSONB,
    "distributorId" TEXT,
    "distributorNickName" TEXT,
    "totalGoodsCount" INTEGER NOT NULL,
    "totalSalePriceCents" INTEGER NOT NULL,
    "deliveryFeeCents" INTEGER NOT NULL,
    "promotionAmountCents" INTEGER NOT NULL DEFAULT 0,
    "totalPayAmountCents" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "order_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "order_item" (
    "orderId" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "spuId" TEXT NOT NULL,
    "skuId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "thumb" TEXT NOT NULL,
    "specInfo" JSONB NOT NULL,
    "priceCents" INTEGER NOT NULL,
    "quantity" INTEGER NOT NULL,

    CONSTRAINT "order_item_pkey" PRIMARY KEY ("orderId","skuId")
);

-- CreateIndex
CREATE UNIQUE INDEX "order_orderNo_key" ON "order"("orderNo");

-- CreateIndex
CREATE INDEX "order_userId_createdAt_id_idx" ON "order"("userId", "createdAt" DESC, "id");

-- CreateIndex
CREATE INDEX "order_status_createdAt_id_idx" ON "order"("status", "createdAt" DESC, "id");

-- CreateIndex
CREATE UNIQUE INDEX "order_userId_submissionId_key" ON "order"("userId", "submissionId");

-- CreateIndex
CREATE INDEX "order_item_skuId_idx" ON "order_item"("skuId");

-- CreateIndex
CREATE UNIQUE INDEX "order_item_orderId_position_key" ON "order_item"("orderId", "position");

-- CreateIndex
CREATE UNIQUE INDEX "user_info_applicationId_key" ON "user_info"("applicationId");

-- CreateIndex
CREATE INDEX "user_info_tenant_appliedAt_id_idx" ON "user_info"("tenant", "appliedAt", "id");

-- CreateIndex
CREATE INDEX "user_info_referrerId_idx" ON "user_info"("referrerId");

-- AddForeignKey
ALTER TABLE "user_info" ADD CONSTRAINT "user_info_referrerId_fkey" FOREIGN KEY ("referrerId") REFERENCES "user_info"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order" ADD CONSTRAINT "order_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user_info"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_item" ADD CONSTRAINT "order_item_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "order"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_item" ADD CONSTRAINT "order_item_skuId_fkey" FOREIGN KEY ("skuId") REFERENCES "goods_sku"("skuId") ON DELETE RESTRICT ON UPDATE RESTRICT;

UPDATE "user_info" SET "applicationId" = gen_random_uuid()::text
WHERE upper("distributorStatus") = 'PENDING';

ALTER TABLE "order" ADD CONSTRAINT "order_delivery" CHECK (
    ("deliveryType" = 1 AND "userAddress" IS NOT NULL AND "pickupStore" IS NULL) OR
    ("deliveryType" = 2 AND "pickupStore" IS NOT NULL AND "userAddress" IS NULL)
);
ALTER TABLE "order" ADD CONSTRAINT "order_amounts" CHECK (
    "totalGoodsCount" > 0 AND "totalSalePriceCents" >= 0 AND "deliveryFeeCents" >= 0 AND
    "promotionAmountCents" >= 0 AND "totalPayAmountCents" >= 0 AND
    "totalPayAmountCents" = "totalSalePriceCents"::bigint + "deliveryFeeCents" - "promotionAmountCents"
);
ALTER TABLE "order_item" ADD CONSTRAINT "order_item_amounts" CHECK (quantity > 0 AND "priceCents" >= 0);

COMMIT;
