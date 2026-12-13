# 13 · REA ile yeniden inceleme

Tarih: 2026-12-13, 23:30–23:50.

Araç:
- REA 7.1.0, Claude Code yeniden başladıktan sonra MCP üzerinden (285 araç açık). Doğrulama `binary_session` ile yapıldı.
- Hopper sağlayıcısı hazır. Ghidra 12.1.4 desteklenmiyor (REA ≥12.2 istiyor); bu iş için gerekli değil.

Yöntem:
- İşletme sahibinin Chrome'una dokunulmadı.
- Ayrı, boş profilli ve ekransız bir Chrome açıldı (yerel hata ayıklama kapısı). Giriş ve PIN girilmedi; bu yüzden yalnız oturum gerektirmeyen sayfalar yüklendi:
  - `kardoapp.com/pos_react` (PIN ekranı)
  - `venue.kardopos.com/auth` (giriş ekranı)
- Bu sayfaların indirdiği JavaScript paketleri REA'nın `analyze_web_bundle` aracıyla statik olarak çözümlendi.

Kayıt: Kardo'da yeni kayıt açılmadı. Kod kopyalanmadı; kaynak haritası istenmedi (`fetch_source_maps: false`). Raporda yalnız yol ve olay adları var.

## REA araçları ve ne verdikleri

