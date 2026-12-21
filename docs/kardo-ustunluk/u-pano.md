# u-pano: anasayfa kartları (üstünlük turu)

Kaynak: `denetim3-c.md` A bölümü (satır 2, 4, 5, 6, 11) ve "Raporla kod arasındaki tutarsızlıklar" (s-rapor 8). Kardo'ya girilmedi. Göç yok (yeni tablo ya da sütun gerekmedi).

| Kardo sayfası | Kardo'da | Bizde (önce) | Yapılan (dosya) | Sonuç |
|---|---|---|---|---|
| 2 Anasayfa › kanal ve ödeme kartları | Dağılım kartı | Dört kart, kıyas yok | Her kalemin yanında önceki eş döneme göre değişim. İki dönem de tamamsa tutar değişimi (%) ve pay farkı (puan); dönem bugünü içeriyorsa önceki dönem tam gün olduğu için yalnız pay farkı (yanıltıcı tutar kıyası yazılmaz). Önceki dönemde olmayan kalem "yeni". Önceki tutar ipucunda. Sayılar aynı rapor ucundan (`register`) önceki dönem aralığıyla gelir, rapor sayfasıyla hiç ayrışmaz. `web/.../pano/PanoBreakdowns.tsx` (`shareChanges`, `pointsText`, `ChangeText`), `PanoSection.tsx` | **Biz** |
| 4 Anasayfa › günlük yapılacaklar, mesailer | Plan listesi | **Zaten vardı**: "Günün ekibi" kartında gelmedi / geç kaldı rozeti, geç dakika, erken çıkış, duruma göre süzgeç çipleri, sorunlu olan üstte (`web/src/pages/panel/TeamToday.tsx:39-53`, `api/.../overview/team.service.ts:326-328`; yol kapatma turunda düzeltildi). Denetim bunu görmemiş. | Kod değişmedi | **Biz** (zaten) |
| 5 Anasayfa › izinler | Bekleyen talepler | Liste; karar için izinler sayfasına gitmek gerekiyordu | Bekleyen talep satırında "Onayla" (tek dokunuş) ve "Reddet" (notlu onay penceresi; not kişiye bildirimle gider). Sunucu her satıra `canDecide` verir (kendi talebine yalnız hesap sahibi); karar mevcut `POST /leaves/:id/decide` ucunda zorlanır (LEAVE_APPROVE, kişiyi kapsama, sonuçlanmış talebe 409). Karar sonrası pano, izin listesi ve onay kutusu tazelenir. `api/.../pano-home.service.ts`, `web/.../PanoPeopleCards.tsx` (`PendingLeaveRow`) | **Biz** |
| 6 Anasayfa › doğum günleri | Liste | Liste | Doğum günü bugün olan kişiye karttan "Kutla": isteğe bağlı 200 karakterlik not, gönderenin adıyla uygulama + telefon bildirimi (Duyurular kategorisi; kişi kapattıysa gitmez ve ekran bunu söyler). Sunucu kuralı: PERSONNEL_VIEW ile kişiyi kapsama, doğum günü işletme saat dilimine göre bugün, kendine gönderilmez, aynı gönderen aynı kişiye günde bir kez (409), denetim kaydı `pano.birthday_celebrated`. Kartta "Kutlandı" durumu. `POST /overview/birthdays/:membershipId/celebrate` (`pano.controller.ts`, `pano-home.service.ts`), `audit.ts`, `PanoPeopleCards.tsx` (`CelebrateButton`) | **Biz** |
| 11 POS onay talepleri | Liste | Liste, tarih süzgeci | Açık talepte sunucu saatiyle bekleme süresi (`waitedSeconds`) ve "uzun bekliyor" işareti (`longWait`: talebin kendi karar aralığının yarısı, en az 1 dk). Panel listesinde sunucu bekleyenleri en uzun bekleyenden başlatır, süresi dolanlar sona (terminal sırası değişmedi). Ekranda bekleme çipi (uzun bekleyen kırmızı + "Uzun süredir bekliyor"), bekleyenler sekmesinde varsayılan sıra "Önce en uzun bekleyen". `api/src/pos/approval-wait.ts`, `remote-approval.service.ts`, `web/src/pages/pos/approvals.ts` (`sortRequests`, `waitText`), `ApprovalCard.tsx`, `ApprovalPage.tsx` | **Biz** |
| Tutarsızlık: `pano-home.ts` "zayide yok" | — | Açıklama eskimişti; kartın ipucu da "liste fiyatı yoktur" diyordu | Tür açıklaması ve kart ipucu düzeltildi ("stok kartında liste fiyatı girilmemiş"). `api/.../pano-home.ts`, `web/.../PanoPeopleCards.tsx`, `web/src/lib/panoHome.ts` | Düzeldi |

## Yapılmayanlar

- Satır 6'nın "sadakat üyesine kutlama" kısmı: anasayfa kartı yalnız personel doğum günlerini listeliyor; üyeye ulaşmak SMS/e-posta (dış sağlayıcı) ister. Kodla kapanmaz bu turda; personel kutlaması yapıldı.
- Satır 4: kod gerekmedi (zaten vardı).
- Panel dili: yeni menü satırı ve ortak bileşen metni eklenmedi; yeni metinler sayfa gövdesinde Türkçe (kurala uygun).

## Sınama

- Sunucu tip denetimi: temiz. Web tip denetimi: temiz.
- Sunucu birim testleri: 250 paket, 2344 test, hepsi geçti (yeni: `src/pos/approval-wait.spec.ts`, 4 test).
- Veritabanı (PG 54470): `pano-home` (7/7; yeni 2), `pos-approval-remote`, `pos-approvals`, `approvals`, `rls-coverage`: 5 paket, 50 test geçti (`pano-home` düzeltme sonrası ayrıca 7/7).
- Web: `src/pages/panel/pano` (yeni `panoUstun.test.tsx` 7 test; `panoBreakdowns.test.tsx` önceki dönem istekleri ve pay farkı için güncellendi), `src/pages/pos/ApprovalExtra.test.tsx` (varsayılan sıra değiştiği için güncellendi), `src/pages/pos/Approval*`, `src/i18n`, `src/lib/rehber.test.tsx`, `src/design/design.test.tsx`, `src/pages/panel/kabuk2.test.tsx`, `src/pages/workforce.test.tsx`, `src/pages/panel/overview.test.tsx`: 10 dosya, 176 test geçti.
- Ortak dal (`43c4d6a2`) teslimden önce birleştirildi.

## Riskler

- `remote-approval.service.ts` `list()`: panel yanıtında satır sırası değişti (bekleyenler en eski önce). Web kendi sırasını yine uygular; sıraya güvenen başka panel istemcisi yok (terminal etkilenmez).
- `PanoHomeService` kurucusuna `NotificationsService` eklendi (genel sağlayıcı; ek modül kaydı gerekmedi).
- Canlıda ortam değişkeni ya da rol betiği adımı gerekmez (yeni tablo/fonksiyon yok; `audit_logs` ve `notifications` mevcut yetkilerle okunup yazılıyor).
