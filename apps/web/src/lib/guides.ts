/**
 * Rehber turları (51. aşama). Her tur bir sayfaya bağlıdır ve yalnızca o
 * sayfayı görebilen kişiye önerilir. Adımlar sayfadaki bir öğeyi işaret
 * eder (`target` CSS seçicisi); öğe bulunamazsa balon ekranın ortasında
 * çıkar, tur bozulmaz. İlerleme kişiye özeldir ve sunucuda tutulur
 * (GET/PUT/DELETE /guides/progress).
 */
import { useMutation, useQueryClient } from '@tanstack/react-query';

import type { MyAccess } from '../api/types';
import { INSPECTION_ANY } from './inspections';
import { LEDGER_READERS } from './ledger';
import { modelAllows } from './businessModel';
import { moduleOn } from './modules';
import { activeItem, groupKey, itemMatches, type MenuGroupLike } from './navMenu';
import { can, canAny, isOwner } from './permissions';
import { POS_PATHS } from './posPanel';
import { useAccountQuery } from './queries';
import { useSession } from './session';
import { PART_A_TOURS } from './tours/partA';
import { PART_B_TOURS } from './tours/partB';
import { PART_C_TOURS } from './tours/partC';
import { PART_D_TOURS } from './tours/partD';
import { PART_E_TOURS } from './tours/partE';
import { PART_F_TOURS } from './tours/partF';
import { PART_G_TOURS } from './tours/partG';
import { PART_H_TOURS } from './tours/partH';
import { PART_I_TOURS } from './tours/partI';
import { PART_K_TOURS } from './tours/partK';
import { PART_AG_TOURS } from './tours/partAg';
import { PART_K_EGITIM_TOURS } from './tours/partKegitim';
import { PART_MERKEZ_TOURS } from './tours/partMerkez';
import { PART_PANEL_TOURS } from './tours/partPanel';
import { type GuideNeed, needOf } from './guideNeeds';
import { MENU, PRIMARY, TABLE, TABS, TITLE, TOUR_SECTIONS, type TourDef } from './tours/types';
import { t as translate, tx } from '../i18n';

export { TOUR_SECTIONS };
export type { TourDef, TourSection, TourStep } from './tours/types';

export type GuideStatus = 'STARTED' | 'DONE' | 'SKIPPED' | 'SNOOZED' | 'DISMISSED';

export interface GuideProgress {
  guideKey: string;
  status: GuideStatus;
  step: number;
  remindAt: string | null;
  completedAt: string | null;
  updatedAt: string;
  suggest: boolean;
}

export interface GuideProgressList {
  suggestionsOff: boolean;
  items: GuideProgress[];
  done: number;
  /** Hesapta henüz olmayan kayıt türleri (eski sunucuda alan yok: hiçbir rehber kilitlenmez). */
  missing?: GuideNeed[];
}

export type { GuideNeed } from './guideNeeds';

