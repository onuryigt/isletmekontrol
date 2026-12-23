/**
 * Tanıtım sitesinin metinleri. Yalnızca ürünün bugün yaptıklarını anlatır;
 * müşteri logosu, kullanıcı yorumu ya da doğru olmayan sayı yoktur.
 * Ürün adı `config.ts` içindeki BRAND'den gelir. Fiyat, deneme süresi ve
 * şube sınırı gibi sayılar API'den okunur, burada yazılmaz.
 */

import { CONTACT_EMAIL, publicSite } from '../../config';

export type FeatureIcon = 'branches' | 'staff' | 'sales' | 'cost' | 'target' | 'mobile' | 'roles' | 'privacy';

export interface Feature {
  icon: FeatureIcon;
  title: string;
  text: string;
}

export const FEATURES: Feature[] = [
  {
    icon: 'branches',
    title: 'Birden çok işletme ve şube',
    text: 'Tek hesapta istediğiniz kadar işletme ve şube açın. Her şubeyi ayrı görün ya da hepsini bir arada karşılaştırın.',
  },
  {
    icon: 'staff',
    title: 'Vardiya, giriş-çıkış, görev ve izin',
    text: 'Vardiya planını hazırlayın, personel telefonundan konumla giriş-çıkış yapsın. Görev verin, izin taleplerini tek ekrandan onaylayın.',
  },
  {
    icon: 'sales',
    title: 'Her kasadan satış',
    text: 'Kasa markasına bağlı değil: satışları CSV ya da Excel ile yükleyin veya şubeye özel anahtarla otomatik gönderin. Aynı fiş iki kez sayılmaz.',
  },
  {
    icon: 'cost',
    title: 'Günlük ciro ve personel maliyeti',
    text: 'Bugünü dünle ve geçen haftanın aynı günüyle karşılaştırın. Personel maliyetinin ciroya oranını şube şube izleyin.',
  },
  {
    icon: 'target',
    title: 'Hedefler ve uyarılar',
    text: 'Şubelere ciro hedefi koyun. Gün içinde hedefin gerisinde kalınca bildirim alın; sessiz saatlerde rahatsız edilmeyin.',
  },
  {
    icon: 'mobile',
    title: 'Personel için telefon',
    text: 'Personel kendi vardiyasını, görevlerini ve izinlerini telefonundan görür. Uygulama indiremeyen için ana ekrana eklenen mobil web sürümü var.',
  },
  {
    icon: 'roles',
    title: 'Rol ve yetki',
    text: 'Hazır roller ya da kendi rolleriniz. Kim hangi işletmeyi, şubeyi ve raporu görecek, siz belirlersiniz. Ücret bilgisini yalnızca yetkili görür.',
  },
  {
    icon: 'privacy',
    title: 'Verileriniz sizin',
    text: 'Her hesabın verisi veritabanı düzeyinde ayrı tutulur. Kişisel veri dökümü, hesap silme ve işlem kaydı ürünün içinde.',
  },
];

export const AUDIENCES: { title: string; text: string }[] = [
  { title: 'Kafe ve restoranlar', text: 'Masadan sipariş alın, adisyonu kişi sayısına göre bölün. Servis bittiğinde günlük cironuzu kontrol edin.' },
  { title: 'Pastane, fırın ve market', text: 'Açılış vardiyasını planlayın, hazırlık görevlerini ekibe dağıtın. Gün içinde her şubenin satışını ayrı izleyin.' },
  { title: 'Mağaza zincirleri', text: 'Mağazalarınızın satışlarını karşılaştırın. Hedefin gerisinde kalan şubeler için bildirim alın.' },
  { title: 'Hizmet işletmeleri', text: 'Ekibiniz telefondan vardiyasını görsün ve izin talebini iletsin. Personel maliyetini günlük cironuzla karşılaştırın.' },
];

export const STEPS: { title: string; text: string }[] = [
  { title: 'Hesabınızı açın', text: 'Birkaç dakikada kayıt olun. Kart bilgisi istemiyoruz.' },
  { title: 'Şubelerinizi ve ekibinizi ekleyin', text: 'Tek şubeyle hemen başlarsınız; kurulum sihirbazı işletme bilgileri ve ilk personel davetinde size eşlik eder.' },
  { title: 'Satışlarınızı bağlayın', text: 'Kasanızdan aldığınız dosyayı yükleyin ya da otomatik gönderimi açın. Raporlar hemen dolmaya başlar.' },
];

