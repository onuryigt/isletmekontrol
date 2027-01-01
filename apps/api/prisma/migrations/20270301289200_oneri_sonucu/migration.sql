-- Misafir siparişinde gösterilen ve alınan "yanına ister misiniz" önerileri.
SET LOCAL lock_timeout = '5s';
ALTER TABLE "pos_qr_requests" ADD COLUMN "offers_shown" UUID[] NOT NULL DEFAULT '{}', ADD COLUMN "offers_taken" UUID[] NOT NULL DEFAULT '{}';