/** Elle yazılmış ilk turlar; bölüm dosyalarındakiler `TOURS` içinde arkasına eklenir. */
const CORE_TOURS: TourDef[] = [
  {
    key: 'kabuk',
    title: tx('Panelde gezinme'),
    path: '/panel',
    section: tx('Başlangıç'),
    summary: tx('Menü, komut paleti, bildirimler ve yardım düğmesi.'),
    steps: [
      { title: tx('Hoş geldiniz'), text: tx('Bu kısa tur panelin nasıl kullanıldığını gösterir. İstediğiniz an kapatabilir, sonra Rehberler sayfasından yeniden başlatabilirsiniz.') },
      { target: MENU, title: tx('Ana menü'), text: tx('Ekranlar iş alanına göre gruplanır. Yalnızca yetkiniz olan ekranları görürsünüz.') },
      { target: '[data-tour="search"]', title: tx('Her şeyi arayın'), text: tx('Ctrl+K (Mac\'te Cmd+K) ile sayfa, ayar, kişi, fiş, fatura ya da ürün arayın; Enter ile açın.') },
      { target: '[data-tour="notifications"]', title: tx('Bildirimler'), text: tx('Onay bekleyen işler ve hatırlatmalar burada toplanır.') },
      { target: '[data-tour="help"]', title: tx('Yardım'), text: tx('Bu sayfanın turu, rehberler, yenilikler ve kısayollar bu düğmenin altındadır.') },
    ],
  },
  {
    key: 'ilk-satis',
    title: tx('İlk satışa hazırlık'),
    path: '/panel/satis-ekrani/katalog',
    section: tx('Başlangıç'),
    summary: tx('Ürün, masa, ödeme yöntemi ve PIN: dört sayfada satışa hazır olun.'),
    permission: 'POS_MANAGE',
    journey: true,
    steps: [
      { target: PRIMARY, title: tx('Ürünlerinizi ekleyin'), text: tx('Satış ekranında yalnız buradaki ürünler görünür. Birkaç ürün ekleyip sonraki adıma geçin; kalanını sonra tamamlarsınız.') },
      { path: '/panel/satis-ekrani/salon', target: '[data-tour="salon-add-area"]', title: tx('Masalarınızı yerleştirin'), text: tx('Bölüm ekleyip masaları yerleştirin. Masasız çalışıyorsanız bu adımı geçin; hızlı satış masa istemez.') },
      { path: POS_PATHS.paymentMethods, target: TITLE, title: tx('Ödeme yöntemlerini seçin'), text: tx('Kasada kullanacağınız nakit, kart ve yemek kartı düğmelerini burada açın.') },
      { path: POS_PATHS.terminals, target: TITLE, title: tx('Kasayı ve PIN\'i hazırlayın'), text: tx('Kasa cihazını tanıtın ve çalışanlara PIN verin. Satış ekranı bu PIN ile açılır.') },
    ],
  },
  {
    key: 'genel-bakis',
    title: tx('Genel bakış'),
    path: '/panel',
    section: tx('Anasayfa'),
    summary: tx('Dönem seçimi, kartlar ve dikkat listesi.'),
    steps: [
      { target: TITLE, title: tx('Genel bakış'), text: tx('Günün özeti ve dikkat isteyen işler burada. Kartlar yalnızca yetkinizin yettiği şubeleri sayar.') },
      { target: '[data-tour="pano-period"]', title: tx('Dönem seçimi'), text: tx('Bugün, dün, bu hafta, geçen hafta, bu ay ya da özel bir aralık seçin. Bütün kartlar seçilen döneme ve bir önceki eş döneme göre hesaplanır.') },
      { target: '[data-tour="pano-trend"]', title: tx('Haftalık eğilim'), text: tx('Son haftaların satışı ve tek cümlelik özet: bu hafta nasıl gidiyor, hangi şube ayrışıyor.') },
      { target: '[data-tour="pano-shortcuts"]', title: tx('Kısayollar'), text: tx('Sık kullanılan ekranlar yetkinize göre burada listelenir.') },
    ],
  },
  {
    key: 'kisiler',
    title: tx('Kişiler ve davet'),
    path: '/panel/kisiler',
    section: tx('Personel'),
    summary: tx('Ekibi davet etme, rol ve şube atama.'),
    permission: 'MEMBER_VIEW',
    steps: [
      { target: TITLE, title: tx('Kişiler'), text: tx('Hesaptaki herkes burada: rolü, şubesi ve davet durumu.') },
      { target: PRIMARY, title: tx('Davet edin'), text: tx('Telefon ya da e-postayla bağlantı gönderin; kişi kendi telefonundan katılır.') },
      { target: TABLE, title: tx('Liste'), text: tx('Bir satıra tıklayarak kişinin kartını açın: vardiyaları, izinleri, belgeleri ve ücret geçmişi orada.') },
    ],
  },
  {
    key: 'vardiya',
    title: tx('Vardiya planı'),
    path: '/panel/vardiya',
    section: tx('Personel'),
    summary: tx('Haftalık plan, şablonlar ve yayınlama.'),
    permission: 'SHIFT_MANAGE',
    steps: [
      { target: TITLE, title: tx('Vardiya planı'), text: tx('Haftayı şube şube planlayın. Çakışmalar ve izinler hücrede uyarı olarak görünür.') },
      { target: 'main table', title: tx('Hücreye tıklayın'), text: tx('Boş hücreye tıklayıp vardiya ekleyin; dolu hücreden düzenleyin ya da taşıyın.') },
      { title: tx('Yayınlayın'), text: tx('Plan hazır olunca yayınlayın; ekip bildirim alır. Şablonlarla haftayı tek seferde doldurabilirsiniz.') },
    ],
  },
  {
    key: 'giris-cikis',
    title: tx('Giriş-çıkış ve düzeltme'),
    path: '/panel/giris-cikis',
    section: tx('Personel'),
    summary: tx('Kim içeride, eksik çıkışlar ve düzeltmeler.'),
    permission: 'ATTENDANCE_MANAGE',
    steps: [
      { target: TITLE, title: tx('Giriş-çıkış'), text: tx('Günün kayıtları: geç kalan, çıkış yapmayan ve plan dışı gelen burada işaretlenir.') },
      { target: TABLE, title: tx('Düzeltme'), text: tx('Yanlış saatli kaydı satırdan düzeltin; eski ve yeni saat geçmişte kalır.') },
    ],
  },
  {
    key: 'izinler',
    title: tx('İzinler'),
    path: '/panel/izinler',
    section: tx('Personel'),
    summary: tx('İzin onayı, bakiye ve takvim.'),
    permission: 'LEAVE_APPROVE',
    steps: [
      { target: TITLE, title: tx('İzinler'), text: tx('Bekleyen talepleri onaylayın ya da gerekçe yazarak reddedin.') },
      { title: tx('Bakiye'), text: tx('Yıllık izin bakiyesi onayla birlikte güncellenir; kişinin kartında geçmişi görünür.') },
    ],
  },
  {
    key: 'gorevler',
    title: tx('Görevler'),
    path: '/panel/gorevler',
    section: tx('Personel'),
    summary: tx('Tekrarlı görevler, günün listesi ve değerlendirme.'),
    permission: 'TASK_MANAGE',
    steps: [
      { target: TITLE, title: tx('Görevler'), text: tx('Şubeye, role ya da kişiye görev verin; tekrarlı görevler her gün kendiliğinden oluşur.') },
      { target: PRIMARY, title: tx('Yeni görev'), text: tx('Fotoğraf, not ya da onay isteyen görevler oluşturabilirsiniz.') },
    ],
  },
  {
    key: 'vardiya-devri',
    title: tx('Devir notları'),
    path: '/panel/vardiya-devri',
    section: tx('Personel'),
    summary: tx('Giden vardiyanın bıraktığı işler ve kimin devraldığı.'),
    permission: 'TASK_MANAGE',
    steps: [
      { target: TITLE, title: tx('Devir notları'), text: tx('Personel bu sayfayı telefonundan da açar; işler biri bitirene kadar sonraki vardiyalara kalır.') },
      { title: tx('Kim devraldı'), text: tx('Her notun altında devralan kişi ve saati yazar.') },
    ],
  },
  {
    key: 'puantaj',
    title: tx('Puantaj'),
    path: '/panel/puantaj',
    section: tx('Personel'),
    summary: tx('Ay sonu çalışma çizelgesi ve dışa aktarma.'),
    permission: 'REPORT_VIEW',
    steps: [
      { target: TITLE, title: tx('Puantaj'), text: tx('Kişi kişi, gün gün çalışma süresi, izin ve devamsızlık.') },
      { title: tx('Dışa aktarın'), text: tx('Muhasebeye Excel olarak gönderin; hücredeki kısaltmaların anlamı sayfanın altında yazar.') },
    ],
  },
  {
    key: 'onaylar',
    title: tx('Onay kutusu'),
    path: '/panel/onaylar',
    section: tx('Personel'),
    summary: tx('İzin, mesai, düzeltme ve vardiya taleplerini tek yerden onaylama.'),
    anyOf: ['LEAVE_APPROVE', 'SHIFT_MANAGE', 'ATTENDANCE_MANAGE'],
    steps: [
      { target: TITLE, title: tx('Onay kutusu'), text: tx('Onayınızı bekleyen her şey türüne göre sekmelerde toplanır.') },
      { target: 'main [role="tablist"]', title: tx('Sekmeler'), text: tx('Sayılar menüdeki rozetle aynıdır; toplu onay destekleyen sekmelerde birden çok satırı seçebilirsiniz.') },
    ],
  },
  {
    key: 'satislar',
    title: tx('Satışlar'),
    path: '/panel/satislar',
    section: tx('Raporlar'),
    summary: tx('Ciro, fiş sayısı, sepet ortalaması ve hedefler.'),
    permission: 'SALES_VIEW',
    steps: [
      { target: TITLE, title: tx('Satışlar'), text: tx('Kasadan gelen satışlar şube ve gün bazında. Önceki döneme göre fark her rakamın altında.') },
      { title: tx('Veri tazeliği'), text: tx('Bir kasadan uzun süre veri gelmezse genel bakışta ve dikkat listesinde uyarı çıkar.') },
    ],
  },
  {
    key: 'fisler',
    title: tx('Fişler'),
    path: '/panel/fisler',
    section: tx('Raporlar'),
    summary: tx('Fiş arama, iptal ve indirim incelemesi.'),
    permission: 'SALES_VIEW',
    steps: [
      { target: TITLE, title: tx('Fişler'), text: tx('Tarih, şube, tutar ya da fiş numarasıyla arayın; satıra tıklayınca fişin dökümü açılır.') },
      { title: tx('Komut paletinden'), text: tx('Fiş numarasını Ctrl+K ile de arayabilirsiniz.') },
    ],
  },
  {
    key: 'faturalar',
    title: tx('Faturalar'),
    path: '/panel/finans/faturalar',
    section: tx('Muhasebe'),
    summary: tx('Alış ve satış faturaları, vade ve ödeme.'),
    anyOf: LEDGER_READERS,
    steps: [
      { target: TITLE, title: tx('Faturalar'), text: tx('Vadesi geçen ve onay bekleyen faturalar üstte süzülebilir.') },
      { target: PRIMARY, title: tx('Yeni fatura'), text: tx('Kalemleri girin; KDV ve toplam kendiliğinden hesaplanır.') },
    ],
  },
  {
    key: 'stok-durumu',
    title: tx('Stok durumu'),
    path: '/panel/stok/durum',
    section: tx('Stok'),
    summary: tx('Depo depo miktar, kritik seviye ve hareketler.'),
    permission: 'STOCK_VIEW',
    steps: [
      { target: TITLE, title: tx('Stok durumu'), text: tx('Her ürünün depolardaki miktarı. Kritik seviyenin altına düşenler işaretlenir.') },
      { title: tx('Genel bakışta'), text: tx('Kritik ürün sayısı genel bakıştaki stok kartında ve dikkat listesinde de görünür.') },
    ],
  },
  {
    key: 'denetimler',
    title: tx('Operasyon denetimi'),
    path: '/panel/denetimler',
    section: tx('Yönetim'),
    summary: tx('Denetim formu, plan ve rapor.'),
    anyOf: INSPECTION_ANY,
    steps: [
      { target: TITLE, title: tx('Denetimler'), text: tx('Şube denetimlerini başlatın, puanları ve bulguları takip edin.') },
      { title: tx('Plan ve form'), text: tx('Soru bankasından form oluşturun, denetim planıyla düzenli tekrarlayın.') },
    ],
  },
  {
    key: 'roller',
    title: tx('Roller ve izinler'),
    path: '/panel/roller',
    section: tx('Yönetim'),
    summary: tx('Kim neyi görür, neyi değiştirir.'),
    permission: 'ROLE_VIEW',
    steps: [
      { target: TITLE, title: tx('Roller'), text: tx('Hazır roller çoğu işletmeye uyar. Bir rolü açıp izinleri ve kapsamı (hesap, işletme, şube, kendi) değiştirin.') },
      { title: tx('Kapsam'), text: tx('Şube kapsamlı bir yönetici yalnız atandığı şubeleri görür; menü ve kartlar buna göre süzülür.') },
    ],
  },
  // POS-3 geriye dönük (D3-5): salon ve masalar için üç adımlık tur.
  {
    key: 'salon',
    title: tx('Salon ve masalar'),
    path: '/panel/satis-ekrani/salon',
    needsTables: true,
    section: tx('Salon'),
    summary: tx('Bölüm ekleyin, masaları yerleştirin, krokiyi kaydedin.'),
    permission: 'POS_MANAGE',
    steps: [
      { target: '[data-tour="salon-add-area"]', title: tx('1. Bölüm ekleyin'), text: tx('Salon, Bahçe, Teras gibi bölümler satış ekranında sekme olur. Izgara boyutunu sonradan da değiştirebilirsiniz.') },
      { target: '[data-tour="salon-add-table"]', title: tx('2. Masa ekleyin'), text: tx('Masa ilk boş hücreye düşer; sürükleyerek ya da oklarla yerleştirin. Çok masa için "Toplu masa ekle".') },
      { target: '[data-tour="salon-save"]', title: tx('3. Krokiyi kaydedin'), text: tx('Kaydedince masalar bütün terminallerde hemen görünür. Masa sırasını üstteki listeden değiştirebilirsiniz.') },
    ],
  },
  {
    key: 'fiyat-degisiklikleri', path: '/panel/satis-raporlari/price-changes', title: tx('Fiyat değişiklikleri'),
    section: tx('Raporlar'), permission: 'SALES_VIEW', summary: tx('Bir dakikada fiyat farkını ve satış adedini inceleyin.'),
    steps: [
      { target: '[data-tour="rapor-donem"]', title: tx('Dönemi seçin'), text: tx('Bu ayın değişiklikleriyle başlarsınız. İki tarih seçip Tarihi uygula düğmesine basın.') },
      { target: '[data-tour="rapor-ara"]', title: tx('Değişikliği bulun'), text: tx('Ürün adı, kodu veya fiyatı değiştiren kişiyle arayın.') },
      { target: '[data-tour="rapor-sonuc"]', title: tx('Etkisini inceleyin'), text: tx('Eski ve yeni fiyatı, farkı ve değişiklikten önceki ve sonraki yedi günde satılan adetleri karşılaştırın.') },
    ],
  },
  {
    key: 'kalem-dokumu', path: '/panel/satis-raporlari/items', title: tx('Kalem dökümü'),
    section: tx('Raporlar'), permission: 'SALES_VIEW', summary: tx('Silinen kalemi bulun ve fişine gidin.'),
    steps: [
      { target: '[data-tour="rapor-donem"]', title: tx('Kalemleri daraltın'), text: tx('Şubeyi ve tarih aralığını seçin. İkram, indirim ve atık süzgeçlerini birlikte kullanabilirsiniz.') },
      { target: '[data-tour="kalem-mutfak"]', title: tx('Gönderimi kontrol edin'), text: tx('Masaya eklenmedi ile gönderilmeden silinenleri bulun. Gönderim bilgisi eksik olanları ayrıca süzebilirsiniz.') },
      { target: '[data-tour="rapor-sonuc"]', title: tx('Adisyonu açın'), text: tx('Fiş numarasının yanındaki gözle ayrıntıyı açın. Fişsiz taslakların satış tutarı sıfırdır.') },
    ],
  },
  {
    key: 'salon-bolum', needsTables: true, path: '/panel/satis-ekrani/salon', title: tx('Bölümün yerleşimi'),
    section: tx('Salon'), permission: 'POS_MANAGE', summary: tx('Seçili bölümde masa ve aksesuarları yerleştirin.'),
    steps: [
      { target: '[data-tour="bolum-masalar"]', title: tx('Bölümün masaları'), text: tx('Masa sırasını ve doluluğu kontrol edin. Liste sırası satış ekranındaki düz görünümü belirler.') },
      { target: '[data-tour="bolum-havuz"]', title: tx('Masayı konumlandırın'), text: tx('Krokide bir masa seçip beklemeye alın. Masa çipini ve ardından boş bir hücreyi seçerek taşıyın.') },
      { target: '[data-tour="bolum-palet"]', title: tx('Aksesuar yerleştirin'), text: tx('Hücre seçerek yerleştirmeyi açın. Bir aksesuar ve boş bir hücre seçin. Esc ile vazgeçebilirsiniz.') },
      { target: '[data-tour="salon-save"]', title: tx('Krokiyi yayınlayın'), text: tx('Bekleyen masaları yerleştirin ve kaydedin. POS’ta tasarım modunu açınca bölüm krokisi satış ekranında görünür.') },
    ],
  },
];

