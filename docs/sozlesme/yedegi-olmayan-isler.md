# Yedeği olmayan işler

`GET /shifts/sole-people?branchId=…` · `SHIFT_MANAGE` · yalnız okur. Son sekiz haftada (bugün hariç) bir istasyonda, açılışta ya da
kapanışta hep aynı kişi çalıştıysa o işi, kişiyi, önümüzdeki 30 gündeki iznini ve işi birkaç kez yapmış başka kişiyi döner.

`items[]`: `kind` (`STATION`, `OPEN`, `CLOSE`), `station`, `person`, `days` (bakılan gün), `personDays` (kişinin o işte olduğu gün),
`leave` (`from`, `to`, `pending`, `covered`; yoksa null), `backup` (`name`, `days`; yoksa null). İzni yakın olan önce gelir.

**Hesap** (`apps/api/src/workforce/sole-person.ts`)
- İş en az 12 günde yapılmış, kişi günlerin en az onda dokuzunda orada ve başka biri günlerin en çok onda birinde orada olmalı.
  Yanında biri çalışıyorsa işi öğreniyordur, söylenmez.
- İstasyon vardiya planından, açılış ve kapanış giriş çıkıştan okunur; giriş çıkışı 12 günden az olan ya da vardiyası
  olanların %70'inden azının giriş yaptığı şubede ikisi de plandan. Plana göre
  açan (ya da kapatan) kişi giriş yapmıyorsa açılış (ya da kapanış) plandan okunur.
  İlk gelenle ya da son çıkanla arada en çok 15 dakika olan birlikte açmış ya da kapatmış sayılır.
- Çıkışı unutulan kayıt varsa o günün kapanışı bilinmez, sayılmaz. Gün, kayıtlı iş günüdür.
- Sekiz haftada üçten az kişi çalışan şubede ve 24 saat açık şubenin açılış ve kapanışında söylenmez. Kişi artık çalışmıyorsa da söylenmez.
- Saatlik izin sayılmaz. `covered`: izin günlerinin hepsinde işi yapacak başka biri yazılmış (istasyonda vardiya; açılış ve kapanışta kişinin o
  günkü olağan saatinden en çok 15 dakika geç başlayan ya da erken biten vardiya). O izin uyarı açmaz.
- `backup`, işi yapmış ve hâlâ çalışan öteki kişilerden en çok yapanıdır.

**Ekran:** Vardiya planının üstünde. Yaklaşan izin varsa uyarı açık gelir; yoksa tek satırdır, "Ayrıntıyı göster" ile açılır.

**Sınır:** kişinin işi bilip bilmediği kayıtlı değildir, yalnız yapıp yapmadığı görülür.
