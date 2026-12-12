# Cila 2: panel kabuğu

Tasarım dili: [tasarim-dili.md](tasarim-dili.md). Önceki adım: [cila-1.md](cila-1.md).

## Ne değişti
- **Gruplu menü:** Genel (Genel bakış, Raporlar) · Personel (Kişiler, vardiya ekranları, Giriş-çıkış, Puantaj, İzinler, Görevler, Personel maliyeti, Prim ve hedef) · Satış ve kasa (Satışlar, Satış kaynakları, Gün sonu sayım) · Yönetim (İşletmeler, Şubeler, Roller, Modüller, Abonelik, Gizlilik). Yetkisi olmayan öğe ve boş grup çizilmez. Seçili öğe beyaz zemin + ince çerçeve (mor dolgu yok).
- **Kilitli modüller:** modülü kapalı olduğu için gizlenen ekranlar, modülleri açabilen kişiye (hesap ayarları izni) "Paketinizde yok" altında modül adı + "Ekle" ile görünür; dokununca Modüller sayfası o modülü işaretleyerek açılır (`?modul=SALES`). Personel ve yetkisiz yöneticiler satış teklifi görmez. Henüz olmayan modüller (stok, muhasebe) menüde gösterilmez.
- **Ekranlar arası şube seçimi** (`lib/sharedBranch.ts`): bir ekranda seçilen şube giriş-çıkış, görevler, vardiya planı ve şablonları, vardiya talepleri, sayım, kiosklar, günlük özet, satışlar, raporlar, puantaj ve personel maliyeti ekranlarında korunur. Hesaba özgü, tarayıcıda saklanır; adresteki `?sube=` önce gelir. Listede olmayan şube (silinmiş, yetki dışı, başka hesap) yok sayılır. Vardiya planının "ilk şubeyi aç" varsayılanı seçim sayılmaz.

## Bilerek sonraya kalan
- Şube ve tarih seçicinin üst çubuğa taşınması ekran ekran yapılacak (C3), çünkü her ekranın tarih anlamı farklı (gün, hafta, aralık).

## Testler
- `pages/panel/shell.test.tsx`: grup sırası, kilitli modülün yalnızca yetkiliye ve bir kez görünmesi, "Ekle"nin Modüller sayfasında doğru modülü işaretlemesi, şube seçiminin saklanması, geçersiz seçimin yok sayılması.
- Web: 30 dosya, 286 test geçti; tür denetimi ve üretim derlemesi temiz.