/** Bütün turlar: bölüm sırasına göre dizilir, aynı bölümde yazıldıkları sırada kalır. */
export const TOURS: TourDef[] = [...CORE_TOURS, ...PART_A_TOURS, ...PART_B_TOURS, ...PART_C_TOURS, ...PART_D_TOURS, ...PART_E_TOURS, ...PART_F_TOURS, ...PART_G_TOURS, ...PART_H_TOURS, ...PART_I_TOURS, ...PART_K_TOURS, ...PART_AG_TOURS, ...PART_K_EGITIM_TOURS, ...PART_MERKEZ_TOURS, ...PART_PANEL_TOURS]
  .map((t, i) => ({ t, i }))
  .sort((a, b) => TOUR_SECTIONS.indexOf(a.t.section) - TOUR_SECTIONS.indexOf(b.t.section) || a.i - b.i)
  .map(({ t }) => t);

/**
 * Panel turunun menü durakları: iş alanı başına bir durak. Birden çok grup
 * yazılıysa menüde bulunan ilki gösterilir (stok ya da muhasebe, sadakat ya da QR menü).
 */
const MENU_STOPS: { group: string; title: string; text: string }[][] = [
  [
    { group: 'satis-ekrani', title: tx('Satış ekranı'), text: tx('Ürünler, masalar, ödeme yöntemleri ve kasa cihazları buradan yönetilir. Satış ekranını da buradan açarsınız.') },
    { group: 'satis', title: tx('Satış ve kasa'), text: tx('Kasalardan gelen satışlar, fişler ve gün sonu sayımı buradadır.') },
  ],
  [{ group: 'personel', title: tx('Personel'), text: tx('Ekibi davet edin, vardiya planlayın, giriş-çıkış ve izinleri izleyin.') }],
  [
    { group: 'stok', title: tx('Stok'), text: tx('Depodaki miktarlar, mal girişi, sayım ve reçeteler buradadır.') },
    { group: 'muhasebe', title: tx('Muhasebe'), text: tx('Giderler, faturalar, cari hesaplar ve kasa kapanışları buradadır.') },
  ],
  [
    { group: 'sadakat', title: tx('Sadakat'), text: tx('Üyeler, puanlar, ödüller ve müşteri uygulaması buradan yönetilir.') },
    { group: 'qr', title: tx('QR menü'), text: tx('Misafirin telefonunda açılan menü ve geri bildirimler buradadır.') },
  ],
  [{ group: 'raporlar', title: tx('Raporlar'), text: tx('Ciro, ürün, personel ve şube karşılaştırmaları. Raporların çoğu dosya olarak iner.') }],
  [{ group: 'entegrasyon', title: tx('Yapay zekâ ve entegrasyonlar'), text: tx('Asistana soru sorun, dış uygulamaları bağlayın.') }],
  [{ group: 'yonetim', title: tx('Yönetim'), text: tx('Şubeler, roller, ayarlar ve abonelik buradadır.') }],
];

