-- Numaratör görünümü: özel renkler, logo, ses türü, masa adı, sipariş türü
-- rozetleri ve paket siparişlerin gösterimi. Tablo ve RLS politikası
-- değişmez; yalnız sütun eklenir.
ALTER TABLE pos_order_boards
  ADD COLUMN colors jsonb,
  ADD COLUMN show_logo boolean NOT NULL DEFAULT false,
  ADD COLUMN sound_kind text NOT NULL DEFAULT 'BELL',
  ADD COLUMN show_tables boolean NOT NULL DEFAULT false,
  ADD COLUMN badges jsonb,
  ADD COLUMN delivery_mode text NOT NULL DEFAULT 'INLINE';

ALTER TABLE pos_order_boards
  ADD CONSTRAINT pos_order_boards_sound_kind_check CHECK (sound_kind IN ('BELL', 'CHIME', 'DING', 'TRIPLE')),
  ADD CONSTRAINT pos_order_boards_delivery_mode_check CHECK (delivery_mode IN ('INLINE', 'STRIP', 'HIDDEN'));
