-- k-mobil üçüncü geçiş: uygulamadan gel-al siparişi (paket sipariş altyapısı), uygulama ödemesinin
-- adisyona "Mobil ödeme" olarak işlenmesi ve hediye teslim kodunun satış ekranında okunması.

-- Uygulama siparişi: masa (QR isteği) ya da gel-al (paket siparişi). Gel-alda QR isteği yoktur.
ALTER TABLE "mobile_orders" ALTER COLUMN "qr_request_id" DROP NOT NULL;
ALTER TABLE "mobile_orders" ADD COLUMN "kind" TEXT NOT NULL DEFAULT 'TABLE';
ALTER TABLE "mobile_orders" ADD COLUMN "delivery_id" UUID;
ALTER TABLE "mobile_orders" ADD COLUMN "client_op_id" UUID;
ALTER TABLE "mobile_orders" ADD COLUMN "ready_notified_at" TIMESTAMP(3);
ALTER TABLE "mobile_orders" ADD CONSTRAINT "mobile_orders_kind_check" CHECK ("kind" IN ('TABLE', 'PICKUP'));
ALTER TABLE "mobile_orders" ADD CONSTRAINT "mobile_orders_kind_ref_check" CHECK (("kind" = 'TABLE' AND "qr_request_id" IS NOT NULL) OR ("kind" = 'PICKUP' AND "delivery_id" IS NOT NULL AND "client_op_id" IS NOT NULL));
CREATE UNIQUE INDEX "mobile_orders_client_op_key" ON "mobile_orders"("account_id", "client_op_id");
CREATE INDEX "mobile_orders_ready_idx" ON "mobile_orders"("kind", "ready_notified_at");

-- Uygulama ödemesi hangi adisyona işlendi (çift işlemeyi engeller: bir ödeme bir adisyon ödemesine).
ALTER TABLE "mobile_payments" ADD COLUMN "ticket_id" UUID;
ALTER TABLE "mobile_payments" ADD COLUMN "ticket_payment_id" UUID;
ALTER TABLE "mobile_payments" ADD COLUMN "posted_at" TIMESTAMP(3);
ALTER TABLE "mobile_payments" ADD COLUMN "post_error" TEXT;
CREATE UNIQUE INDEX "mobile_payments_ticket_payment_key" ON "mobile_payments"("ticket_payment_id");
CREATE INDEX "mobile_payments_post_idx" ON "mobile_payments"("status", "posted_at");

-- Hediye ürünü satış ekranında hangi ürünle adisyona eklenir; teslim edilen kodun adisyonu ve kalemi.
ALTER TABLE "mobile_gift_products" ADD COLUMN "menu_item_id" UUID;
ALTER TABLE "mobile_gift_redemptions" ADD COLUMN "ticket_id" UUID;
ALTER TABLE "mobile_gift_redemptions" ADD COLUMN "ticket_line_id" UUID;

-- Hazır bildirimi gönderim kaydına "ORDER" türüyle düşer.
ALTER TABLE "mobile_push_deliveries" DROP CONSTRAINT "mobile_push_deliveries_kind_check";
ALTER TABLE "mobile_push_deliveries" ADD CONSTRAINT "mobile_push_deliveries_kind_check" CHECK ("kind" IN ('CAMPAIGN', 'GIFT', 'AUTO', 'REPLY', 'REDEMPTION', 'ORDER'));

-- Saatin işleyeceği hesaplar: ek olarak hazır bildirimi bekleyen gel-al siparişi ve adisyona işlenmemiş ödeme.
CREATE OR REPLACE FUNCTION mobile_due_accounts() RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT account_id FROM mobile_push_campaigns WHERE status IN ('QUEUED', 'SENDING')
  UNION
  SELECT account_id FROM mobile_auto_rules WHERE active
  UNION
  SELECT account_id FROM mobile_gift_redemptions WHERE status = 'ISSUED' AND expires_at < now() AT TIME ZONE 'UTC'
  UNION
  SELECT account_id FROM mobile_orders WHERE kind = 'PICKUP' AND ready_notified_at IS NULL AND created_at > (now() AT TIME ZONE 'UTC') - interval '2 days'
  UNION
  SELECT account_id FROM mobile_payments WHERE status = 'PAID' AND ticket_id IS NOT NULL AND posted_at IS NULL AND created_at > (now() AT TIME ZONE 'UTC') - interval '2 days'
$$;
REVOKE ALL ON FUNCTION mobile_due_accounts() FROM PUBLIC;
