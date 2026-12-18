BEGIN;

CREATE TABLE "transfer_code" (
    "hash" TEXT PRIMARY KEY,
    "png" BYTEA NOT NULL
);

CREATE TABLE "manual_transfer" (
    "orderId" TEXT PRIMARY KEY REFERENCES "order"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    "codeHash" TEXT NOT NULL REFERENCES "transfer_code"("hash") ON DELETE RESTRICT ON UPDATE CASCADE,
    "imageId" TEXT UNIQUE REFERENCES "trade_image"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    "submittedAt" TIMESTAMP(3),
    "reviewerId" TEXT REFERENCES "user_info"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    "reviewedAt" TIMESTAMP(3),
    CHECK (("imageId" IS NULL) = ("submittedAt" IS NULL)),
    CHECK (("reviewerId" IS NULL) = ("reviewedAt" IS NULL)),
    CHECK ("reviewedAt" IS NULL OR "submittedAt" IS NOT NULL)
);

COMMIT;
