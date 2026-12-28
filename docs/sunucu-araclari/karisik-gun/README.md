# Karışık gün denemesi

Rastgele ama tekrarlanabilir bir satış günü üretir: set, ek malzeme, üç KDV oranı, indirim, ikram, zayi, iptal, bölünmüş ödeme, bahşiş, ödenmez, yeniden açma, servis ücreti, cari satış ve tahsilat, puan kazanma ve puanla ödeme, paket servis, menü dışı ürün, dövizle ödeme, iki ayrı kasa, kısmi ve tam iade. En sonda kasa sayılır ve gün kapatılır (`close`). Sonra raporların birbirini tutup tutmadığına bakar.

1. `karisik-gun.e2e-spec.ts` dosyasını `apps/api/test/` içine geçici kopyalayın.
2. `TOHUM` (gün), `ADET` (adisyon sayısı) ve `CIKTI` (klasör) ile çalıştırın. `gun-<TOHUM>.json` yazar.
3. `python3 karsilastir.py gun-4.json`. `!!` ile başlayan satır farktır. "kdv adisyon" (ödenmez), "sell tutar" (servis ücreti ürün satışına girmez) ve servisli günde küçük "taxDelta" beklenen farklardır.
