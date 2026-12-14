-- POS-7 · Paket, kanal fiyatı, kurye hesabı ve QR menü
ALTER TABLE "pos_tickets" ADD COLUMN     "channel" TEXT;

CREATE TABLE "pos_delivery_settings" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "settings" JSONB NOT NULL,

    CONSTRAINT "pos_delivery_settings_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "pos_channel_prices" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "channel" TEXT NOT NULL,
    "target" TEXT NOT NULL,
    "price" INTEGER NOT NULL,

    CONSTRAINT "pos_channel_prices_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "pos_customers" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "name" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "phone_hash" TEXT NOT NULL,
    "phone_cipher" TEXT NOT NULL,

    CONSTRAINT "pos_customers_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "pos_addresses" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "customer_id" UUID NOT NULL,
    "address" TEXT NOT NULL,
    "note" TEXT NOT NULL,
    "location" TEXT NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "pos_addresses_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "pos_courier_shifts" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "membership_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "closed_at" TIMESTAMP(3),
    "cash" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "pos_courier_shifts_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "pos_deliveries" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ticket_id" UUID NOT NULL,
    "customer_id" UUID,
    "address_id" UUID,
    "shift_id" UUID,
    "client_op_id" UUID NOT NULL,
    "channel" TEXT NOT NULL,
    "courier" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "payment_channel" TEXT NOT NULL,
    "collected" BOOLEAN NOT NULL DEFAULT false,
    "items" JSONB NOT NULL,
    "note" TEXT NOT NULL,
    "reason" TEXT,
    "timeline" JSONB NOT NULL,
    "commission_bp" INTEGER NOT NULL,
    "cost" INTEGER,
    "promised_at" TIMESTAMP(3),
    "accepted_at" TIMESTAMP(3),
    "kitchen_due" TIMESTAMP(3),
    "kitchen_at" TIMESTAMP(3),
    "completed_at" TIMESTAMP(3),

    CONSTRAINT "pos_deliveries_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "pos_external_orders" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "platform" TEXT NOT NULL,
    "external_id" TEXT NOT NULL,
    "raw" JSONB NOT NULL,
    "delivery_id" UUID NOT NULL,

    CONSTRAINT "pos_external_orders_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "pos_qr_requests" (
    "request_id" UUID NOT NULL,
    "line_id" UUID,
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ticket_id" UUID NOT NULL,
    "item_id" UUID NOT NULL,
    "selection" JSONB NOT NULL,
    "session_hash" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "decided_at" TIMESTAMP(3),

    CONSTRAINT "pos_qr_requests_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "pos_qr_requests_ticket_id_session_hash_request_id_key" ON "pos_qr_requests"("ticket_id", "session_hash", "request_id");