/** Menüdeki grubun turda işaret edilen yeri (`NavMenu`, `NavRail`). */
export const navGroupTarget = (key: string) => `[data-nav-group="${key}"]`;

/** Panel turuna, kişinin menüsünde bulunan iş alanlarının duraklarını ekler. İkiden az durak kalıyorsa tur olduğu gibi kalır. */
export function withMenuStops(tour: TourDef, groups: readonly MenuGroupLike[] | undefined): TourDef {
  if (tour.key !== 'kabuk' || !groups) return tour;
  const stops = MENU_STOPS.flatMap((options) => {
    const stop = options.find((o) => groups.some((g) => groupKey(g) === o.group));
    return stop ? [{ target: navGroupTarget(stop.group), optional: true, title: stop.title, text: stop.text }] : [];
  });
  if (stops.length < 2) return tour;
  const at = tour.steps.findIndex((s) => s.target === MENU) + 1;
  return { ...tour, steps: [...tour.steps.slice(0, at), ...stops, ...tour.steps.slice(at)] };
}

export function canSeeTour(access: MyAccess | undefined | null, t: TourDef): boolean {
  if (!access || (t.needsTables && access.tableSales === false)) return false;
  if (!modelAllows(access, t.models) || (t.needsModule && !moduleOn(access, t.needsModule))) return false;
  if (t.ownerOnly) return isOwner(access);
  if (t.anyOf) return canAny(access, t.anyOf);
  return !t.permission || can(access, t.permission);
}

