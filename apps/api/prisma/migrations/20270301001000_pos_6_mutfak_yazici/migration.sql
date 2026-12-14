-- POS-6: mutfak, istasyon, KDS, yazıcı, kalıcı ve onaylı yazdırma kuyruğu,
-- cihaz köprüsü, fiş şablonu, yazdırma ayarları, numaratör, müşteri ekranı,
-- garson çağrısı ve etiket (docs/pos-6.md). Göç bandı 20270301001000–1099.

-- AlterTable
ALTER TABLE "pos_tickets" ADD COLUMN     "bill_printed_at" TIMESTAMP(3),
ADD COLUMN     "call_number" TEXT;

-- AlterTable
ALTER TABLE "pos_ticket_lines" ADD COLUMN     "course" INTEGER;

-- CreateTable
CREATE TABLE "pos_stations" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "branch_id" UUID,
    "name" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'KITCHEN',
    "color" TEXT,
    "target_minutes" INTEGER NOT NULL DEFAULT 15,
    "warn_minutes" INTEGER NOT NULL DEFAULT 10,
    "is_default" BOOLEAN NOT NULL DEFAULT false,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "archived_at" TIMESTAMP(3),
    "updated_by_name" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "pos_stations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pos_printers" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'PRINTER',
    "device_type" TEXT NOT NULL DEFAULT 'THERMAL',
    "connection" TEXT NOT NULL DEFAULT 'NETWORK',
    "host" TEXT,
    "port" INTEGER,
    "usb_name" TEXT,
    "bridge_terminal_id" UUID,
    "columns" INTEGER NOT NULL DEFAULT 48,
    "station_id" UUID,
    "backup_printer_id" UUID,
    "is_default" BOOLEAN NOT NULL DEFAULT false,
    "copies" INTEGER NOT NULL DEFAULT 1,
    "settings" JSONB,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "archived_at" TIMESTAMP(3),
    "last_printed_at" TIMESTAMP(3),
    "last_error_at" TIMESTAMP(3),
    "last_error_code" TEXT,
    "last_error" TEXT,
    "updated_by_name" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "pos_printers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pos_station_routes" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "station_id" UUID,
    "printer_id" UUID,
    "menu_item_id" UUID,
    "menu_category_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pos_station_routes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pos_ticket_courses" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "ticket_id" UUID NOT NULL,
    "number" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'HELD',
    "fired_at" TIMESTAMP(3),
    "fired_by_name" TEXT,
    "skipped_at" TIMESTAMP(3),
    "skipped_by_name" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "pos_ticket_courses_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pos_kitchen_orders" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "ticket_id" UUID NOT NULL,
    "station_id" UUID,
    "batch_id" UUID NOT NULL,
    "ticket_number" INTEGER NOT NULL,
    "table_name" TEXT,
    "order_type" TEXT NOT NULL,
    "call_number" TEXT,
    "waiter_name" TEXT,
    "guest_count" INTEGER,
    "ticket_note" TEXT,
    "course" INTEGER,
    "kind" TEXT NOT NULL DEFAULT 'ORDER',
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "sent_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sent_by_name" TEXT NOT NULL,
    "completed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "pos_kitchen_orders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pos_kitchen_items" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "ticket_id" UUID NOT NULL,
    "line_id" UUID NOT NULL,
    "parent_line_id" UUID,
    "station_id" UUID,
    "menu_item_id" UUID,
    "name" TEXT NOT NULL,
    "quantity" DECIMAL(12,3) NOT NULL,
    "detail" JSONB,
    "note" TEXT,
    "course" INTEGER,
    "status" TEXT NOT NULL DEFAULT 'SENT',
    "version" INTEGER NOT NULL DEFAULT 1,
    "sent_at" TIMESTAMP(3),
    "started_at" TIMESTAMP(3),
    "ready_at" TIMESTAMP(3),
    "served_at" TIMESTAMP(3),
    "voided_at" TIMESTAMP(3),
    "void_reason" TEXT,
    "ready_by_name" TEXT,
    "served_by_name" TEXT,
    "change_note" TEXT,
    "changed_at" TIMESTAMP(3),
    "recall_count" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "pos_kitchen_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pos_print_jobs" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "printer_id" UUID NOT NULL,
    "original_printer_id" UUID,
    "kind" TEXT NOT NULL,
    "ticket_id" UUID,
    "kitchen_order_id" UUID,
    "template_id" UUID,
    "template_version" INTEGER,
    "dedupe_key" TEXT,
    "content" TEXT NOT NULL,
    "document" JSONB NOT NULL,
    "copies" INTEGER NOT NULL DEFAULT 1,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "max_attempts" INTEGER NOT NULL DEFAULT 6,
    "fail_streak" INTEGER NOT NULL DEFAULT 0,
    "next_attempt_at" TIMESTAMP(3),
    "dispatched_at" TIMESTAMP(3),
    "received_at" TIMESTAMP(3),
    "printed_at" TIMESTAMP(3),
    "failed_at" TIMESTAMP(3),
    "bridge_terminal_id" UUID,
    "error_code" TEXT,
    "error" TEXT,
    "history" JSONB,
    "created_by_name" TEXT,
    "created_terminal_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "pos_print_jobs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pos_bridges" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "terminal_id" UUID NOT NULL,
    "version" TEXT,
    "platform" TEXT,
    "capabilities" JSONB NOT NULL,
    "last_hello_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_seen_at" TIMESTAMP(3),
    "last_error" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "pos_bridges_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pos_device_commands" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "bridge_terminal_id" UUID,
    "type" TEXT NOT NULL,
    "payload" JSONB,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "result" JSONB,
    "error_code" TEXT,
    "error" TEXT,
    "reason" TEXT,
    "note" TEXT,
    "ticket_id" UUID,
    "payment_method_id" UUID,
    "requested_by_membership_id" UUID,
    "requested_by_name" TEXT,
    "requested_terminal_id" UUID,
    "client_request_id" UUID,
    "sent_at" TIMESTAMP(3),
    "responded_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pos_device_commands_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pos_receipt_templates" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "branch_id" UUID,
    "kind" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "blocks" JSONB NOT NULL,
    "station_ids" UUID[] DEFAULT ARRAY[]::UUID[],
    "is_active" BOOLEAN NOT NULL DEFAULT false,
    "version" INTEGER NOT NULL DEFAULT 1,
    "archived_at" TIMESTAMP(3),
    "updated_by_name" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "pos_receipt_templates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pos_receipt_template_versions" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "template_id" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "blocks" JSONB NOT NULL,
    "created_by_name" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pos_receipt_template_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pos_print_settings" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "settings" JSONB NOT NULL,
    "rules" JSONB,
    "updated_by_name" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "pos_print_settings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pos_branch_infos" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "wifi" JSONB,
    "receipt_footer" TEXT,
    "qr_url" TEXT,
    "updated_by_name" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "pos_branch_infos_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pos_order_boards" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "theme" TEXT NOT NULL DEFAULT 'DARK',
    "ready_minutes" INTEGER NOT NULL DEFAULT 10,
    "sound" BOOLEAN NOT NULL DEFAULT true,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "station_ids" UUID[] DEFAULT ARRAY[]::UUID[],
    "channels" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "key_prefix" TEXT NOT NULL,
    "key_hash" TEXT NOT NULL,
    "key_rotated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_seen_at" TIMESTAMP(3),
    "archived_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "pos_order_boards_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pos_slides" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "branch_id" UUID,
    "kind" TEXT NOT NULL,
    "title" TEXT,
    "file_key" TEXT,
    "mime" TEXT,
    "size_bytes" INTEGER,
    "menu_item_id" UUID,
    "duration_sec" INTEGER NOT NULL DEFAULT 5,
    "starts_at" TIMESTAMP(3),
    "ends_at" TIMESTAMP(3),
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "archived_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "pos_slides_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pos_customer_displays" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "terminal_id" UUID NOT NULL,
    "source_terminal_id" UUID,
    "ticket_id" UUID,
    "mode" TEXT NOT NULL DEFAULT 'IDLE',
    "data" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "pos_customer_displays_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pos_waiter_calls" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "table_id" UUID,
    "table_name" TEXT,
    "ticket_id" UUID,
    "kind" TEXT NOT NULL DEFAULT 'WAITER',
    "source" TEXT NOT NULL DEFAULT 'TERMINAL',
    "button_code" TEXT,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "ack_at" TIMESTAMP(3),
    "ack_by_name" TEXT,
    "done_at" TIMESTAMP(3),
    "response_ms" INTEGER,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pos_waiter_calls_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pos_call_buttons" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "label" TEXT,
    "table_id" UUID,
    "kind" TEXT NOT NULL DEFAULT 'WAITER',
    "last_pressed_at" TIMESTAMP(3),
    "archived_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "pos_call_buttons_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pos_label_prints" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "branch_id" UUID,
    "menu_item_id" UUID NOT NULL,
    "price" INTEGER NOT NULL,
    "printed_by_name" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pos_label_prints_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "pos_stations_account_id_idx" ON "pos_stations"("account_id");

