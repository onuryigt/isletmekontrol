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
import { activeItem, itemMatches, type MenuGroupLike } from './navMenu';
import { can, canAny, isOwner } from './permissions';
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
import { MENU, PRIMARY, TABLE, TABS, TITLE, TOUR_SECTIONS, type TourDef } from './tours/types';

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
}

/** Elle yazılmış ilk turlar; bölüm dosyalarındakiler `TOURS` içinde arkasına eklenir. */
const CORE_TOURS: TourDef[] = [
  {
    key: 'kabuk',
    title: 'Panelde gezinme',
    path: '/panel',
    section: 'Başlangıç',
    summary: 'Menü, komut paleti, bildirimler ve yardım düğmesi.',
    steps: [
      { title: 'Hoş geldiniz', text: 'Bu kısa tur panelin nasıl kullanıldığını gösterir. İstediğiniz an kapatabilir, sonra Rehberler sayfasından yeniden başlatabilirsiniz.' },
      { target: MENU, title: 'Ana menü', text: 'Ekranlar iş alanına göre gruplanır. Yalnızca yetkiniz olan ekranları görürsünüz.' },
      { target: '[data-tour="search"]', title: 'Her şeyi arayın', text: 'Ctrl+K (Mac\'te Cmd+K) ile sayfa, ayar, kişi, fiş, fatura ya da ürün arayın; Enter ile açın.' },
      { target: '[data-tour="notifications"]', title: 'Bildirimler', text: 'Onay bekleyen işler ve hatırlatmalar burada toplanır.' },
      { target: '[data-tour="help"]', title: 'Yardım', text: 'Bu sayfanın turu, rehberler, yenilikler ve kısayollar bu düğmenin altındadır.' },
    ],
  },
  {
    key: 'genel-bakis',
    title: 'Genel bakış',
    path: '/panel',
    section: 'Anasayfa',
    summary: 'Dönem seçimi, kartlar ve dikkat listesi.',
    steps: [
      { target: TITLE, title: 'Genel bakış', text: 'Günün özeti ve dikkat isteyen işler burada. Kartlar yalnızca yetkinizin yettiği şubeleri sayar.' },
      { target: '[data-tour="pano-period"]', title: 'Dönem seçimi', text: 'Bugün, dün, bu hafta, geçen hafta, bu ay ya da özel bir aralık seçin. Bütün kartlar seçilen döneme ve bir önceki eş döneme göre hesaplanır.' },
      { target: '[data-tour="pano-trend"]', title: 'Haftalık eğilim', text: 'Son haftaların satışı ve tek cümlelik özet: bu hafta nasıl gidiyor, hangi şube ayrışıyor.' },
      { target: '[data-tour="pano-shortcuts"]', title: 'Kısayollar', text: 'Sık kullanılan ekranlar yetkinize göre burada listelenir.' },
    ],
  },
  {
    key: 'kisiler',
    title: 'Kişiler ve davet',
    path: '/panel/kisiler',
    section: 'Personel',
    summary: 'Ekibi davet etme, rol ve şube atama.',
    permission: 'MEMBER_VIEW',
    steps: [
      { target: TITLE, title: 'Kişiler', text: 'Hesaptaki herkes burada: rolü, şubesi ve davet durumu.' },
      { target: PRIMARY, title: 'Davet edin', text: 'Telefon ya da e-postayla bağlantı gönderin; kişi kendi telefonundan katılır.' },
      { target: TABLE, title: 'Liste', text: 'Bir satıra tıklayarak kişinin kartını açın: vardiyaları, izinleri, belgeleri ve ücret geçmişi orada.' },
    ],
  },
  {
    key: 'vardiya',
    title: 'Vardiya planı',
    path: '/panel/vardiya',
    section: 'Personel',
    summary: 'Haftalık plan, şablonlar ve yayınlama.',
    permission: 'SHIFT_MANAGE',
    steps: [
      { target: TITLE, title: 'Vardiya planı', text: 'Haftayı şube şube planlayın. Çakışmalar ve izinler hücrede uyarı olarak görünür.' },
      { target: 'main table', title: 'Hücreye tıklayın', text: 'Boş hücreye tıklayıp vardiya ekleyin; dolu hücreden düzenleyin ya da taşıyın.' },
      { title: 'Yayınlayın', text: 'Plan hazır olunca yayınlayın; ekip bildirim alır. Şablonlarla haftayı tek seferde doldurabilirsiniz.' },
    ],
  },
  {
    key: 'giris-cikis',
    title: 'Giriş-çıkış ve düzeltme',
    path: '/panel/giris-cikis',
    section: 'Personel',
    summary: 'Kim içeride, eksik çıkışlar ve düzeltmeler.',
    permission: 'ATTENDANCE_MANAGE',
    steps: [
      { target: TITLE, title: 'Giriş-çıkış', text: 'Günün kayıtları: geç kalan, çıkış yapmayan ve plan dışı gelen burada işaretlenir.' },
      { target: TABLE, title: 'Düzeltme', text: 'Yanlış saatli kaydı satırdan düzeltin; eski ve yeni saat geçmişte kalır.' },
    ],
  },
  {
    key: 'izinler',
    title: 'İzinler',
    path: '/panel/izinler',
    section: 'Personel',
    summary: 'İzin onayı, bakiye ve takvim.',
    permission: 'LEAVE_APPROVE',
    steps: [
      { target: TITLE, title: 'İzinler', text: 'Bekleyen talepleri onaylayın ya da gerekçe yazarak reddedin.' },
      { title: 'Bakiye', text: 'Yıllık izin bakiyesi onayla birlikte güncellenir; kişinin kartında geçmişi görünür.' },
    ],
  },
  {
    key: 'gorevler',
    title: 'Görevler',
    path: '/panel/gorevler',
    section: 'Personel',
    summary: 'Tekrarlı görevler, günün listesi ve değerlendirme.',
    permission: 'TASK_MANAGE',
    steps: [
      { target: TITLE, title: 'Görevler', text: 'Şubeye, role ya da kişiye görev verin; tekrarlı görevler her gün kendiliğinden oluşur.' },
      { target: PRIMARY, title: 'Yeni görev', text: 'Fotoğraf, not ya da onay isteyen görevler oluşturabilirsiniz.' },
    ],
  },
  {
    key: 'puantaj',
    title: 'Puantaj',
    path: '/panel/puantaj',
    section: 'Personel',
    summary: 'Ay sonu çalışma çizelgesi ve dışa aktarma.',
    permission: 'REPORT_VIEW',
    steps: [
      { target: TITLE, title: 'Puantaj', text: 'Kişi kişi, gün gün çalışma süresi, izin ve devamsızlık.' },
      { title: 'Dışa aktarın', text: 'Muhasebeye Excel olarak gönderin; hücredeki kısaltmaların anlamı sayfanın altında yazar.' },
    ],
  },
  {
    key: 'onaylar',
    title: 'Onay kutusu',
    path: '/panel/onaylar',
    section: 'Personel',
    summary: 'İzin, mesai, düzeltme ve vardiya taleplerini tek yerden onaylama.',
    anyOf: ['LEAVE_APPROVE', 'SHIFT_MANAGE', 'ATTENDANCE_MANAGE'],
    steps: [
      { target: TITLE, title: 'Onay kutusu', text: 'Onayınızı bekleyen her şey türüne göre sekmelerde toplanır.' },
      { target: 'main [role="tablist"]', title: 'Sekmeler', text: 'Sayılar menüdeki rozetle aynıdır; toplu onay destekleyen sekmelerde birden çok satırı seçebilirsiniz.' },
    ],
  },
  {
    key: 'satislar',
    title: 'Satışlar',
    path: '/panel/satislar',
    section: 'Raporlar',
    summary: 'Ciro, fiş sayısı, sepet ortalaması ve hedefler.',
    permission: 'SALES_VIEW',
    steps: [
      { target: TITLE, title: 'Satışlar', text: 'Kasadan gelen satışlar şube ve gün bazında. Önceki döneme göre fark her rakamın altında.' },
      { title: 'Veri tazeliği', text: 'Bir kasadan uzun süre veri gelmezse genel bakışta ve dikkat listesinde uyarı çıkar.' },
    ],
  },
  {
    key: 'fisler',
    title: 'Fişler',
    path: '/panel/fisler',
    section: 'Raporlar',
    summary: 'Fiş arama, iptal ve indirim incelemesi.',
    permission: 'SALES_VIEW',
    steps: [
      { target: TITLE, title: 'Fişler', text: 'Tarih, şube, tutar ya da fiş numarasıyla arayın; satıra tıklayınca fişin dökümü açılır.' },
      { title: 'Komut paletinden', text: 'Fiş numarasını Ctrl+K ile de arayabilirsiniz.' },
    ],
  },
  {
    key: 'faturalar',
    title: 'Faturalar',
    path: '/panel/finans/faturalar',
    section: 'Muhasebe',
    summary: 'Alış ve satış faturaları, vade ve ödeme.',
    anyOf: LEDGER_READERS,
    steps: [
      { target: TITLE, title: 'Faturalar', text: 'Vadesi geçen ve onay bekleyen faturalar üstte süzülebilir.' },
      { target: PRIMARY, title: 'Yeni fatura', text: 'Kalemleri girin; KDV ve toplam kendiliğinden hesaplanır.' },
    ],
  },
  {
    key: 'stok-durumu',
    title: 'Stok durumu',
    path: '/panel/stok/durum',
    section: 'Stok',
    summary: 'Depo depo miktar, kritik seviye ve hareketler.',
    permission: 'STOCK_VIEW',
    steps: [
      { target: TITLE, title: 'Stok durumu', text: 'Her ürünün depolardaki miktarı. Kritik seviyenin altına düşenler işaretlenir.' },
      { title: 'Genel bakışta', text: 'Kritik ürün sayısı genel bakıştaki stok kartında ve dikkat listesinde de görünür.' },
    ],
  },
  {
    key: 'denetimler',
    title: 'Operasyon denetimi',
    path: '/panel/denetimler',
    section: 'Yönetim',
    summary: 'Denetim formu, plan ve rapor.',
    anyOf: INSPECTION_ANY,
    steps: [
      { target: TITLE, title: 'Denetimler', text: 'Şube denetimlerini başlatın, puanları ve bulguları takip edin.' },
      { title: 'Plan ve form', text: 'Soru bankasından form oluşturun, denetim planıyla düzenli tekrarlayın.' },
    ],
  },
  {
    key: 'roller',
    title: 'Roller ve izinler',
    path: '/panel/roller',
    section: 'Yönetim',
    summary: 'Kim neyi görür, neyi değiştirir.',
    permission: 'ROLE_VIEW',
    steps: [
      { target: TITLE, title: 'Roller', text: 'Hazır roller çoğu işletmeye uyar. Bir rolü açıp izinleri ve kapsamı (hesap, işletme, şube, kendi) değiştirin.' },
      { title: 'Kapsam', text: 'Şube kapsamlı bir yönetici yalnız atandığı şubeleri görür; menü ve kartlar buna göre süzülür.' },
    ],
  },
  // POS-3 geriye dönük (D3-5): salon ve masalar için üç adımlık tur.
  {
    key: 'salon',
    title: 'Salon ve masalar',
    path: '/panel/satis-ekrani/salon',
    section: 'Salon',
    summary: 'Bölüm ekleyin, masaları yerleştirin, krokiyi kaydedin.',
    permission: 'POS_MANAGE',
    steps: [
      { target: '[data-tour="salon-add-area"]', title: '1. Bölüm ekleyin', text: 'Salon, Bahçe, Teras gibi bölümler satış ekranında sekme olur. Izgara boyutunu sonradan da değiştirebilirsiniz.' },
      { target: '[data-tour="salon-add-table"]', title: '2. Masa ekleyin', text: 'Masa ilk boş hücreye düşer; sürükleyerek ya da oklarla yerleştirin. Çok masa için "Toplu masa ekle".' },
      { target: '[data-tour="salon-save"]', title: '3. Krokiyi kaydedin', text: 'Kaydedince masalar bütün terminallerde hemen görünür. Masa sırasını üstteki listeden değiştirebilirsiniz.' },
    ],
  },
  {
    key: 'fiyat-degisiklikleri', path: '/panel/satis-raporlari/price-changes', title: 'Fiyat değişiklikleri',
    section: 'Raporlar', permission: 'SALES_VIEW', summary: 'Bir dakikada fiyat farkını ve satış adedini inceleyin.',
    steps: [
      { target: '[data-tour="rapor-donem"]', title: 'Dönemi seçin', text: 'Bu ayın değişiklikleriyle başlarsınız. İki tarih seçip Tarihi uygula düğmesine basın.' },
      { target: '[data-tour="rapor-ara"]', title: 'Değişikliği bulun', text: 'Ürün adı, kodu veya fiyatı değiştiren kişiyle arayın.' },
      { target: '[data-tour="rapor-sonuc"]', title: 'Etkisini inceleyin', text: 'Eski ve yeni fiyatı, farkı ve değişiklikten önceki ve sonraki yedi günde satılan adetleri karşılaştırın.' },
    ],
  },
  {
    key: 'kalem-dokumu', path: '/panel/satis-raporlari/items', title: 'Kalem dökümü',
    section: 'Raporlar', permission: 'SALES_VIEW', summary: 'Silinen kalemi bulun ve fişine gidin.',
    steps: [
      { target: '[data-tour="rapor-donem"]', title: 'Kalemleri daraltın', text: 'Şubeyi ve tarih aralığını seçin. İkram, indirim ve atık süzgeçlerini birlikte kullanabilirsiniz.' },
      { target: '[data-tour="kalem-mutfak"]', title: 'Gönderimi kontrol edin', text: 'Masaya eklenmedi ile gönderilmeden silinenleri bulun. Gönderim bilgisi eksik olanları ayrıca süzebilirsiniz.' },
      { target: '[data-tour="rapor-sonuc"]', title: 'Adisyonu açın', text: 'Fiş numarasının yanındaki gözle ayrıntıyı açın. Fişsiz taslakların satış tutarı sıfırdır.' },
    ],
  },
  {
    key: 'salon-bolum', path: '/panel/satis-ekrani/salon', title: 'Bölümün yerleşimi',
    section: 'Salon', permission: 'POS_MANAGE', summary: 'Seçili bölümde masa ve aksesuarları yerleştirin.',
    steps: [
      { target: '[data-tour="bolum-masalar"]', title: 'Bölümün masaları', text: 'Masa sırasını ve doluluğu kontrol edin. Liste sırası satış ekranındaki düz görünümü belirler.' },
      { target: '[data-tour="bolum-havuz"]', title: 'Masayı konumlandırın', text: 'Krokide bir masa seçip beklemeye alın. Masa çipini ve ardından boş bir hücreyi seçerek taşıyın.' },
      { target: '[data-tour="bolum-palet"]', title: 'Aksesuar yerleştirin', text: 'Hücre seçerek yerleştirmeyi açın. Bir aksesuar ve boş bir hücre seçin. Esc ile vazgeçebilirsiniz.' },
      { target: '[data-tour="salon-save"]', title: 'Krokiyi yayınlayın', text: 'Bekleyen masaları yerleştirin ve kaydedin. POS’ta tasarım modunu açınca bölüm krokisi satış ekranında görünür.' },
    ],
  },
];