/** Masasız işletmede çok sayfalı turun masa adımı da atlanır. */
const TABLELESS_TOURS = TOURS.map((t) => (t.journey ? { ...t, steps: t.steps.filter((s) => s.path !== '/panel/satis-ekrani/salon') } : t));

export const toursFor = (access: MyAccess | undefined | null) => (access?.tableSales === false ? TABLELESS_TOURS : TOURS).filter((t) => canSeeTour(access, t));

/** Adresi yol ve sorgu olarak ayırır (`/a?sekme=b` → `/a`, `?sekme=b`). */
function splitPath(pathname: string): [string, string] {
  const i = pathname.indexOf('?');
  const path = (i < 0 ? pathname : pathname.slice(0, i)).replace(/\/+$/, '') || '/';
  return [path, i < 0 ? '' : pathname.slice(i)];
}

/** Tur bu adreste mi açılır (sorgulu tur yalnız sorgu değerleri de tutunca). */
export function tourIsHere(tour: Pick<TourDef, 'path'>, pathname: string): boolean {
  const [clean, search] = splitPath(pathname);
  return itemMatches({ to: tour.path, end: true }, clean, search);
}

/**
 * Sayfanın turu (aynı sayfada birden çok varsa ilki). Adres sorgu da
 * taşıyabilir: yolunda sorgu olan tur (ör. `?sekme=gunluk-hesap`) yalnız o
 * sorgu değerleri adreste de varsa eşleşir ve sorgusuz turdan önce gelir.
 */