| Araç | Hedef | Sonuç | Evidence |
|---|---|---|---|
| `binary_session` | — | Sunucu 7.1.0 çalışıyor; web, JS ve Hopper araçları açık | — |
| `list_browser_targets` | ekransız Chrome | POS sekmesi bulundu | ev_ef672a4e… |
| `analyze_web_bundle` (varsayılan ayar) | pos_react | Takma ad durum sınırında (524 288) durdu, bulgu 0 | ev_862d4d73… |
| `update_analysis_settings` | — | Durum sınırı 4 194 304, bellek 12 GB, süre 15 dk | — |
| `analyze_web_bundle` (yükseltilmiş) | pos_react | 2 parça, 754 629 AST düğümü, 19 rota, 18 çıkarım | ev_24e38afc… |
| `analyze_web_bundle` (yükseltilmiş) | venue.kardopos.com | 97 parça, 486 yol (484'ü `/venue_api/v1/…`), Vite + React + Sentry | ev_7270c219… |
| `export_evidence_bundle` | — | Kanıt dosyaları yerelde (depoya konmadı) | — |

## REA ile öncekinden farklı ne öğrenildi

### Yeni bulgular

1. **Yazdırma sunucu kuyruğuyla çalışıyor.**
   - Satış ekranı SignalR hub'ına bağlanıyor ve her cihaz için `JoinDevice` çağırıyor.
   - Hub'dan `print_job` ve `pos_device_command` olaylarını dinliyor.
   - Açılışta ve yeniden bağlanınca bekleyen işleri `GET print_jobs` ile çekiyor.
   - İşi yerel ana uygulamaya (Android/Windows kabuğu) iletip `PUT print_jobs/:id` ile onaylıyor; başarısız olursa 3 sn sonra yeniden deniyor.
   - Tarayıcıda ana uygulama yoksa iş "beklemede" kalıyor. Bu, pos/12'de hiç çıktı görülmemesini açıklıyor: web POS tek başına yazdıramıyor.
2. **Tek dokunuşla ödeme.** Ödeme yöntemi düğmesi doğrudan `/payment/:masa/:adisyon?payAllWithPm=<yöntem>` adresine gidiyor, tutarın tamamını o yöntemle kapatıyor.
3. **Cihaz kimliği.** İstekler isteğe bağlı bir `Custom-User-Agent` başlığı taşıyor (iPOS cihaz tanıtıcısı, geliştirme anahtarı). Masa sıralama tercihi tarayıcıda (`table_order`) saklanıyor.
4. **Hata izleme.** Satış ekranı hataları Rollbar'a, yeni panel Sentry'ye gönderiyor.
5. **Yeni panelin POS'a bağlı API yüzeyi**, girişsiz çıkarıldı (yalnız yol adları):
   - **Onay ve uzaktan işlem:** `pos_action_requests`, `pos_approval_settings`
   - **Cihaz ve donanım:** `pos_devices`, `devices`, `pos_credentials`, `printers` (+move), `stations` (+seed_defaults)
   - **Fiş şablonu tasarımcısı:** `receipt_templates`, `receipt_templates/preview`, `receipt_templates/schema`
   - **Adisyon denetimi:** `receipts/amount_mismatches`, `receipts/daily_report`, `receipts/daily_summary`, `receipts/sap_excel`, `reports/network_amount_mismatches`
   - **Kasa:** `register_closings` (+summary), `register_closing_banks`, `register_opening_logs`, `restaurant_transactions` (+banks, export)
   - **Masa ve menü:** `table_color_timers`, `timed_discounts`, `happy_hours`, `pos_campaigns`, `shop_discounts`, `discount_types`, `pre_defined_notes`, `product_sold_outs`, `product_variants` (+override_activity), `product_packages`, `product_pos_types`
   - **Müşteri ekranları:** `order_status_boards`, `kiosk_sliders`, `pay_screen_sliders`
   - **Fire:** `wasted_products` (+bulk_create, grouped)
   - **Raporlar:** `complimentary_items` (ikram), `couvert_summary` (kuver), `removed_products_summary` (iptal), `network_cancellations`, `price_changes`, `table_summary`, `staff_sales_summary`, `sell_count_by_hour`, `channel_breakdown`, `wasted_products_summary` ve 60'tan fazla rapor daha
   - **Mali:** `restaurant_tsm_configs`
   - **Paket entegrasyonları:** `getir_configs`, `yemek_sepeti_configs`, `trendyol_configs`, `migros_configs`, `fuudy_configs`, `delivery_hero_configs`, `hesap_kurye_config`, `maxi_jet_config`, `courier_integrations`, `delivery_requests` (+stats)
   - **Muhasebe ve e-belge:** `parasut_*`, `dia_config`, `wegs_*`, `we_fact_*`, `e_tab_config`, `invoices`, `invoice_ai_extractions`
   - **Diğer:** `copilot`, `ai_config`, `api_keys`, `api_request_logs` (dışa açık API ve yapay zekâ özellikleri)

### Doğrulananlar

- Satış ekranının istemci rotaları REA ile aynen doğrulandı. Önceki raporda elle çıkarılan liste eksiksiz.
  - Listedeki rotalar: `/sections/:sectionId?`, `/pos/:tableId/:receiptId?`, `/payment/:tableId/:receiptId?`, `/todos`, `/shifts`, `/sold-out-products`, `/orders`, `/expenses`, `/register_closings`, `/receipt_history`, `/reports`, `/running_accounts(/:customerId)`, `/customer-display`, `/kitchen-display`.
  - Ek olarak yalnız `/dummy_page` var.
- Bunlar artık REA kanıtına dayanıyor:
  - Kasa kapanışı bankaları ve açılış kayıtları
  - Kalem iptali raporu
  - İkram raporu
  - Tutar uyuşmazlığı denetimi

### Düzeltilen önceki bulgular

- pos/12'deki "fiziksel fiş basılıp basılmadığı bilinmiyor" notu netleşti. Tarayıcı POS'unda yazdırma ana uygulama olmadan hiç gerçekleşmez; iş sunucuda beklemede kalır.
- pos/10–11'deki "çevrimdışı kip izi yok" notu kısmen değişti. SignalR yeniden bağlanınca bekleyen yazdırma işlerini yeniden çekiyor; buna karşın çevrimdışı satış kuyruğu izi yine bulunmadı.

### REA'nın veremedikleri

- **Oturum açık sayfalar:** giriş ve PIN girilmediği için oturumlu sayfaların ağ trafiği ve DOM'u REA ile yakalanamadı.
  - İşletme sahibinin Chrome'u uzantıyla sürülüyor, hata ayıklama kapısı yok; REA ona bağlanamıyor.
  - Bunun için ya işletme sahibinin ayrı Chrome'a giriş yapması ya da bir HAR kaydı gerekir (`inspect_web_network_capture`).
- **Yeni panelin ekran rotaları:** paket tembel yüklenen parçalardan oluşuyor; REA ekran yollarını değil yalnız API yollarını çıkardı.
- **Çalışma anı doğrulaması:** statik adaylar çağrının gerçekten yapıldığını ya da yetkiyi kanıtlamaz.
- **Kapsam:** satış ekranında anlamsal analiz kısmi kaldı (takma ad seçimi sınırı). Paneldeki bir parça 4,19 M durum sınırını da aştı; o parçanın bulguları bilinmiyor.

## Bizim için sonuç (POS aşamalarına)

- **POS-6 (yazıcı/KDS):** sunucu tarafı yazdırma kuyruğu ve cihaz grubu doğru model.
  - Bizde ayrıca iş durumu (bekliyor / basıldı / hata) ekranda görünsün.
  - Ana uygulama yoksa kullanıcı uyarılsın.
- **POS-5:** "tek dokunuşla tam ödeme" kısayolu eklenmeli.
- **POS-4/8:** uzaktan onay isteği (`pos_action_requests`) ve onay ayarları ayrı kaynak; bizde de iptal, ikram ve indirim bu akışa bağlanmalı. Kardo'da UI sebep sormasa da raporlar (ikram, iptal, fiyat değişikliği) var.
- **POS-8:** kapanış bankaları, açılış kayıtları ve tutar uyuşmazlığı raporu bizde de olmalı.
- **POS-7:** Kardo'nun paket platformu listesi (Getir, Yemek Sepeti, Trendyol, Migros, Fuudy, Delivery Hero ve kuryeler) karşılaştırma hedefi.

## Yapılmayanlar

> Güncelleme (pos/14): 5. madde yapıldı (satış ekranının kaynak haritası işletme sahibinin izniyle okundu). 3. ve 4. madde yeniden denendi: panel kaynak haritası yayınlamıyor, büyük parça en yüksek REA sınırlarını da aşıyor. 6. madde: telefon paketleri Hermes bayt kodu, REA açamıyor. Ayrıntı ve güncel durum pos/14 "Yapılmayanlar".

1. **Oturumlu panel sayfalarının REA ile incelenmesi** (yeni panelin POS'a bağlı sayfaları: cihazlar, yazıcılar, istasyonlar, onay ayarları, fiş şablonu, kasa kapanışları, raporlar)
   - Durum: yapılmadı.
   - Neden: giriş gerekiyor, ajan giriş yapmaz. İşletme sahibinin açık Chrome'una REA bağlanamıyor (hata ayıklama kapısı yok).
   - Gereken: hazırlanan ayrı Chrome penceresinde (yerel kapı 9334, ayrı profil, `venue.kardopos.com` sekmesi açık) işletme sahibi giriş yapar. Ardından REA `inspect_web_page` ve `observe_web_session` ile sayfaları ve ağ trafiğini yakalar.
2. **Satış ekranının PIN sonrası ekranlarının REA ile yakalanması** (masalar, adisyon, ödeme, kasa)
   - Durum: yapılmadı.
   - Neden: PIN gerekiyor, ajan PIN girmez.
   - Gereken: aynı penceredeki `kardoapp.com/pos_react` sekmesine işletme sahibi PIN girer. Ardından REA sayfayı ve ağ trafiğini pasif olarak yakalar. Yeni deneme kaydı gerekirse işletme sahibinin verdiği izin içinde açılıp kapatılır.
3. **Yeni panelin ekran (UI) rotaları**
   - Durum: yapılmadı.
   - Neden: tembel yüklenen parçalar girişsiz sayfada inmiyor; REA yalnız API yollarını verdi.
   - Gereken: girişten sonra paneldeki menüler gezilirken `analyze_web_bundle` yeniden çalıştırılır.
4. **Paneldeki tek parçanın anlamsal analizi**
   - Durum: yapılmadı.
   - Neden: 4,19 M durum sınırını aştı.
   - Gereken: sınırı en çoğa (8,39 M) ve belleği 16 GB'a çıkarıp o parçayla yeniden denemek. Mac belleği yetmeyebilir.
5. **Kaynak haritasıyla derin analiz**
   - Durum: yapılmadı, bilerek.
   - Neden: kaynak haritası Kardo'nun kaynak kodunu verir; kopyalama yasağı.
   - Gereken: yok, yapılmayacak.
6. **Hopper ve Ghidra ile yerel ikili analizi** (APK içindeki yerel kütüphaneler)
   - Durum: yapılmadı.
   - Neden: bu turun hedefi web POS ve panel. Mevcut Ghidra 12.1.4, REA'nın istediği 12.2'nin altında.
   - Gereken: APK'nın yerel parçaları incelenecekse Ghidra 12.2 kurulumu ya da Hopper'ın deneme modunda açılması.