CREATE TABLE "pos_qr_visits" (
    "occupancy_bp" INTEGER,
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "item_id" UUID,
    "session_hash" TEXT NOT NULL,

    CONSTRAINT "pos_qr_visits_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "pos_service_calls" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "kind" TEXT NOT NULL,
    "table_id" UUID,
    "phone_cipher" TEXT,
    "answered_at" TIMESTAMP(3),

    CONSTRAINT "pos_service_calls_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "pos_delivery_settings_account_id_branch_id_idx" ON "pos_delivery_settings"("account_id", "branch_id");

CREATE UNIQUE INDEX "pos_delivery_settings_account_id_branch_id_key" ON "pos_delivery_settings"("account_id", "branch_id");

CREATE INDEX "pos_channel_prices_account_id_branch_id_idx" ON "pos_channel_prices"("account_id", "branch_id");

CREATE UNIQUE INDEX "pos_channel_prices_branch_id_channel_target_key" ON "pos_channel_prices"("branch_id", "channel", "target");

CREATE INDEX "pos_customers_account_id_branch_id_idx" ON "pos_customers"("account_id", "branch_id");

CREATE UNIQUE INDEX "pos_customers_account_id_branch_id_id_key" ON "pos_customers"("account_id", "branch_id", "id");

CREATE UNIQUE INDEX "pos_customers_branch_id_phone_hash_key" ON "pos_customers"("branch_id", "phone_hash");

CREATE INDEX "pos_addresses_account_id_branch_id_idx" ON "pos_addresses"("account_id", "branch_id");

CREATE INDEX "pos_courier_shifts_account_id_branch_id_idx" ON "pos_courier_shifts"("account_id", "branch_id");

CREATE UNIQUE INDEX "pos_courier_shifts_account_id_branch_id_id_key" ON "pos_courier_shifts"("account_id", "branch_id", "id");

CREATE INDEX "pos_deliveries_branch_id_status_created_at_idx" ON "pos_deliveries"("branch_id", "status", "created_at");

CREATE INDEX "pos_deliveries_account_id_branch_id_idx" ON "pos_deliveries"("account_id", "branch_id");

CREATE UNIQUE INDEX "pos_deliveries_account_id_branch_id_id_key" ON "pos_deliveries"("account_id", "branch_id", "id");

CREATE UNIQUE INDEX "pos_deliveries_account_id_ticket_id_key" ON "pos_deliveries"("account_id", "ticket_id");

CREATE UNIQUE INDEX "pos_deliveries_branch_id_client_op_id_key" ON "pos_deliveries"("branch_id", "client_op_id");

CREATE INDEX "pos_external_orders_account_id_branch_id_idx" ON "pos_external_orders"("account_id", "branch_id");

CREATE UNIQUE INDEX "pos_external_orders_branch_id_platform_external_id_key" ON "pos_external_orders"("branch_id", "platform", "external_id");

CREATE INDEX "pos_qr_requests_ticket_id_status_idx" ON "pos_qr_requests"("ticket_id", "status");

CREATE INDEX "pos_qr_requests_account_id_branch_id_idx" ON "pos_qr_requests"("account_id", "branch_id");

CREATE INDEX "pos_qr_visits_account_id_branch_id_idx" ON "pos_qr_visits"("account_id", "branch_id");

CREATE INDEX "pos_service_calls_account_id_branch_id_idx" ON "pos_service_calls"("account_id", "branch_id");

ALTER TABLE "pos_delivery_settings" ADD CONSTRAINT "pos_delivery_settings_account_id_branch_id_fkey" FOREIGN KEY ("account_id", "branch_id") REFERENCES "branches"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "pos_channel_prices" ADD CONSTRAINT "pos_channel_prices_account_id_branch_id_fkey" FOREIGN KEY ("account_id", "branch_id") REFERENCES "branches"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "pos_customers" ADD CONSTRAINT "pos_customers_account_id_branch_id_fkey" FOREIGN KEY ("account_id", "branch_id") REFERENCES "branches"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "pos_addresses" ADD CONSTRAINT "pos_addresses_account_id_branch_id_fkey" FOREIGN KEY ("account_id", "branch_id") REFERENCES "branches"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "pos_addresses" ADD CONSTRAINT "pos_addresses_account_id_branch_id_customer_id_fkey" FOREIGN KEY ("account_id", "branch_id", "customer_id") REFERENCES "pos_customers"("account_id", "branch_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "pos_courier_shifts" ADD CONSTRAINT "pos_courier_shifts_account_id_branch_id_fkey" FOREIGN KEY ("account_id", "branch_id") REFERENCES "branches"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "pos_deliveries" ADD CONSTRAINT "pos_deliveries_account_id_branch_id_fkey" FOREIGN KEY ("account_id", "branch_id") REFERENCES "branches"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "pos_deliveries" ADD CONSTRAINT "pos_deliveries_account_id_ticket_id_fkey" FOREIGN KEY ("account_id", "ticket_id") REFERENCES "pos_tickets"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "pos_deliveries" ADD CONSTRAINT "pos_deliveries_account_id_branch_id_shift_id_fkey" FOREIGN KEY ("account_id", "branch_id", "shift_id") REFERENCES "pos_courier_shifts"("account_id", "branch_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

ALTER TABLE "pos_external_orders" ADD CONSTRAINT "pos_external_orders_account_id_branch_id_fkey" FOREIGN KEY ("account_id", "branch_id") REFERENCES "branches"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "pos_external_orders" ADD CONSTRAINT "pos_external_orders_account_id_branch_id_delivery_id_fkey" FOREIGN KEY ("account_id", "branch_id", "delivery_id") REFERENCES "pos_deliveries"("account_id", "branch_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "pos_qr_requests" ADD CONSTRAINT "pos_qr_requests_account_id_branch_id_fkey" FOREIGN KEY ("account_id", "branch_id") REFERENCES "branches"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "pos_qr_requests" ADD CONSTRAINT "pos_qr_requests_account_id_ticket_id_fkey" FOREIGN KEY ("account_id", "ticket_id") REFERENCES "pos_tickets"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "pos_qr_visits" ADD CONSTRAINT "pos_qr_visits_account_id_branch_id_fkey" FOREIGN KEY ("account_id", "branch_id") REFERENCES "branches"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "pos_service_calls" ADD CONSTRAINT "pos_service_calls_account_id_branch_id_fkey" FOREIGN KEY ("account_id", "branch_id") REFERENCES "branches"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;


ALTER TABLE pos_delivery_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE pos_delivery_settings FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON pos_delivery_settings
  USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());

ALTER TABLE pos_channel_prices ENABLE ROW LEVEL SECURITY;
ALTER TABLE pos_channel_prices FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON pos_channel_prices
  USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());

ALTER TABLE pos_customers ENABLE ROW LEVEL SECURITY;
ALTER TABLE pos_customers FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON pos_customers
  USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());