export function tourForPath(access: MyAccess | undefined | null, pathname: string): TourDef | undefined {
  const [clean, search] = splitPath(pathname);
  const visible = toursFor(access);
  return (
    visible.find((t) => t.path.includes('?') && itemMatches({ to: t.path, end: true }, clean, search)) ??
    visible.find((t) => t.path === clean && t.key !== 'kabuk' && !t.journey) ??
    visible.find((t) => t.path === clean)
  );
}

/** Anahtar için yol parçası: Türkçe harfler ASCII'ye çevrilir, gerisi tireye. */
export function pathSlug(path: string): string {
  const map: Record<string, string> = { ç: 'c', ğ: 'g', ı: 'i', ö: 'o', ş: 's', ü: 'u', â: 'a', î: 'i', û: 'u' };
  const slug = path
    .replace(/^\/panel\/?/, '')
    .toLocaleLowerCase('tr')
    .replace(/[çğıöşüâîû]/g, (c) => map[c] ?? c)
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug || 'genel';
}

/**
 * Elle yazılmış turu olmayan menü sayfası için kısa tanıtım turu (çip her
 * sayfada görünsün diye). Menü kaydından türer; sayfada bulunmayan öğe
 * adımları (`optional`) sessizce atlanır. Kendiliğinden önerilmez.
 */