-- CreateIndex
CREATE INDEX "pos_stations_business_id_idx" ON "pos_stations"("business_id");

-- CreateIndex
CREATE UNIQUE INDEX "pos_stations_account_id_id_key" ON "pos_stations"("account_id", "id");

-- CreateIndex
CREATE INDEX "pos_printers_account_id_idx" ON "pos_printers"("account_id");

-- CreateIndex
CREATE INDEX "pos_printers_branch_id_idx" ON "pos_printers"("branch_id");

-- CreateIndex
CREATE UNIQUE INDEX "pos_printers_account_id_id_key" ON "pos_printers"("account_id", "id");

-- CreateIndex
CREATE INDEX "pos_station_routes_account_id_idx" ON "pos_station_routes"("account_id");

-- CreateIndex
CREATE INDEX "pos_station_routes_business_id_idx" ON "pos_station_routes"("business_id");

-- CreateIndex
CREATE INDEX "pos_station_routes_menu_item_id_idx" ON "pos_station_routes"("menu_item_id");

-- CreateIndex
CREATE INDEX "pos_station_routes_menu_category_id_idx" ON "pos_station_routes"("menu_category_id");

-- CreateIndex
CREATE INDEX "pos_ticket_courses_account_id_idx" ON "pos_ticket_courses"("account_id");