/** Bütün turlar: bölüm sırasına göre dizilir, aynı bölümde yazıldıkları sırada kalır. */
export const TOURS: TourDef[] = [...CORE_TOURS, ...PART_A_TOURS, ...PART_B_TOURS, ...PART_C_TOURS, ...PART_D_TOURS, ...PART_E_TOURS, ...PART_F_TOURS, ...PART_G_TOURS, ...PART_H_TOURS, ...PART_I_TOURS, ...PART_K_TOURS, ...PART_AG_TOURS, ...PART_K_EGITIM_TOURS, ...PART_MERKEZ_TOURS]
  .map((t, i) => ({ t, i }))
  .sort((a, b) => TOUR_SECTIONS.indexOf(a.t.section) - TOUR_SECTIONS.indexOf(b.t.section) || a.i - b.i)
  .map(({ t }) => t);

export function canSeeTour(access: MyAccess | undefined | null, t: TourDef): boolean {
  if (!access) return false;
  if (!modelAllows(access, t.models) || (t.needsModule && !moduleOn(access, t.needsModule))) return false;
  if (t.ownerOnly) return isOwner(access);
  if (t.anyOf) return canAny(access, t.anyOf);
  return !t.permission || can(access, t.permission);
}

export const toursFor = (access: MyAccess | undefined | null) => TOURS.filter((t) => canSeeTour(access, t));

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
    visible.find((t) => t.path === clean && t.key !== 'kabuk') ??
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
    section: 'Başlangıç',
    summary: `${item.label} sayfasının kısa tanıtımı: başlık, ana işlem, sekmeler ve liste.`,
    intro: true,
    steps: [
      { target: TITLE, title: item.label, text: `Bu sayfa menüde ${where} altında. Başlığın altındaki açıklama sayfanın ne işe yaradığını özetler.` },
      { target: PRIMARY, optional: true, title: 'Ana işlem', text: 'Yeni kayıt ya da sayfanın ana işlemi bu düğmeyle başlar. Yetkiniz yoksa düğme görünmez.' },
      { target: TABS, optional: true, title: 'Sekmeler', text: 'Sayfa bölümlere ayrılmıştır; sekmeler arasında geçerek ilgili bölümü açın.' },
      { target: TABLE, optional: true, title: 'Liste', text: 'Kayıtlar burada listelenir. Yalnızca yetkinizin yettiği şubelerin kayıtları gelir.' },
      { target: '[data-tour="help"]', title: 'Takılırsanız', text: 'Yardım menüsünden rehberlere, sık sorulanlara ve destek talebine ulaşırsınız. Destek talebine bu sayfa kendiliğinden eklenir.' },
    ],
  };
}

/** Sayfanın turu: elle yazılmış tur varsa o, yoksa menüden türeyen tanıtım. */
export function pageTourFor(access: MyAccess | undefined | null, pathname: string, groups?: readonly MenuGroupLike[]): TourDef | undefined {
  return tourForPath(access, pathname) ?? (access ? introTourFor(groups, pathname) : undefined);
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
  return [...here.filter((t) => t.path.includes('?')), ...here.filter((t) => !t.path.includes('?'))].find((t) => {
    const row = progress.items.find((i) => i.guideKey === t.key);
    return !row || row.suggest;
  });
}

export const GUIDE_STATUS_TEXT: Record<GuideStatus, string> = {
  STARTED: 'Yarıda kaldı',
  DONE: 'Tamamlandı',
  SKIPPED: 'Atlandı',
  SNOOZED: 'Ertelendi',
  DISMISSED: 'Gösterilmiyor',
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
