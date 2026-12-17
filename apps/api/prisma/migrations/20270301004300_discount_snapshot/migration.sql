ALTER TABLE payments ADD COLUMN coupon_code text, ADD COLUMN discount_kurus integer NOT NULL DEFAULT 0,
ADD CONSTRAINT payment_coupon_valid CHECK (
  (coupon_code IS NULL AND discount_kurus = 0) OR
  (kind = 'NEW' AND coupon_code IS NOT NULL AND coupon_code ~ '^[A-Z0-9_-]{4,40}$' AND discount_kurus > 0)
);