ALTER TABLE pos_addresses ENABLE ROW LEVEL SECURITY;
ALTER TABLE pos_addresses FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON pos_addresses
  USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());

ALTER TABLE pos_courier_shifts ENABLE ROW LEVEL SECURITY;
ALTER TABLE pos_courier_shifts FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON pos_courier_shifts
  USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());

ALTER TABLE pos_deliveries ENABLE ROW LEVEL SECURITY;
ALTER TABLE pos_deliveries FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON pos_deliveries
  USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());

ALTER TABLE pos_external_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE pos_external_orders FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON pos_external_orders
  USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());

ALTER TABLE pos_qr_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE pos_qr_requests FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON pos_qr_requests
  USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());

ALTER TABLE pos_qr_visits ENABLE ROW LEVEL SECURITY;
ALTER TABLE pos_qr_visits FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON pos_qr_visits
  USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());

ALTER TABLE pos_service_calls ENABLE ROW LEVEL SECURITY;
ALTER TABLE pos_service_calls FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON pos_service_calls
  USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());

CREATE UNIQUE INDEX pos_courier_open ON pos_courier_shifts (branch_id, membership_id) WHERE closed_at IS NULL;
CREATE INDEX pos_kitchen_due ON pos_deliveries (kitchen_due) WHERE kitchen_at IS NULL;
ALTER TABLE pos_deliveries ADD CONSTRAINT pos_payment_channel CHECK (payment_channel IN ('ONLINE','CASH','CARD'));
ALTER TABLE pos_channel_prices ADD CONSTRAINT pos_positive_price CHECK (price >= 0);

-- Zamanlayıcı yalnız işi gelen hesapların kimliğini görür. İş, hesap bağlamında yürür.
CREATE FUNCTION pos_delivery_due_accounts() RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT account_id FROM pos_deliveries WHERE kitchen_at IS NULL AND kitchen_due <= now() AT TIME ZONE 'UTC' AND status = 'ACCEPTED'
  UNION SELECT account_id FROM pos_addresses WHERE expires_at <= now() AT TIME ZONE 'UTC'
  UNION SELECT account_id FROM pos_service_calls WHERE phone_cipher IS NOT NULL AND created_at < (now() AT TIME ZONE 'UTC') - interval '1 day'
$$;
REVOKE ALL ON FUNCTION pos_delivery_due_accounts() FROM PUBLIC;
