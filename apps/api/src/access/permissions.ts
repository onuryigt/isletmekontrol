/**
 * İzin kaydı. İzinler kodda sabittir; roller hesap tarafından tanımlanır.
 *
 * Yetki kararı rol ADINA bakılarak verilmez, yalnızca izne ve kapsamına
 * bakılır. Varsayılan kapalıdır: rolde olmayan izin yoktur.
 *
 * `scopes`: bu iznin hangi kapsamlarla verilebileceği. Örneğin hesap
 * ayarlarını yönetmek yalnızca hesabın tamamı için anlamlıdır.
 */
import { PermissionScope } from '@prisma/client';

export const SCOPE_RANK: Record<PermissionScope, number> = {
  OWN: 0,
  BRANCH: 1,
  BUSINESS: 2,
  ACCOUNT: 3,
};

export interface PermissionDef {
  key: string;
  label: string;
  group: string;
  scopes: PermissionScope[];
}

const A: PermissionScope[] = ['ACCOUNT'];
const AB: PermissionScope[] = ['ACCOUNT', 'BUSINESS'];
const ABR: PermissionScope[] = ['ACCOUNT', 'BUSINESS', 'BRANCH'];
const ALL: PermissionScope[] = ['ACCOUNT', 'BUSINESS', 'BRANCH', 'OWN'];

