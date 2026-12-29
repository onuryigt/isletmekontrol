-- Mahallesiz bölge: mahallesi hiçbir bölgede yazmayan bütün adresler. Şubede açık olanı en çok bir tanedir.
-- Kilit kısa beklenir; alınamazsa geçiş hiçbir şey değiştirmeden durur ve yeniden denenir.
SELECT set_config('lock_timeout', '10s', true);
ALTER TABLE pos_delivery_zones
  DROP CONSTRAINT pos_delivery_zones_neighborhoods_check,
  ADD CONSTRAINT pos_delivery_zones_neighborhoods_check CHECK (cardinality(neighborhoods) <= 200);
CREATE UNIQUE INDEX pos_delivery_zones_branch_id_everywhere_key ON pos_delivery_zones(branch_id) WHERE active AND cardinality(neighborhoods) = 0;
