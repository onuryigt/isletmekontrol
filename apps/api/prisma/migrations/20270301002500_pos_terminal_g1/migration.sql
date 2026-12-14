ALTER TABLE "pos_ticket_lines" ADD COLUMN "measured_kg" DECIMAL(14,5);

-- Cihaz henüz bir hesaba ait değil. Eşlemeden sonra da hesap ya da terminal bilgisi yazılmaz.
CREATE TABLE "pos_activations" (
  "code_hash" TEXT PRIMARY KEY,
  "token_hash" TEXT NOT NULL UNIQUE,
  "expires_at" TIMESTAMP(3) NOT NULL,
  "used" BOOLEAN NOT NULL DEFAULT false
);
CREATE INDEX "pos_activations_expires_at_idx" ON "pos_activations" ("expires_at");