-- CreateIndex
CREATE UNIQUE INDEX "pos_ticket_courses_ticket_id_number_key" ON "pos_ticket_courses"("ticket_id", "number");

-- CreateIndex
CREATE INDEX "pos_kitchen_orders_account_id_idx" ON "pos_kitchen_orders"("account_id");

-- CreateIndex
CREATE INDEX "pos_kitchen_orders_branch_id_status_sent_at_idx" ON "pos_kitchen_orders"("branch_id", "status", "sent_at");

-- CreateIndex
CREATE INDEX "pos_kitchen_orders_ticket_id_idx" ON "pos_kitchen_orders"("ticket_id");

-- CreateIndex
CREATE INDEX "pos_kitchen_items_account_id_idx" ON "pos_kitchen_items"("account_id");

-- CreateIndex
CREATE INDEX "pos_kitchen_items_branch_id_status_idx" ON "pos_kitchen_items"("branch_id", "status");

-- CreateIndex
CREATE INDEX "pos_kitchen_items_ticket_id_idx" ON "pos_kitchen_items"("ticket_id");

-- CreateIndex
CREATE INDEX "pos_kitchen_items_line_id_idx" ON "pos_kitchen_items"("line_id");

-- CreateIndex
CREATE INDEX "pos_print_jobs_account_id_idx" ON "pos_print_jobs"("account_id");

-- CreateIndex
CREATE INDEX "pos_print_jobs_branch_id_status_next_attempt_at_idx" ON "pos_print_jobs"("branch_id", "status", "next_attempt_at");

-- CreateIndex
CREATE INDEX "pos_print_jobs_ticket_id_idx" ON "pos_print_jobs"("ticket_id");