export const PERMISSIONS = [
  // Hesap
  { key: 'ACCOUNT_MANAGE', label: 'Hesap bilgilerini yönet', group: 'Hesap', scopes: A },
  { key: 'ROLE_VIEW', label: 'Rolleri gör', group: 'Hesap', scopes: A },
  { key: 'ROLE_MANAGE', label: 'Rolleri yönet', group: 'Hesap', scopes: A },
  // İşletme ve şube
  { key: 'BUSINESS_VIEW', label: 'İşletmeleri gör', group: 'İşletme ve şube', scopes: ALL },
  { key: 'BUSINESS_CREATE', label: 'İşletme ekle', group: 'İşletme ve şube', scopes: A },
  { key: 'BUSINESS_UPDATE', label: 'İşletme bilgilerini düzenle', group: 'İşletme ve şube', scopes: AB },
  { key: 'BRANCH_VIEW', label: 'Şubeleri gör', group: 'İşletme ve şube', scopes: ALL },
  { key: 'BRANCH_CREATE', label: 'Şube ekle', group: 'İşletme ve şube', scopes: AB },
  { key: 'BRANCH_UPDATE', label: 'Şube bilgilerini düzenle', group: 'İşletme ve şube', scopes: ABR },
  // Kişiler
  { key: 'MEMBER_VIEW', label: 'Kişileri gör', group: 'Kişiler', scopes: ABR },
  { key: 'MEMBER_MANAGE', label: 'Kişi davet et, rolünü ve şubesini değiştir', group: 'Kişiler', scopes: ABR },
  // Özlük dosyası (39. aşama). Kimlik numarası ve banka bilgileri ayrı izne bağlıdır.
  { key: 'PERSONNEL_VIEW', label: 'Özlük dosyasını gör (kişisel bilgiler, adres, acil durum, belgeler, uyarı ve teşekkür kayıtları)', group: 'Kişiler', scopes: ABR },
  { key: 'PERSONNEL_MANAGE', label: 'Özlük dosyasını düzenle, belge ve kayıt ekle, çalışanın gönderdiği bilgileri onayla', group: 'Kişiler', scopes: ABR },
  { key: 'PERSONNEL_SENSITIVE', label: 'Kimlik numarasını, IBAN ve hesap numarasını açık gör ve değiştir', group: 'Kişiler', scopes: ABR },
  // Aşama 2 modülleri (izinler şimdiden kayıtlı ki şablon roller anlamlı olsun)
  { key: 'SHIFT_VIEW', label: 'Vardiya planını gör', group: 'Vardiya', scopes: ALL },
  { key: 'SHIFT_MANAGE', label: 'Vardiya planla', group: 'Vardiya', scopes: ABR },
  { key: 'ATTENDANCE_SELF', label: 'Kendi giriş-çıkışını yap', group: 'Mesai', scopes: ['OWN'] },
  { key: 'ATTENDANCE_VIEW', label: 'Mesai kayıtlarını gör', group: 'Mesai', scopes: ALL },
  { key: 'ATTENDANCE_MANAGE', label: 'Mesai kayıtlarını düzelt', group: 'Mesai', scopes: ABR },
  { key: 'LEAVE_REQUEST', label: 'İzin talep et', group: 'İzin', scopes: ['OWN'] },
  { key: 'LEAVE_APPROVE', label: 'İzin taleplerini onayla', group: 'İzin', scopes: ABR },
  // 40. aşama: doğrudan izin atama ve iptal, bakiye düzeltmesi, izin türü ve izin hakkı ayarları.
  // Hesap düzeyindeki ayarlar (izin türleri, varsayılan haklar) hesap kapsamı ister.
  { key: 'LEAVE_MANAGE', label: 'İzin ata ve onaylı izni iptal et, izin bakiyesini düzelt, hafta tatilini işaretle, izin ayarlarını yönet', group: 'İzin', scopes: ABR },
  { key: 'TASK_VIEW', label: 'Görevleri gör', group: 'Görev', scopes: ALL },
  { key: 'TASK_MANAGE', label: 'Görev ve kontrol listesi yönet', group: 'Görev', scopes: ABR },
  { key: 'REPORT_VIEW', label: 'Raporları gör', group: 'Rapor', scopes: ABR },
  // Gün sonu kör sayım (33. aşama). Sayan kişi beklenen değeri ve farkı görmez.
  { key: 'COUNT_SUBMIT', label: 'Çalıştığı şubede gün sonu sayımı gir', group: 'Sayım', scopes: ['OWN'] },
  { key: 'COUNT_MANAGE', label: 'Sayım şablonlarını yönet, sayım farklarını gör', group: 'Sayım', scopes: ABR },
  // Prim ve hedef (35. aşama, BONUS modülü). Kişi yalnızca kendi primini görür.
  { key: 'BONUS_SELF', label: 'Kendi primini, hedef ilerlemesini ve puanını gör', group: 'Prim', scopes: ['OWN'] },
  { key: 'BONUS_MANAGE', label: 'Prim planlarını yönet, hakedişleri ödendi işaretle', group: 'Prim', scopes: AB },
  // Satış (kasa verisi)
  { key: 'SALES_VIEW', label: 'Satışları ve ciro raporlarını gör', group: 'Satış', scopes: ABR },
  { key: 'SALES_MANAGE', label: 'Satış kaynaklarını yönet, satış içe aktar', group: 'Satış', scopes: AB },
  // Kasa bağlantı merkezi (34. aşama, POS_HUB modülü): eşlemeler, Z raporu, kaynak durumu.
  { key: 'POS_HUB_MANAGE', label: 'Kasa eşlemelerini ve gün sonu (Z) raporlarını yönet, kasa bağlantı durumunu gör', group: 'Satış', scopes: ABR },
  // Belge ve sözleşme onayı (45. aşama). Personelin kendi belgelerini görmesi ve onaylaması izin istemez.
  { key: 'DOC_ACK_MANAGE', label: 'Onaya sunulan belgeleri hazırla, yayınla, hatırlat ve soruları yanıtla', group: 'Belge onayı', scopes: ABR },
  // Yönetici duyuruları (42. aşama). Personelin kendi duyurularını görmesi izin istemez.
  // Kendi taslağını değiştirmek ve silmek hazırlama iznine dahildir; ötekiler ayrı izin ister.
  { key: 'ANNOUNCEMENT_MANAGE', label: 'Personel duyurusu hazırla, şablon kaydet ve okundu bilgisini gör', group: 'Duyuru', scopes: ABR },
  { key: 'ANNOUNCEMENT_SEND', label: 'Personel duyurusunu gönder, zamanla ve okumayanlara hatırlat', group: 'Duyuru', scopes: ABR },
  { key: 'ANNOUNCEMENT_EDIT', label: 'Başkasının hazırladığı ya da gönderilmiş personel duyurusunu düzenle', group: 'Duyuru', scopes: ABR },
  { key: 'ANNOUNCEMENT_DELETE', label: 'Başkasının hazırladığı ya da gönderilmiş personel duyurusunu arşivle ve sil', group: 'Duyuru', scopes: ABR },
  // Merkez yazışması. Yazma, duyuru ya da görev yönetimi olan kişidedir; bu ikisi hazır rollerde kapalı gelir.
  { key: 'HQ_MESSAGE_VIEW', label: 'Genel merkez ile şube yazışmalarını yalnız oku', group: 'Duyuru', scopes: ABR },
  { key: 'BRANCH_MESSAGE', label: 'Başka şubelerle yazışma başlat', group: 'Duyuru', scopes: ABR },
  { key: 'DOC_ACK_VIEW', label: 'Belge onay kayıtlarını gör ve indir', group: 'Belge onayı', scopes: ABR },
  // Gider ve kasa (47. aşama, FINANCE modülü). Kapanışı giren kişi sistem tutarını ve farkı
  // yalnızca FINANCE_VIEW ile görür (kör sayım ilkesi).
  { key: 'FINANCE_VIEW', label: 'Giderleri, kasa kapanışlarını ve finans raporlarını gör', group: 'Gider ve kasa', scopes: ABR },
  { key: 'FINANCE_MANAGE', label: 'Gider, sabit maliyet, diğer ödeme ve elle ciro gir; kategori ve ödeme kalemlerini yönet', group: 'Gider ve kasa', scopes: ABR },
  { key: 'FINANCE_APPROVE', label: 'Kasa kapanışını ve diğer ödemeleri onayla, onayı geri al', group: 'Gider ve kasa', scopes: ABR },
  { key: 'CASH_CLOSE_SUBMIT', label: 'Gün sonu kasa kapanışı gir ve gönder', group: 'Gider ve kasa', scopes: ABR },
  { key: 'CASH_CLOSE_EDIT', label: 'Gönderilmiş kasa kapanışını düzenle', group: 'Gider ve kasa', scopes: ABR },
  { key: 'CASH_CLOSE_DELETE', label: 'Kasa kapanışını sil', group: 'Gider ve kasa', scopes: ABR },
  // Cari ve fatura (48. aşama, FINANCE modülü). Görmek FINANCE_VIEW ile; girmek, onaylamak ve silmek ayrı izinlerdir.
  { key: 'INVOICE_CREATE', label: 'Fatura, ödeme, tahsilat ve irsaliye gir, düzenle ve onaya gönder; cari kart aç', group: 'Gider ve kasa', scopes: ABR },
  { key: 'INVOICE_APPROVE', label: 'Faturaları onayla, reddet, onayı kaldır ya da iptal et', group: 'Gider ve kasa', scopes: ABR },
  { key: 'INVOICE_DELETE', label: 'Taslak ya da reddedilmiş faturayı sil', group: 'Gider ve kasa', scopes: ABR },
  // Stok (49. aşama, STOCK modülü). Elle düzeltme ve sıfırlama ayrı izindir.
  { key: 'STOCK_VIEW', label: 'Stok ürünlerini, depo bakiyelerini, hareketleri ve stok değerini gör', group: 'Stok', scopes: ABR },
  { key: 'STOCK_MANAGE', label: 'Depo, birim, kategori, ürün kartı ve zayi nedenlerini yönet; içe aktar', group: 'Stok', scopes: ABR },
  { key: 'STOCK_ENTRY', label: 'Stok girişi yap ve girişi iptal et', group: 'Stok', scopes: ABR },
  { key: 'STOCK_WASTE', label: 'Atık / zayi kaydı gir', group: 'Stok', scopes: ABR },
  // Sadakat (55. aşama, LOYALTY modülü). Programı değiştirmek için LOYALTY_MANAGE işletmeyi kapsamalıdır.
  { key: 'LOYALTY_MANAGE', label: 'Sadakat programını, üyeleri ve sadakat raporunu yönet', group: 'Sadakat', scopes: ABR },
  { key: 'LOYALTY_OPERATE', label: 'Sadakat üyesi kaydet, puan ver ve ödül kullandır', group: 'Sadakat', scopes: ABR },
  // Müşteri uygulaması. Geçiş, o güne kadar LOYALTY_MANAGE izni olan rollere üçünü de verdi.
  { key: 'MOBILE_CONTENT', label: 'Müşteri uygulamasının içeriğini ve şube bilgilerini yönet', group: 'Sadakat', scopes: AB },
  { key: 'MOBILE_NOTIFY', label: 'Müşteri uygulamasından üyelere bildirim gönder', group: 'Sadakat', scopes: AB },
  { key: 'MOBILE_PAYMENT', label: 'Müşteri uygulamasından alınan ödemeleri gör ve iade et', group: 'Sadakat', scopes: AB },
  // Operasyon denetimi (44. aşama). Soru bankası ve formlar hesap geneldir; düzenlemek için
  // INSPECTION_MANAGE işletme ya da hesap kapsamında olmalıdır. Şube kapsamında şubenin denetimlerini planlar.
  { key: 'INSPECTION_MANAGE', label: 'Denetim soru bankasını ve formlarını yönet, şubeye denetim planla, düzeltici görev aç', group: 'Operasyon denetimi', scopes: ABR },
  { key: 'INSPECTION_PERFORM', label: 'Denetim yap (kendi kapsamında: yalnızca kendisine atanan denetimler)', group: 'Operasyon denetimi', scopes: ALL },
  { key: 'INSPECTION_VIEW', label: 'Denetim sonuçlarını, şube karşılaştırmasını ve raporları gör', group: 'Operasyon denetimi', scopes: ABR },
  { key: 'STOCK_ADJUST', label: 'Stok miktarını elle düzelt, depo stoğunu sıfırla, açılış miktarı yükle; sayımı onayla, satıştan geriye dönük düş', group: 'Stok', scopes: ABR },
  // 50. aşama: envanter sayımı girme ve depo transferi ayrı izinlerdir.
  { key: 'STOCK_COUNT', label: 'Envanter sayımı aç, say ve onaya gönder', group: 'Stok', scopes: ABR },
  { key: 'STOCK_TRANSFER', label: 'Depo transferi gönder, teslim al ve iptal et', group: 'Stok', scopes: ABR },
  // Üretim (ikinci tur): merkez mutfak. Yürütme ve onay ayrı izinlerdir (dört göz).
  { key: 'PRODUCTION_MANAGE', label: 'Üretim hattı, plan ve iş emri oluştur; iş emrini yürüt (başlat, üretim kaydet, durdur, tamamla, iptal et); reçete sürümü öner', group: 'Stok', scopes: ABR },
  { key: 'PRODUCTION_APPROVE', label: 'Reçete sürümünü onayla ya da reddet, üretim planını kilitle ve kilidini aç, tamamlanan iş emrini geri al', group: 'Stok', scopes: ABR },
  // Kardo üstünlük turu (sevkiyat): şubenin merkezden ya da depodan ürün istemesi; onay ve sevk STOCK_TRANSFER ister.
  { key: 'STOCK_REQUEST', label: 'Merkezden ya da depodan ürün talebi oluştur, düzelt ve geri çek', group: 'Stok', scopes: ABR },
  // 54. aşama: işlem geçmişi ekranı ve destek talepleri.
  { key: 'AUDIT_VIEW', label: 'İşlem geçmişini gör ve dışa aktar (kim, ne zaman, neyi değiştirdi)', group: 'Hesap', scopes: A },
  { key: 'SUPPORT_CREATE', label: 'Destek talebi aç ve yazışmayı sürdür', group: 'Hesap', scopes: ABR },
  // Veri API'si ve dış bağlantılar (52. aşama, API_ACCESS modülü): anahtarlar, kullanım, yazma kayıtları.
  { key: 'API_MANAGE', label: 'Veri API\'si anahtarlarını oluştur ve iptal et, kullanım ve yazma kayıtlarını gör', group: 'Bağlantılar', scopes: A },
  // Yapay zekâ asistanı (56. aşama, AI modülü). Asistan yalnız kişinin kendi yetkisindeki veriyi okur.
  { key: 'AI_USE', label: 'Yapay zekâ asistanını kullan (yalnız kendi yetkisindeki veriyi okur)', group: 'Yapay zekâ', scopes: ABR },
  // Dış asistana veri vermek ayrı izindir; asistanı kullanma izniyle birlikte geçerlidir.
  { key: 'AI_CONNECT', label: 'Kendi adına dış asistan bağla (ChatGPT, Claude gibi; yalnız kendi yetkisindeki veriyi okur)', group: 'Yapay zekâ', scopes: ABR },
  { key: 'AI_MANAGE', label: 'Yapay zekâ ayarlarını, kredi kullanımını ve bütün dış asistan bağlantılarını yönet', group: 'Yapay zekâ', scopes: A },
  // Ücret (hassas: hazır rollerde yalnızca hesap sahibinde)
  { key: 'PAYROLL_VIEW', label: 'Personel ücretlerini, maliyetini, ödemelerini ve tahmini maaşı gör', group: 'Ücret', scopes: ABR },
  { key: 'PAYROLL_MANAGE', label: 'Personel ücretlerini, hak ediş ve ödemelerini gir ve değiştir', group: 'Ücret', scopes: AB },
  // Satış ekranı (POS-1, POS modülü). Katalogu işletme düzeyinde düzenlemek için POS_MANAGE işletmeyi kapsamalıdır.
  { key: 'POS_SELL', label: 'Satış ekranında satış yap (terminalde PIN ile)', group: 'Satış ekranı', scopes: ABR },
  { key: 'POS_MANAGE', label: 'Satış kataloğunu, şube fiyatlarını, ödeme yöntemlerini, terminalleri ve personel PIN\'lerini yönet', group: 'Satış ekranı', scopes: ABR },
  { key: 'POS_ORDER_NOTIFY', label: 'Yeni sipariş bildirimi al', group: 'Satış ekranı', scopes: ABR },
  { key: 'POS_PAYMENT_NOTIFY', label: 'Ödeme bildirimi al', group: 'Satış ekranı', scopes: ABR },
  { key: 'BOSS_VIEW', label: 'Yönetici canlı durum şeridini gör (Boss)', group: 'Hesap', scopes: A },
  { key: 'PANO_VIEW', label: 'Dönem panosunu gör', group: 'Hesap', scopes: A },
  { key: 'STOCK_CRITICAL_NOTIFY', label: 'Kritik stok bildirimi al', group: 'Stok', scopes: ABR },
  { key: 'STOCK_HANDOVER', label: 'Transfer teslim ve gönderim formunu aç', group: 'Stok', scopes: ABR },
  // POS-3: salon ve masa. Masa planı, bölümler ve terminal profilleri POS_MANAGE ile yönetilir.
  { key: 'POS_TABLE_TAKEOVER', label: 'Satış ekranında başka personelin düzenlediği (kilitlediği) adisyonu devral', group: 'Satış ekranı', scopes: ABR },
  { key: 'POS_STOCK_OUT', label: 'Satış ekranında ürünü ya da seçeneği "tükendi" işaretle ve kaldır', group: 'Satış ekranı', scopes: ABR },
  { key: 'POS_ASSIGN_WAITER', label: 'Satış ekranında masayı (adisyonu) başka personele ata', group: 'Satış ekranı', scopes: ABR },
  // POS-4: adisyon işlemleri. Yetkisi olmayan ya da rol limitini aşan işlem, yetkili birinin yerinde PIN onayıyla yapılır.
  { key: 'POS_VIEW_ALL_TICKETS', label: 'Satış ekranında başkasının adisyonlarını gör ve aç; kapalıysa yalnız kendi adisyonlarını görür', group: 'Satış ekranı', scopes: ABR },
  { key: 'POS_VIEW_CLOSED_TICKETS', label: 'Satış ekranında kapanan ve iptal edilen adisyonların geçmişini gör', group: 'Satış ekranı', scopes: ABR },
  { key: 'POS_VIEW_PAST_TICKETS', label: 'Satış ekranında önceki kasaların kapanan adisyonlarını gör; kapalıysa yalnız açık kasanınkileri görür', group: 'Satış ekranı', scopes: ABR },
  { key: 'POS_MOVE_TABLE', label: 'Satış ekranında adisyonu başka masaya taşı', group: 'Satış ekranı', scopes: ABR },
  { key: 'POS_MERGE_TABLE', label: 'Satış ekranında masaları (adisyonları) birleştir ve birleştirmeyi geri al', group: 'Satış ekranı', scopes: ABR },
  { key: 'POS_MERGE_AREAS', label: 'Satış ekranında farklı bölümlerin masalarını (adisyonlarını) birleştir; masa birleştirme yetkisiyle birlikte geçerlidir', group: 'Satış ekranı', scopes: ABR },
  { key: 'POS_MOVE_LINES', label: 'Satış ekranında ürünleri adisyonlar ve masalar arasında taşı', group: 'Satış ekranı', scopes: ABR },
  { key: 'POS_TREAT', label: 'Satış ekranında ikram yap', group: 'Satış ekranı', scopes: ABR },
  { key: 'POS_VOID', label: 'Satış ekranında kayda geçmiş ürünü (kalemi) iptal et', group: 'Satış ekranı', scopes: ABR },
  { key: 'POS_WASTE', label: 'Satış ekranında ürünü zayi (atık) olarak çıkar', group: 'Satış ekranı', scopes: ABR },
  { key: 'POS_DISCOUNT', label: 'Satış ekranında kalem ve adisyon indirimi yap, servis ücretini kaldır', group: 'Satış ekranı', scopes: ABR },
  { key: 'POS_PRICE_OVERRIDE', label: 'Satış ekranında kalemin fiyatını düşür, açık fiyatlı ürün sat', group: 'Satış ekranı', scopes: ABR },
  // POS-4b: fiyat artırma ayrı yetki (düşürme POS_PRICE_OVERRIDE).
  { key: 'POS_PRICE_INCREASE', label: 'Satış ekranında kalemin fiyatını artır', group: 'Satış ekranı', scopes: ABR },
  { key: 'POS_APPROVE', label: 'Satış ekranında başkasının işlemini PIN ile onayla (rol limitlerinden ve iade dışındaki onay kurallarından muaf)', group: 'Satış ekranı', scopes: ABR },
  // POS-5: ödeme, iade, cari, sadakat.
  { key: 'POS_TAKE_PAYMENT', label: 'Satış ekranında ödeme al (parçalı ödeme, hesap bölme, bahşiş)', group: 'Satış ekranı', scopes: ABR },
  { key: 'POS_PAYMENT_VOID', label: 'Satış ekranında alınmış ödemeyi sil (kartlıda cihazda iptal)', group: 'Satış ekranı', scopes: ABR },
  { key: 'POS_PAYMENT_EDIT', label: 'Satış ekranında ödemenin yöntemini düzelt', group: 'Satış ekranı', scopes: ABR },
  { key: 'POS_REFUND', label: 'Alınmış ödemeyi iade et (kapanmış ya da açık adisyonda)', group: 'Satış ekranı', scopes: ABR },
  { key: 'POS_UNPAID', label: 'Adisyonu "Ödenmez" ile kapat (ciroya girmez, ikram gibi raporlanır)', group: 'Satış ekranı', scopes: ABR },
  { key: 'POS_LOYALTY', label: 'Satış ekranında sadakat puanıyla ödeme al ve sadakat ödülü kullandır', group: 'Satış ekranı', scopes: ABR },
  { key: 'POS_ACCOUNT_MANAGE', label: 'Satış ekranında cari hesapları gör, cariye yaz, tahsilat al ve cari limitini onayla', group: 'Satış ekranı', scopes: ABR },
  { key: 'POS_REOPEN', label: 'Kapanmış adisyonu yeniden aç', group: 'Satış ekranı', scopes: ABR },
  // POS-6: para çekmecesi (ödeme yöntemi bayrağıyla açılış yetki istemez; elle/satışsız açılış ister ve raporlanır).
  { key: 'POS_REPORTS_VIEW', label: 'Satış ekranı ve kasa raporlarını gör', group: 'Satış ekranı', scopes: ABR },
  { key: 'POS_CASH_DRAWER', label: 'Satış ekranında para çekmecesini elle (satışsız) aç', group: 'Satış ekranı', scopes: ABR },
  // Kardo eşlemesi (personel2): adisyon iptali kalem iptalinden ayrıldı; hesap fişini yeniden basmak ayrı yetki.
  { key: 'POS_TICKET_CANCEL', label: 'Satış ekranında adisyonun tamamını iptal et', group: 'Satış ekranı', scopes: ABR },
  { key: 'POS_REPRINT', label: 'Satış ekranında hesap fişini yeniden yazdır', group: 'Satış ekranı', scopes: ABR },
  // Rezervasyon: gelmeme geçmişi ve engel notu ayrı izindir; izni olmayana varlığı da söylenmez.
  { key: 'POS_RESERVATION', label: 'Rezervasyonları, bekleme listesini ve misafir kartını gör ve yönet', group: 'Satış ekranı', scopes: ABR },
  { key: 'POS_WIFI', label: 'Şubenin Wi-Fi adını ve şifresini gör, ekle, değiştir ve sil', group: 'Satış ekranı', scopes: ABR },
  { key: 'POS_GUEST_HISTORY', label: 'Misafirin gelmeme geçmişini ve engel notunu gör, misafiri engelle', group: 'Satış ekranı', scopes: ABR },
] as const satisfies readonly PermissionDef[];

export type PermissionKey = (typeof PERMISSIONS)[number]['key'];

const BY_KEY = new Map<string, PermissionDef>(PERMISSIONS.map((p) => [p.key, p]));

export function getPermission(key: string): PermissionDef | undefined {
  return BY_KEY.get(key);
}

export function isScopeAllowed(key: string, scope: PermissionScope): boolean {
  return BY_KEY.get(key)?.scopes.includes(scope) ?? false;
}
