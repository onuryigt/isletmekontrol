/** İşletme türüne göre başlangıç önerisi ve adım yardımı (saf). Hiçbiri kendiliğinden kaydedilmez. */
import { type Lang, t } from '../../i18n/dictionary';
import type { SampleSector } from '../menu-samples';
import type { SetupStep } from './steps';

/** Bölüm adları kasada görünür; kişinin dilinde önerilir. */
const AREA_NAMES = {
  HALL: { tr: 'Salon', en: 'Dining room', de: 'Gastraum', es: 'Salón', fr: 'Salle', ru: 'Зал', ar: 'الصالة', nl: 'Zaal', uz: 'Zal', pl: 'Sala', ro: 'Sală', sr: 'Sala' },
  GARDEN: { tr: 'Bahçe', en: 'Garden', de: 'Garten', es: 'Jardín', fr: 'Jardin', ru: 'Сад', ar: 'الحديقة', nl: 'Tuin', uz: 'Bog‘', pl: 'Ogród', ro: 'Grădină', sr: 'Bašta' },
  TERRACE: { tr: 'Teras', en: 'Terrace', de: 'Terrasse', es: 'Terraza', fr: 'Terrasse', ru: 'Терраса', ar: 'الشرفة', nl: 'Terras', uz: 'Terrasa', pl: 'Taras', ro: 'Terasă', sr: 'Terasa' },
} satisfies Record<string, Record<Lang, string>>;

type Area = [kind: keyof typeof AREA_NAMES, count: number, seats: number];
interface Preset { openHour: number; closeHour: number; areas: Area[] }

const PRESETS: Record<SampleSector, Preset> = {
  CAFE: { openHour: 8, closeHour: 23, areas: [['HALL', 10, 2], ['GARDEN', 6, 4]] },
  RESTAURANT: { openHour: 11, closeHour: 23, areas: [['HALL', 15, 4], ['TERRACE', 6, 4]] },
  KEBAB: { openHour: 11, closeHour: 23, areas: [['HALL', 15, 4]] },
  PIZZERIA: { openHour: 11, closeHour: 23, areas: [['HALL', 10, 4]] },
  BURGER: { openHour: 11, closeHour: 23, areas: [['HALL', 8, 4]] },
  SEAFOOD: { openHour: 12, closeHour: 23, areas: [['HALL', 12, 4], ['TERRACE', 8, 4]] },
  BREAKFAST: { openHour: 8, closeHour: 17, areas: [['HALL', 10, 4], ['GARDEN', 8, 4]] },
  BAKERY: { openHour: 7, closeHour: 21, areas: [['HALL', 6, 2]] },
};

export const suggestedHours = (sample: SampleSector | null) =>
  sample && { openHour: PRESETS[sample].openHour, closeHour: PRESETS[sample].closeHour };

export const suggestedAreas = (sample: SampleSector | null, lang: Lang) =>
  sample && PRESETS[sample].areas.map(([kind, count, seats]) => ({ name: AREA_NAMES[kind][lang], count, seats }));

/** [yapılmamışken, tamamken]: kişi takılınca o adımda ne yapacağı. Yapay zekâ kapalıyken de görünür. */
export const STEP_HELP: Record<SetupStep, [open: string, ready: string]> = {
  BUSINESS: ['Verdiğiniz hizmetleri seçin: masa servisi, hızlı satış, paket ya da QR menü. Sonradan değiştirebilirsiniz.', 'Hizmetler seçildi. Değişirse bu adıma dönüp düzeltin.'],
  HOURS: ['Açılış ve kapanış saatini yazın. Gece yarısından sonra kapanıyorsanız iş günü kesim saatini kapanıştan sonraya alın.', 'Saatler kayıtlı. Gece yarısından sonra satış yapıyorsanız iş günü kesim saatinin kapanıştan sonra olduğunu kontrol edin.'],
  MENU: ['Menü fotoğrafı, Excel ya da hazır örnek menüyle başlayın. En az bir ürün satışa açık ve fiyatı yazılı olmalı.', 'Satışa açık ürün var. Fiyatları ve KDV oranlarını kendi menünüzle karşılaştırın.'],
  TABLES: ['Bölümün adını ve orada toplam kaç masa olduğunu yazın. Yanlış olursa geri alabilirsiniz.', 'Masalar hazır. Eksik varsa bölümün yeni toplamını yazın; yalnız eksik kadarı eklenir.'],
  PAYMENT: ['Kasada aldığınız ödeme yöntemlerini açın. Deneme satışı için nakit açık olmalı.', 'Nakit açık. Kart ya da yemek kartı alıyorsanız onları da açın.'],
  TEAM: ['Kasayı kullanacak kişiye satış yetkisi ve kendi PIN’ini verin. PIN başkasıyla paylaşılmaz.', 'En az bir kişinin PIN’i var. Herkesin kendi PIN’iyle girdiğini kontrol edin.'],
  DEVICES: ['Kasayı eşleme koduyla bağlayın. Yazıcıyı sonra da ekleyebilirsiniz.', 'Kasa bağlı. Yazıcınız varsa deneme fişi basıp doğru yazıcıdan çıktığını görün.'],
  TRIAL: ['Kasada bir ürün satıp nakit ödeme alın. Fişteki tutarı ve KDV’yi kontrol edin.', 'Tamamlanmış satış var. Tutarını raporda kontrol edin. Denemeyse ciroya girmemesi için gün sonundan önce iade edin, sonra kurulumu bitirin.'],
};
export const stepHelp = (step: SetupStep, ready: boolean, lang: Lang) => t(lang, STEP_HELP[step][ready ? 1 : 0]);