export const DEMO_STEPS = [
  { title: 'Örnek hesaba girin', text: 'Size verilen giriş bilgilerini kullanın. Bu ortamda yeni hesap açılmaz.' },
  { title: 'Bir şube seçin', text: 'Açık masaları ve mutfakta bekleyen siparişleri inceleyin.' },
  { title: 'Satışları karşılaştırın', text: 'Raporlarda tarih aralığını değiştirip üç şubenin satışlarına bakın.' },
];

export interface FaqItem {
  q: string;
  a: string;
}

/** Sıkça sorulanlar. Sayılar fiyat ayarından gelir; `prices` kapalıyken fiyat kuralı da anlatılmaz. */
export function faq(p: { trialDays: number; trialBranchLimit: number; vatPercent: number; yearlyFreeMonths: number } | undefined, demo = false, prices = publicSite.showPrices): FaqItem[] {
  const trial = p ? `${p.trialDays} gün` : 'deneme süresi boyunca';
  return [
    ...(demo ? [] : [{
      q: 'Ücretsiz deneme nasıl işliyor?',
      a: p
        ? `Kayıt olduğunuzda ${p.trialDays} günlük deneme başlar ve bütün özellikler açıktır. Kart bilgisi istenmez. Denemede en fazla ${p.trialBranchLimit} şube açabilirsiniz.`
        : 'Kayıt olduğunuzda ücretsiz deneme başlar ve bütün özellikler açıktır. Kart bilgisi istenmez.',
    },
    {
      q: 'Deneme bitince ne olur?',
      a: `Abone olmazsanız hesabınız salt okunur olur: verilerinizi görmeye devam edersiniz ama yeni kayıt giremezsiniz. Hiçbir veri silinmez; abone olunca kaldığınız yerden devam edersiniz. (${trial})`,
    }]),
    {
      q: 'Hangi kasa sistemleriyle çalışıyor?',
      a: 'Belirli bir markaya bağlı değil. Kasanızın verebildiği CSV ya da Excel dosyasını yüklersiniz; sütunları bir kez eşlersiniz. Kasanız ya da yazılımcınız isterse şubeye özel anahtarla satışları otomatik de gönderebilir.',
    },
    {
      q: 'Personelim uygulama indirmek zorunda mı?',
      a: 'Hayır. Personel telefon uygulamasını da kullanabilir, tarayıcıdan açıp ana ekrana eklenen mobil web sürümünü de. İkisinde de vardiya, giriş-çıkış, görev ve izin var.',
    },
    prices ? {
      q: 'Fiyat nasıl hesaplanıyor?',
      a: p
        ? `Temel paket etkin şube sayısına göre aylık hesaplanır; şube sayısı arttıkça şube başı ücret düşer. Satış, prim ve kasa bağlantısı gibi modülleri seçerseniz şube başına ayrıca eklenir. Fiyatlara KDV (%${p.vatPercent}) dahil değildir.${p.yearlyFreeMonths > 0 ? ` Yıllık ödemede ${p.yearlyFreeMonths} ay bedava.` : ''}`
        : 'Temel paket etkin şube sayısına göre aylık hesaplanır; seçtiğiniz modüller şube başına ayrıca eklenir.',
    } : {
      q: 'Fiyatı nasıl öğrenirim?',
      a: `Fiyatları henüz yayımlamadık. Şube sayınızı ve istediğiniz modülleri ${CONTACT_EMAIL} adresine yazın, yanıtlayalım.`,
    },
    {
      q: 'Şube ekleyip çıkarabilir miyim? İptal edebilir miyim?',
      a: 'Şube sayısını artırdığınızda yeni şube hemen açılır ve dönemin kalan günleri için fark alınır. Azaltma ve iptal dönem sonunda geçerli olur; dönem sonuna kadar kullanmaya devam edersiniz.',
    },
    {
      q: 'Modülleri sonradan ekleyip çıkarabilir miyim?',
      a: 'Evet. Eklediğiniz modül hemen açılır ve dönemin kalan günleri için fark alınır. Çıkardığınız modül dönem sonuna kadar çalışır; ayarları ve verileri silinmez, yeniden eklediğinizde kaldığı yerden açılır.',
    },
  ];
}