export function introTourFor(groups: readonly MenuGroupLike[] | undefined, pathname: string): TourDef | undefined {
  if (!groups?.length) return undefined;
  const [clean, search] = splitPath(pathname);
  const hit = activeItem(groups as MenuGroupLike[], clean, search);
  if (!hit) return undefined;
  const { group, item } = hit;
  const where = item.section ? `${group.label} › ${item.section}` : group.label;
  return {
    key: `sayfa-${pathSlug(item.to)}`.slice(0, 60).replace(/-+$/, ''),
    title: item.label,
    path: clean,
    section: tx('Başlangıç'),
    summary: translate('{label} sayfasının kısa tanıtımı: başlık, ana işlem, sekmeler ve liste.', { label: item.label }),
    intro: true,
    steps: [
      { target: TITLE, title: item.label, text: translate('Bu sayfa menüde {where} altında. Başlığın altındaki açıklama sayfanın ne işe yaradığını özetler.', { where }) },
      { target: PRIMARY, optional: true, title: translate('Ana işlem'), text: translate('Yeni kayıt ya da sayfanın ana işlemi bu düğmeyle başlar. Yetkiniz yoksa düğme görünmez.') },
      { target: TABS, optional: true, title: translate('Sekmeler'), text: translate('Sayfa bölümlere ayrılmıştır; sekmeler arasında geçerek ilgili bölümü açın.') },
      { target: TABLE, optional: true, title: translate('Liste'), text: translate('Kayıtlar burada listelenir. Yalnızca yetkinizin yettiği şubelerin kayıtları gelir.') },
      { target: '[data-tour="help"]', title: translate('Takılırsanız'), text: translate('Yardım menüsünden rehberlere, sık sorulanlara ve destek talebine ulaşırsınız. Destek talebine bu sayfa kendiliğinden eklenir.') },
    ],
  };
}

/** Sayfanın turu: elle yazılmış tur varsa o, yoksa menüden türeyen tanıtım. */
export function pageTourFor(access: MyAccess | undefined | null, pathname: string, groups?: readonly MenuGroupLike[]): TourDef | undefined {
  return tourForPath(access, pathname) ?? (access ? introTourFor(groups, pathname) : undefined);
}

/** Sayfanın bütün rehberleri: önce sayfanın kendi turu, sonra aynı sayfadaki öbür turlar (panel turu hariç). */
export function toursForPath(access: MyAccess | undefined | null, pathname: string): TourDef[] {
  const first = tourForPath(access, pathname);
  if (!first) return [];
  const [clean] = splitPath(pathname);
  const rest = toursFor(access).filter((t) => t.key !== first.key && t.key !== 'kabuk' && splitPath(t.path)[0] === clean);
  return [first, ...rest.filter((t) => !t.journey), ...rest.filter((t) => t.journey)];
}

/** Rehberin eksik ön koşulu; başlatılabiliyorsa `undefined`. */
export function lockOf(tour: Pick<TourDef, 'key'>, progress: Pick<GuideProgressList, 'missing'> | undefined) {
  const need = needOf(tour.key);
  return need && progress?.missing?.includes(need.need) ? need : undefined;
}

/** Biten rehberin ardından önerilecek olan: aynı bölümde sırada bekleyen, yoksa sonraki bölümün ilki. */
export function nextTour(access: MyAccess | undefined | null, after: Pick<TourDef, 'key' | 'section'>, progress: GuideProgressList | undefined): TourDef | undefined {
  const all = toursFor(access);
  const at = all.findIndex((t) => t.key === after.key);
  // Bölümün kalanı, bölümün başı, sonraki bölümler, önceki bölümler.
  const later = [...all.slice(at + 1), ...all.slice(0, Math.max(0, at))];
  const order = [...later.filter((t) => t.section === after.section), ...later.filter((t) => t.section !== after.section)];
  return order.find((t) => t.key !== after.key && isUnfinished(progress?.items.find((i) => i.guideKey === t.key)) && !lockOf(t, progress));
}

