-- Kasada okutulup hiçbir üründe bulunamayan barkodlar: şube başına barkodun kaç kez okutulduğu. Kişi ve adisyon yazılmaz.
-- Eski sürüm okumaz ve yazmaz.
CREATE TABLE "pos_unknown_barcodes" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "barcode" TEXT NOT NULL,
    "scans" INTEGER NOT NULL DEFAULT 1,
    "last_at" TIMESTAMP(3) NOT NULL,
    "hidden" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "pos_unknown_barcodes_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "pos_unknown_barcodes_account_id_branch_id_barcode_key" ON "pos_unknown_barcodes"("account_id", "branch_id", "barcode");

ALTER TABLE "pos_unknown_barcodes" ADD CONSTRAINT "pos_unknown_barcodes_account_id_branch_id_fkey" FOREIGN KEY ("account_id", "branch_id") REFERENCES "branches"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "pos_unknown_barcodes" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "pos_unknown_barcodes" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "pos_unknown_barcodes" USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());
