-- POS-2: seçim grupları, porsiyon, set menü slotları, hazır notlar ve seçimli
-- adisyon kalemleri (docs/pos-2.md).

-- AlterTable
ALTER TABLE "pos_menu_items" ADD COLUMN     "kind" TEXT NOT NULL DEFAULT 'ITEM';

-- AlterTable
ALTER TABLE "pos_ticket_lines" ADD COLUMN     "as_sale_line" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "config_key" TEXT,
ADD COLUMN     "group_name" TEXT,
ADD COLUMN     "kind" TEXT NOT NULL DEFAULT 'ITEM',
ADD COLUMN     "option_group_id" UUID,
ADD COLUMN     "option_id" UUID,
ADD COLUMN     "parent_line_id" UUID,
ADD COLUMN     "price_delta" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "slot_id" UUID,
ADD COLUMN     "slot_name" TEXT,
ADD COLUMN     "unit_quantity" DECIMAL(12,3);

-- CreateTable
CREATE TABLE "pos_option_groups" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "prompt" TEXT,
    "kind" TEXT NOT NULL DEFAULT 'OPTION',
    "min_select" INTEGER NOT NULL DEFAULT 0,
    "max_select" INTEGER DEFAULT 1,
    "allow_repeat" BOOLEAN NOT NULL DEFAULT false,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "archived_at" TIMESTAMP(3),
    "updated_by_name" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "pos_option_groups_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pos_options" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "group_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "price_delta" INTEGER NOT NULL DEFAULT 0,
    "is_default" BOOLEAN NOT NULL DEFAULT false,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "sale_key" TEXT NOT NULL,
    "barcode" TEXT,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "archived_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "pos_options_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pos_menu_item_option_groups" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "item_id" UUID NOT NULL,
    "group_id" UUID NOT NULL,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pos_menu_item_option_groups_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pos_set_menu_slots" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "prompt" TEXT,
    "min_select" INTEGER NOT NULL DEFAULT 1,
    "max_select" INTEGER NOT NULL DEFAULT 1,
    "allow_repeat" BOOLEAN NOT NULL DEFAULT false,
    "source_category_id" UUID,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "archived_at" TIMESTAMP(3),
    "updated_by_name" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "pos_set_menu_slots_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pos_set_menu_slot_items" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "slot_id" UUID NOT NULL,
    "menu_item_id" UUID NOT NULL,
    "price_delta" INTEGER NOT NULL DEFAULT 0,
    "is_default" BOOLEAN NOT NULL DEFAULT false,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pos_set_menu_slot_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pos_set_menu_item_slots" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "set_item_id" UUID NOT NULL,
    "slot_id" UUID NOT NULL,
    "alternative_group" TEXT,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pos_set_menu_item_slots_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pos_note_presets" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "text" TEXT NOT NULL,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "archived_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "pos_note_presets_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "pos_option_groups_account_id_idx" ON "pos_option_groups"("account_id");

-- CreateIndex
CREATE INDEX "pos_option_groups_business_id_idx" ON "pos_option_groups"("business_id");

-- CreateIndex
CREATE UNIQUE INDEX "pos_option_groups_account_id_id_key" ON "pos_option_groups"("account_id", "id");

-- CreateIndex
CREATE INDEX "pos_options_account_id_idx" ON "pos_options"("account_id");

-- CreateIndex
CREATE INDEX "pos_options_group_id_idx" ON "pos_options"("group_id");

-- CreateIndex
CREATE UNIQUE INDEX "pos_options_account_id_id_key" ON "pos_options"("account_id", "id");

-- CreateIndex
CREATE INDEX "pos_menu_item_option_groups_account_id_idx" ON "pos_menu_item_option_groups"("account_id");

-- CreateIndex
CREATE INDEX "pos_menu_item_option_groups_group_id_idx" ON "pos_menu_item_option_groups"("group_id");

-- CreateIndex
CREATE UNIQUE INDEX "pos_menu_item_option_groups_item_id_group_id_key" ON "pos_menu_item_option_groups"("item_id", "group_id");

-- CreateIndex
CREATE INDEX "pos_set_menu_slots_account_id_idx" ON "pos_set_menu_slots"("account_id");

-- CreateIndex
CREATE INDEX "pos_set_menu_slots_business_id_idx" ON "pos_set_menu_slots"("business_id");

-- CreateIndex
CREATE UNIQUE INDEX "pos_set_menu_slots_account_id_id_key" ON "pos_set_menu_slots"("account_id", "id");

-- CreateIndex
CREATE INDEX "pos_set_menu_slot_items_account_id_idx" ON "pos_set_menu_slot_items"("account_id");

-- CreateIndex
CREATE UNIQUE INDEX "pos_set_menu_slot_items_slot_id_menu_item_id_key" ON "pos_set_menu_slot_items"("slot_id", "menu_item_id");