/** Olayla gelen anahtarın turu: kişinin görebildiği turlar ya da bulunulan sayfanın tanıtımı. */
export function findTour(access: MyAccess | undefined | null, key: string, pathname: string, groups?: readonly MenuGroupLike[]): TourDef | undefined {
  const tour = toursFor(access).find((t) => t.key === key);
  if (tour) return tour;
  const intro = access ? introTourFor(groups, pathname) : undefined;
  return intro?.key === key ? intro : undefined;
}

/** Bitmemiş rehber: hiç başlanmamış, yarıda kalmış ya da ertelenmiş. */
export function isUnfinished(row: Pick<GuideProgress, 'status'> | undefined): boolean {
  return !row || row.status === 'STARTED' || row.status === 'SNOOZED';
}

/** Bölüm bölüm tamamlanma: kişinin görebildiği turlardan kaçı bitti, kaçı yarıda. */
export function sectionProgress(tours: readonly TourDef[], progress: GuideProgressList | undefined) {
  const status = new Map(progress?.items.map((i) => [i.guideKey, i.status]) ?? []);
  return TOUR_SECTIONS.map((section) => {
    const list = tours.filter((t) => t.section === section);
    return {
      section,
      total: list.length,
      done: list.filter((t) => status.get(t.key) === 'DONE').length,
      started: list.filter((t) => status.get(t.key) === 'STARTED').length,
    };
  }).filter((x) => x.total > 0);
}

/**
 * Sayfa açılınca önerilecek tur: daha önce hiç görülmemiş ya da ertelemesi
 * dolmuş olan. Bütün öneriler kapatıldıysa hiçbiri.
 */
export function suggestedTour(access: MyAccess | undefined | null, pathname: string, progress: GuideProgressList | undefined): TourDef | undefined {
  if (!progress || progress.suggestionsOff) return undefined;
  // Sekmeye özgü tur (`?sekme=`) sayfanın genel turundan önce önerilir.
  const here = toursFor(access).filter((t) => tourIsHere(t, pathname));
  return [...here.filter((t) => t.path.includes('?')), ...here.filter((t) => !t.path.includes('?') && !t.journey), ...here.filter((t) => t.journey)].find((t) => {
    if (lockOf(t, progress)) return false;
    const row = progress.items.find((i) => i.guideKey === t.key);
    return !row || row.suggest;
  });
}

export const GUIDE_STATUS_TEXT: Record<GuideStatus, string> = {
  STARTED: tx('Yarıda kaldı'),
  DONE: tx('Tamamlandı'),
  SKIPPED: tx('Atlandı'),
  SNOOZED: tx('Ertelendi'),
  DISMISSED: tx('Gösterilmiyor'),
};

export interface TeamGuideRow {
  membershipId: string;
  name: string;
  role: string;
  done: string[];
  started: string[];
  skipped: number;
  lastActivityAt: string | null;
}

/** Ekibin rehber durumu (yalnız hesap sahibi). */
export const useTeamGuides = (enabled: boolean) => useAccountQuery<TeamGuideRow[]>('guides-team', '/guides/team', enabled);

export const useGuideProgress = (enabled = true) => useAccountQuery<GuideProgressList>('guides', '/guides/progress', enabled);

export function useGuideMutations() {
  const { api } = useSession();
  const qc = useQueryClient();
  const done = (data: GuideProgressList | { removed: number }) => {
    if ('items' in data) qc.setQueriesData({ queryKey: ['guides'] }, data);
    else qc.invalidateQueries({ queryKey: ['guides'] });
  };
  const set = useMutation({
    mutationFn: (v: { key: string; status: GuideStatus; step?: number; remindDays?: number }) =>
      api.put<GuideProgressList>(`/guides/progress/${encodeURIComponent(v.key)}`, { status: v.status, step: v.step, remindDays: v.remindDays }),
    onSuccess: done,
  });
  const reset = useMutation({
    mutationFn: (key?: string) => api.delete<{ removed: number }>(key ? `/guides/progress/${encodeURIComponent(key)}` : '/guides/progress'),
    onSettled: () => qc.invalidateQueries({ queryKey: ['guides'] }),
  });
  return { set, reset };
}
