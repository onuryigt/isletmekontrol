# 21. aşama: telefon uygulamasında yönetici ekranları

Telefon uygulaması (Expo, `apps/mobile`) artık yalnızca personel için değil.
Rolünde ilgili yetki olan yönetici (hesap sahibi, işletme yöneticisi, şube
müdürü, vardiya sorumlusu) ana ekranda bir **Yönetim** bölümü görür. Her
ekran rolün iznine ve kişinin şubelerine göre açılır; personel bu ekranları
görmez, adresle açmaya çalışsa da veri istenmeden "Bu ekran yöneticiler için"
der. Asıl denetim sunucuda: API aynı izin ve şube kurallarını uygular.

## Ne eklendi

- **İzin onayları** (izin: `LEAVE_APPROVE`): bekleyen talepler kişi, izin
  türü, tarih ve gün sayısı, personelin notu ve talep zamanıyla listelenir.
  İzin günlerinde vardiyası varsa uyarı çıkar. "Onayla" ya da "Reddet…"
  (isteğe bağlı ret nedeni, personel görür). "Son kararlar" sekmesinde
  verilen kararlar. Ana ekranda bekleyen talep sayısı rozetle görünür.
- **Ekip görevleri** (izin: `TASK_MANAGE`): açık ve tamamlanan görevler,
  kime verildiği ya da "Şubedeki herkes", şube, son tarih, kontrol listesi
  ilerlemesi ("1/2 madde"), süresi geçenler için uyarı, tamamlayanın adı.
  Birden çok şube varsa şubeye göre süzme.
- **Görev ver:** şube (tek şubeyse kendiliğinden seçili), görev adı,
  açıklama, kişi ya da şubedeki herkes, son tarih (yok / bugün / yarın +
  saat), her satırı bir madde olan kontrol listesi. Görev verilince kişiye
  bildirim gider (eskisi gibi).
- **Günlük satış** (izin: `SALES_VIEW`): net ciro, fiş sayısı, ortalama
  sepet, iade, son satış saati; günlük hedef ve gerçekleşme yüzdesi; dünle
  ve geçen haftayla karşılaştırma (bugün için aynı saate kadarki rakamlarla);
  personel maliyetinin ciroya oranı (yetki varsa); şube satırları ve şube
  hedefleri. Şube seçimi ve gün gün geri gitme.
- **Bildirimden doğrudan ekrana:** telefona gelen bildirime ya da uygulama
  içi bildirime dokununca:
  - yeni izin talebi → İzin onayları, o talep en üstte ve vurgulu;
  - görev tamamlandı → Ekip görevleri, Tamamlanan sekmesi;
  - satış hedefin gerisinde / hedef tutmadı / satış yok → Günlük satış,
    o şube seçili.
  Personel bildirimleri eskisi gibi kendi ekranlarını açar.

## API'de değişenler

- **Yeni uç:** `GET /me/branches?permission=<izin>` kişinin bu izinle iş
  yapabildiği aktif şubeleri döndürür (şube, işletme adı). Telefondaki şube
  seçimleri bunu kullanır. İzin adı geçersizse 400; yetki yoksa boş liste.
- **Telefon bildirimine kayıt bilgisi:** push verisine `entityType` ve
  `entityId` eklendi (ör. izin talebinin, şubenin kimliği). Eski uygulama
  sürümleri bu alanları görmezden gelir.
- Diğer bütün ekranlar var olan uçları kullanır (`/leaves`,
  `/leaves/:id/decide`, `/tasks`, `/branches/:id/staff`, `/overview/daily`).

## Dosyalar

| Dosya | Ne |
|---|---|
| `apps/api/src/workforce/workforce.controller.ts`, `staff.service.ts`, `dto.ts` | `GET /me/branches` |
| `apps/api/src/notifications/channels.ts`, `notifications.service.ts` | Push verisinde `entityType` / `entityId` |
| `apps/api/test/mobile-manager.e2e-spec.ts` | 12 yeni API testi (yetki, şube sınırı, karar, görev, özet, push verisi) |
| `apps/mobile/src/screens/manager/*` | İzin onayları, ekip görevleri, görev ver, günlük satış, yönetici kapısı |
| `apps/mobile/app/(personel)/izin-onay.tsx`, `ekip-gorevleri.tsx`, `gorev-ver.tsx`, `satis.tsx` | Ekran yolları |
| `apps/mobile/src/lib/permissions.ts` | `canManage`, `managerTools` |
| `apps/mobile/src/lib/push.ts`, `usePush.ts` | Bildirimden ilgili kayda geçiş |
| `apps/mobile/src/screens/HomeScreen.tsx` | Yönetim bölümü, bekleyen izin rozeti |
| `apps/mobile/__tests__/manager.test.tsx` | 24 yeni test (mobilde toplam 81) |

## Kapsam dışı

- Vardiya planlama, personel ekleme/davet, şube ve rol ayarları, raporlar
  ve satış içeri alma web panelinde kalıyor.
- Görev düzenleme ve silme telefonda yok (web'de var); telefonda görev
  verilir ve izlenir.
- Telefonda ekran yenilemesi elle (aşağı çekerek); bildirim gelince liste
  kendiliğinden yenilenir.

## Onur'a kalanlar

Bu aşama yeni bir hesap ya da ayar istemiyor. Öncekiler geçerli:

1. **Telefon bildirimleri** için Expo (EAS) projesi, Apple Developer ve
   Google/Firebase hesapları. Bunlar olmadan uygulama içi bildirim listesi
   çalışır, telefona bildirim düşmez.
2. **Mağaza hesapları** (Apple Developer, Google Play, Expo), uygulama adı ve
   simgesi 6. aşamadan beri bekliyor.
3. **Test sunucusunda dene:** yönetici rolüyle telefondan giriş yap; ana
   ekranda Yönetim bölümü çıkmalı. Personel hesabıyla girince çıkmamalı.
