# Vardiya planında personel maliyeti hedefi

Şube için "planlanan personel maliyeti beklenen cironun en çok yüzde kaçı olsun" yazılır. Vardiya haftası hedefin üstündeyse
ne kadar taştığı, kaç saat azaltılacağı ve hangi günlerin taştığı söylenir. Plana dokunmaz, yayınlamayı engellemez.

- `PUT /shifts/labor-target` gövde `{ branchId, targetPct }`: 1 ile 99 arasında tam sayı, null hedefi kaldırır. Şubeyi kapsayan
  `SHIFT_MANAGE` ile birlikte `PAYROLL_VIEW` ve `SALES_VIEW` ister (yoksa 403). Kayıt izi `shift.labor_target_saved`.
- `GET /shifts/week-summary` yanıtında `laborTargetPct`: hedef; hedef yoksa ya da bakan kişi maliyeti ve ciroyu birlikte
  görmüyorsa null. Eski sunucu alanı göndermez, o zaman ekranda bölüm görünmez.

## Hesap (`apps/web/src/lib/laborTarget.ts`)

- Yalnız planı yazılmış ve son dört haftada en az iki geçmiş günü olan günler kıyaslanır. Planı boş gün oranı olduğundan iyi,
  geçmişi olmayan gün olduğundan kötü gösterirdi. Yedi günden azı sayıldıysa uyarı bununla başlar. Bu yüzden oran, üstteki
  "Maliyet / ciro" kutusundan farklı olabilir: o kutu bütün günlerin toplamıdır.
- Azaltılacak saat, haftanın ortalama saat maliyetiyle bulunur ve yukarı yuvarlanır (gece vardiyasının saati başladığı güne,
  maliyeti iki güne yazılır). Ücreti girilmemiş kişi varsa yazılmaz ve plan için "hedefin içinde" denmez; maliyet eksiktir. Geçen günün saati azaltılamaz: kalan günlerin planlı saati yetmiyorsa da yazılmaz.
- En çok taşan üç gün, taşan tutara göre sıralanır; hafta sürüyorsa yalnız bugün ve sonrası.

Bilinen sınır: beklenen ciro geçmiş dört haftanın ortalamasıdır, tatil ve etkinlik bilmez. Kanunun izin verdiği en az kadro ve
açılış, kapanış işi hesapta yoktur. Hedef haftaya ya da güne göre değişmez.