-- CreateIndex
CREATE INDEX "pos_set_menu_item_slots_account_id_idx" ON "pos_set_menu_item_slots"("account_id");

-- CreateIndex
CREATE INDEX "pos_set_menu_item_slots_slot_id_idx" ON "pos_set_menu_item_slots"("slot_id");

-- CreateIndex
CREATE UNIQUE INDEX "pos_set_menu_item_slots_set_item_id_slot_id_key" ON "pos_set_menu_item_slots"("set_item_id", "slot_id");

-- CreateIndex
CREATE INDEX "pos_note_presets_account_id_idx" ON "pos_note_presets"("account_id");

-- CreateIndex
CREATE INDEX "pos_note_presets_business_id_idx" ON "pos_note_presets"("business_id");

-- CreateIndex
CREATE UNIQUE INDEX "pos_note_presets_account_id_id_key" ON "pos_note_presets"("account_id", "id");

-- CreateIndex
CREATE INDEX "pos_ticket_lines_parent_line_id_idx" ON "pos_ticket_lines"("parent_line_id");

-- AddForeignKey
ALTER TABLE "pos_option_groups" ADD CONSTRAINT "pos_option_groups_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_option_groups" ADD CONSTRAINT "pos_option_groups_account_id_business_id_fkey" FOREIGN KEY ("account_id", "business_id") REFERENCES "businesses"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_options" ADD CONSTRAINT "pos_options_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_options" ADD CONSTRAINT "pos_options_account_id_group_id_fkey" FOREIGN KEY ("account_id", "group_id") REFERENCES "pos_option_groups"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_menu_item_option_groups" ADD CONSTRAINT "pos_menu_item_option_groups_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_menu_item_option_groups" ADD CONSTRAINT "pos_menu_item_option_groups_account_id_item_id_fkey" FOREIGN KEY ("account_id", "item_id") REFERENCES "pos_menu_items"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_menu_item_option_groups" ADD CONSTRAINT "pos_menu_item_option_groups_account_id_group_id_fkey" FOREIGN KEY ("account_id", "group_id") REFERENCES "pos_option_groups"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_set_menu_slots" ADD CONSTRAINT "pos_set_menu_slots_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_set_menu_slots" ADD CONSTRAINT "pos_set_menu_slots_account_id_business_id_fkey" FOREIGN KEY ("account_id", "business_id") REFERENCES "businesses"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_set_menu_slot_items" ADD CONSTRAINT "pos_set_menu_slot_items_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_set_menu_slot_items" ADD CONSTRAINT "pos_set_menu_slot_items_account_id_slot_id_fkey" FOREIGN KEY ("account_id", "slot_id") REFERENCES "pos_set_menu_slots"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_set_menu_slot_items" ADD CONSTRAINT "pos_set_menu_slot_items_account_id_menu_item_id_fkey" FOREIGN KEY ("account_id", "menu_item_id") REFERENCES "pos_menu_items"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_set_menu_item_slots" ADD CONSTRAINT "pos_set_menu_item_slots_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_set_menu_item_slots" ADD CONSTRAINT "pos_set_menu_item_slots_account_id_set_item_id_fkey" FOREIGN KEY ("account_id", "set_item_id") REFERENCES "pos_menu_items"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_set_menu_item_slots" ADD CONSTRAINT "pos_set_menu_item_slots_account_id_slot_id_fkey" FOREIGN KEY ("account_id", "slot_id") REFERENCES "pos_set_menu_slots"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_note_presets" ADD CONSTRAINT "pos_note_presets_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_note_presets" ADD CONSTRAINT "pos_note_presets_account_id_business_id_fkey" FOREIGN KEY ("account_id", "business_id") REFERENCES "businesses"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Alt satır kendi adisyonunun üst satırına bağlıdır.
ALTER TABLE "pos_ticket_lines" ADD CONSTRAINT "pos_ticket_lines_parent_line_id_fkey" FOREIGN KEY ("parent_line_id") REFERENCES "pos_ticket_lines"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Porsiyon barkodu işletmede (arşivlenmemişler arasında) tekildir; ürün barkoduyla çakışması serviste denetlenir.
CREATE UNIQUE INDEX "pos_options_barcode_active" ON "pos_options"("account_id", "barcode") WHERE "archived_at" IS NULL AND "barcode" IS NOT NULL;

-- Hazır not metni işletmede (arşivlenmemişler arasında) tekildir.
CREATE UNIQUE INDEX "pos_note_presets_business_text_active" ON "pos_note_presets"("business_id", lower("text")) WHERE "archived_at" IS NULL;

-- Hesap ayrımı (bkz. ilk migration).
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['pos_option_groups', 'pos_options', 'pos_menu_item_option_groups', 'pos_set_menu_slots',
                           'pos_set_menu_slot_items', 'pos_set_menu_item_slots', 'pos_note_presets']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id())', t);
  END LOOP;
END $$;