-- CreateIndex
CREATE INDEX "pos_print_jobs_printer_id_status_idx" ON "pos_print_jobs"("printer_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "pos_print_jobs_account_id_dedupe_key_key" ON "pos_print_jobs"("account_id", "dedupe_key");

-- CreateIndex
CREATE UNIQUE INDEX "pos_bridges_terminal_id_key" ON "pos_bridges"("terminal_id");

-- CreateIndex
CREATE INDEX "pos_bridges_account_id_idx" ON "pos_bridges"("account_id");

-- CreateIndex
CREATE INDEX "pos_bridges_branch_id_idx" ON "pos_bridges"("branch_id");

-- CreateIndex
CREATE INDEX "pos_device_commands_account_id_idx" ON "pos_device_commands"("account_id");

-- CreateIndex
CREATE INDEX "pos_device_commands_branch_id_type_created_at_idx" ON "pos_device_commands"("branch_id", "type", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "pos_device_commands_account_id_client_request_id_key" ON "pos_device_commands"("account_id", "client_request_id");

-- CreateIndex
CREATE INDEX "pos_receipt_templates_account_id_idx" ON "pos_receipt_templates"("account_id");

-- CreateIndex
CREATE INDEX "pos_receipt_templates_business_id_kind_idx" ON "pos_receipt_templates"("business_id", "kind");

-- CreateIndex
CREATE UNIQUE INDEX "pos_receipt_templates_account_id_id_key" ON "pos_receipt_templates"("account_id", "id");

-- CreateIndex
CREATE INDEX "pos_receipt_template_versions_account_id_idx" ON "pos_receipt_template_versions"("account_id");

-- CreateIndex
CREATE UNIQUE INDEX "pos_receipt_template_versions_template_id_version_key" ON "pos_receipt_template_versions"("template_id", "version");

-- CreateIndex
CREATE UNIQUE INDEX "pos_print_settings_business_id_key" ON "pos_print_settings"("business_id");

-- CreateIndex
CREATE INDEX "pos_print_settings_account_id_idx" ON "pos_print_settings"("account_id");

-- CreateIndex
CREATE UNIQUE INDEX "pos_print_settings_account_id_business_id_key" ON "pos_print_settings"("account_id", "business_id");

-- CreateIndex
CREATE UNIQUE INDEX "pos_branch_infos_branch_id_key" ON "pos_branch_infos"("branch_id");

-- CreateIndex
CREATE INDEX "pos_branch_infos_account_id_idx" ON "pos_branch_infos"("account_id");

-- CreateIndex
CREATE UNIQUE INDEX "pos_branch_infos_account_id_branch_id_key" ON "pos_branch_infos"("account_id", "branch_id");

-- CreateIndex
CREATE UNIQUE INDEX "pos_order_boards_key_hash_key" ON "pos_order_boards"("key_hash");

-- CreateIndex
CREATE INDEX "pos_order_boards_account_id_idx" ON "pos_order_boards"("account_id");

-- CreateIndex
CREATE INDEX "pos_order_boards_branch_id_idx" ON "pos_order_boards"("branch_id");

-- CreateIndex
CREATE INDEX "pos_slides_account_id_idx" ON "pos_slides"("account_id");

-- CreateIndex
CREATE INDEX "pos_slides_business_id_idx" ON "pos_slides"("business_id");

-- CreateIndex
CREATE UNIQUE INDEX "pos_customer_displays_terminal_id_key" ON "pos_customer_displays"("terminal_id");

-- CreateIndex
CREATE INDEX "pos_customer_displays_account_id_idx" ON "pos_customer_displays"("account_id");

-- CreateIndex
CREATE INDEX "pos_customer_displays_source_terminal_id_idx" ON "pos_customer_displays"("source_terminal_id");

-- CreateIndex
CREATE INDEX "pos_waiter_calls_account_id_idx" ON "pos_waiter_calls"("account_id");

-- CreateIndex
CREATE INDEX "pos_waiter_calls_branch_id_status_created_at_idx" ON "pos_waiter_calls"("branch_id", "status", "created_at");

-- CreateIndex
CREATE INDEX "pos_call_buttons_account_id_idx" ON "pos_call_buttons"("account_id");

-- CreateIndex
CREATE UNIQUE INDEX "pos_call_buttons_branch_id_code_key" ON "pos_call_buttons"("branch_id", "code");

-- CreateIndex
CREATE INDEX "pos_label_prints_account_id_idx" ON "pos_label_prints"("account_id");

-- CreateIndex
CREATE INDEX "pos_label_prints_business_id_menu_item_id_created_at_idx" ON "pos_label_prints"("business_id", "menu_item_id", "created_at");

-- AddForeignKey
ALTER TABLE "pos_stations" ADD CONSTRAINT "pos_stations_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_stations" ADD CONSTRAINT "pos_stations_account_id_business_id_fkey" FOREIGN KEY ("account_id", "business_id") REFERENCES "businesses"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_printers" ADD CONSTRAINT "pos_printers_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_printers" ADD CONSTRAINT "pos_printers_account_id_branch_id_fkey" FOREIGN KEY ("account_id", "branch_id") REFERENCES "branches"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_printers" ADD CONSTRAINT "pos_printers_station_id_fkey" FOREIGN KEY ("station_id") REFERENCES "pos_stations"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_printers" ADD CONSTRAINT "pos_printers_backup_printer_id_fkey" FOREIGN KEY ("backup_printer_id") REFERENCES "pos_printers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_station_routes" ADD CONSTRAINT "pos_station_routes_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_station_routes" ADD CONSTRAINT "pos_station_routes_station_id_fkey" FOREIGN KEY ("station_id") REFERENCES "pos_stations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_station_routes" ADD CONSTRAINT "pos_station_routes_printer_id_fkey" FOREIGN KEY ("printer_id") REFERENCES "pos_printers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_ticket_courses" ADD CONSTRAINT "pos_ticket_courses_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_kitchen_orders" ADD CONSTRAINT "pos_kitchen_orders_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_kitchen_items" ADD CONSTRAINT "pos_kitchen_items_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_kitchen_items" ADD CONSTRAINT "pos_kitchen_items_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "pos_kitchen_orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_print_jobs" ADD CONSTRAINT "pos_print_jobs_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_bridges" ADD CONSTRAINT "pos_bridges_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_device_commands" ADD CONSTRAINT "pos_device_commands_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_receipt_templates" ADD CONSTRAINT "pos_receipt_templates_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_receipt_templates" ADD CONSTRAINT "pos_receipt_templates_account_id_business_id_fkey" FOREIGN KEY ("account_id", "business_id") REFERENCES "businesses"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_receipt_template_versions" ADD CONSTRAINT "pos_receipt_template_versions_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_receipt_template_versions" ADD CONSTRAINT "pos_receipt_template_versions_template_id_fkey" FOREIGN KEY ("template_id") REFERENCES "pos_receipt_templates"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_print_settings" ADD CONSTRAINT "pos_print_settings_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_print_settings" ADD CONSTRAINT "pos_print_settings_account_id_business_id_fkey" FOREIGN KEY ("account_id", "business_id") REFERENCES "businesses"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_branch_infos" ADD CONSTRAINT "pos_branch_infos_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_branch_infos" ADD CONSTRAINT "pos_branch_infos_account_id_branch_id_fkey" FOREIGN KEY ("account_id", "branch_id") REFERENCES "branches"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_order_boards" ADD CONSTRAINT "pos_order_boards_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_order_boards" ADD CONSTRAINT "pos_order_boards_account_id_branch_id_fkey" FOREIGN KEY ("account_id", "branch_id") REFERENCES "branches"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_slides" ADD CONSTRAINT "pos_slides_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_slides" ADD CONSTRAINT "pos_slides_account_id_business_id_fkey" FOREIGN KEY ("account_id", "business_id") REFERENCES "businesses"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_customer_displays" ADD CONSTRAINT "pos_customer_displays_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_waiter_calls" ADD CONSTRAINT "pos_waiter_calls_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_call_buttons" ADD CONSTRAINT "pos_call_buttons_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_label_prints" ADD CONSTRAINT "pos_label_prints_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Göçten önce kayda geçmiş kalemler mutfağa gitmiş sayılmaz (mutfak kaydı yok);
-- bundan sonra gönderilenler mutfak kalemi alır.

-- Hesap ayrımı (bkz. ilk migration).
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['pos_stations', 'pos_printers', 'pos_station_routes', 'pos_ticket_courses', 'pos_kitchen_orders', 'pos_kitchen_items', 'pos_print_jobs', 'pos_bridges', 'pos_device_commands', 'pos_receipt_templates', 'pos_receipt_template_versions', 'pos_print_settings', 'pos_branch_infos', 'pos_order_boards', 'pos_slides', 'pos_customer_displays', 'pos_waiter_calls', 'pos_call_buttons', 'pos_label_prints']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id())', t);
  END LOOP;
END $$;

-- Numaratör TV ekranı oturumsuz açılır: gizli anahtarın özeti → pano (hesap seçilmeden).
CREATE FUNCTION pos_board_resolve(hash text)
  RETURNS TABLE (board_id uuid, account_id uuid, branch_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS
  $$
    SELECT b."id", b."account_id", b."branch_id"
    FROM "pos_order_boards" b
    WHERE b."key_hash" = hash AND b."archived_at" IS NULL
  $$;
REVOKE ALL ON FUNCTION pos_board_resolve(text) FROM PUBLIC;

-- Hazır rollerin yeni yetkisi: para çekmecesini elle (satışsız) açmak.
ALTER TABLE "role_permissions" NO FORCE ROW LEVEL SECURITY;
INSERT INTO "role_permissions" ("id", "account_id", "role_id", "permission", "scope")
SELECT gen_random_uuid(), r."account_id", r."id", p.permission, p.scope::"PermissionScope"
FROM "roles" r
JOIN (VALUES
  ('OWNER', 'POS_CASH_DRAWER', 'ACCOUNT'),
  ('BUSINESS_MANAGER', 'POS_CASH_DRAWER', 'BUSINESS'),
  ('BRANCH_MANAGER', 'POS_CASH_DRAWER', 'BRANCH'),
  ('SHIFT_LEAD', 'POS_CASH_DRAWER', 'BRANCH')
) AS p(template, permission, scope)
  ON (p.template = 'OWNER' AND r."is_owner") OR (p.template <> 'OWNER' AND r."template_key" = p.template)
ON CONFLICT ("role_id", "permission") DO NOTHING;
ALTER TABLE "role_permissions" FORCE ROW LEVEL SECURITY;
