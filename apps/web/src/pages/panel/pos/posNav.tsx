/**
 * Satış ekranı (POS-1) menü grubu: PanelLayout'taki NAV_GROUPS'a tek satırla
 * eklenir. POS modülü kapalıyken izinler gelmediği için grup görünmez.
 */
import EventSeatIcon from '@mui/icons-material/EventSeat';
import LightbulbOutlinedIcon from '@mui/icons-material/LightbulbOutlined';
import CreditCardIcon from '@mui/icons-material/CreditCard';
import FactCheckIcon from '@mui/icons-material/FactCheck';
import AssessmentIcon from '@mui/icons-material/Assessment';
import CardGiftcardIcon from '@mui/icons-material/CardGiftcard';
import SavingsOutlinedIcon from '@mui/icons-material/SavingsOutlined';
import StorefrontIcon from '@mui/icons-material/StorefrontOutlined';
import StarsIcon from '@mui/icons-material/Stars';
import RateReviewIcon from '@mui/icons-material/RateReview';
import GavelIcon from '@mui/icons-material/Gavel';
import LocalOfferIcon from '@mui/icons-material/LocalOffer';
import LocalShippingIcon from '@mui/icons-material/LocalShipping';
import PriceChangeIcon from '@mui/icons-material/PriceChange';
import OpenInNewIcon from '@mui/icons-material/OpenInNew';
import PasswordIcon from '@mui/icons-material/Password';
import RestaurantMenuIcon from '@mui/icons-material/RestaurantMenu';
import SettingsSuggestIcon from '@mui/icons-material/SettingsSuggest';
import TableRestaurantIcon from '@mui/icons-material/TableRestaurant';
import TabletMacIcon from '@mui/icons-material/TabletMac';
import TuneIcon from '@mui/icons-material/Tune';
import DeliveryDiningIcon from '@mui/icons-material/DeliveryDining';
import RemoveShoppingCartOutlinedIcon from '@mui/icons-material/RemoveShoppingCartOutlined';
import VerifiedUserIcon from '@mui/icons-material/VerifiedUser';

import { POS_ANY, POS_PATHS } from '../../../lib/posPanel';
import { POS6_NAV_ITEMS } from './pos6Nav';

export const POS_NAV_GROUP = {
  label: 'Satış ekranı',
  items: [
    { to: POS_PATHS.screen, label: 'Satış ekranını aç', icon: <OpenInNewIcon />, anyOf: POS_ANY, keywords: 'pos adisyon kasa satış yap terminal' },
    { to: POS_PATHS.setup, label: 'Kurulum ve test', icon: <FactCheckIcon />, permission: 'POS_MANAGE' as const, keywords: 'kurulum sihirbazı cihaz bağlantı kontrol GoPOS geçmiş aktarım yardım' },
    { to: POS_PATHS.catalog, label: 'Satış kataloğu', icon: <RestaurantMenuIcon />, permission: 'POS_MANAGE' as const, keywords: 'menü ürün fiyat kategori barkod kdv' },
    { to: POS_PATHS.itemProposals, label: 'Ürün önerileri', icon: <LightbulbOutlinedIcon />, permission: 'POS_MANAGE' as const, keywords: 'şube öneri yeni ürün merkez onay ret talep' },
    { to: POS_PATHS.options, label: 'Seçenekler', icon: <TuneIcon />, permission: 'POS_MANAGE' as const, keywords: 'seçim grubu opsiyon porsiyon boy ekstra set menü bölüm hazır not' },
    { to: POS_PATHS.paymentMethods, label: 'Ödeme yöntemleri', icon: <CreditCardIcon />, permission: 'POS_MANAGE' as const, wide: true, keywords: 'nakit kart yemek kartı multinet sodexo klavye kısayol ödeme tuşu hızlı ödeme F1 F2 F3 F4 F5 F6 F7 F8 F9 F10 F11 F12' },
    { to: POS_PATHS.floor, label: 'Salon ve masalar', icon: <TableRestaurantIcon />, permission: 'POS_MANAGE' as const, keywords: 'masa bölüm kroki salon bahçe teras yerleşim plan' },
    { to: POS_PATHS.reservations, label: 'Rezervasyonlar', icon: <EventSeatIcon />, permission: 'POS_RESERVATION' as const, keywords: 'rezervasyon bekleme listesi masa ayırtma misafir telefon gelmedi engellenmiş müşteri' },
    { to: POS_PATHS.revenueCenters, label: 'Gelir merkezleri', icon: <StorefrontIcon />, permission: 'POS_MANAGE' as const, keywords: 'bar bahçe teras vitrin ciro ayrı bölüm cihaz gelir yeri' },
    { to: POS_PATHS.stockOuts, label: 'Tükenen ürünler', icon: <RemoveShoppingCartOutlinedIcon />, permission: 'POS_MANAGE' as const, keywords: 'tükendi stok bitti satış durumu kalan adet satışa aç' },
    { to: '/panel/satis-ekrani/fiyat-listeleri', label: 'Fiyat listeleri', icon: <PriceChangeIcon />, permission: 'POS_MANAGE' as const, keywords: 'bölüm fiyatı bahçe teras şube fiyatı ayrı fiyat liste tarife' },
    { to: '/panel/satis-ekrani/fiyat-versiyonlari', label: 'Fiyat versiyonları', icon: <PriceChangeIcon />, permission: 'POS_MANAGE' as const, wide: true, keywords: 'fiyat taslak yayın zamanla zam etki analizi toplu fiyat versiyon' },
    { to: POS_PATHS.settings, label: 'Ayarlar ve profiller', icon: <SettingsSuggestIcon />, permission: 'POS_MANAGE' as const, wide: true, keywords: 'terminal profili rol garson el terminali mutfak ekranı kilit renk zamanlayıcı klavye ekran klavyesi dokunmatik ekran yazılım klavyesi GoPOS müşteri aktarımı içe aktar adres' },
    { to: POS_PATHS.promotions, label: 'Promosyonlar', icon: <LocalOfferIcon />, permission: 'POS_MANAGE' as const, wide: true, keywords: 'kampanya happy hour indirim x al y öde 3 al 2 öde süreli indirim birincil ürün' },
    { to: POS_PATHS.itemPackages, label: 'Ürün paketleri', icon: <LocalOfferIcon />, permission: 'POS_MANAGE' as const, wide: true, keywords: 'ön ödemeli paket 10 kahve hak abonelik kalan kullanım' },
    { to: POS_PATHS.opsRules, label: 'İşlem kuralları', icon: <GavelIcon />, permission: 'POS_MANAGE' as const, wide: true, keywords: 'ikram iptal zayi indirim servis ücreti sebep onay eşik rol limiti yönetici pin' },
    { to: '/panel/satis-ekrani/onaylar', end: true, label: 'Onay talepleri', icon: <GavelIcon />, permission: 'POS_APPROVE' as const, keywords: 'uzaktan onay ret süre SMS bildirim' },
    { to: '/panel/satis-ekrani/kasa', label: 'Kasa ve gün sonu', icon: <AssessmentIcon />, permission: 'POS_REPORTS_VIEW' as const, keywords: 'vardiya banka gider kör sayım hareketler X Z' },
    { to: POS_PATHS.cashLimits, label: 'Nakit sınırı', icon: <SavingsOutlinedIcon />, anyOf: ['POS_MANAGE', 'POS_REPORTS_VIEW'] as const, keywords: 'nakit limit yasal sınır 7000 kasada biriken para bankaya gönder uyar engelle' },
    { to: POS_PATHS.opsLog, label: 'İşlem günlüğü', icon: <FactCheckIcon />, permission: 'POS_MANAGE' as const, wide: true, keywords: 'şüpheli işlem ikram iptal zayi indirim fiyat değişikliği onay kayıt denetim' },
    { to: POS_PATHS.approvals, label: 'Onay geçmişi', icon: <VerifiedUserIcon />, permission: 'POS_MANAGE' as const, wide: true, keywords: 'onaylar yönetici onayı pin karar süresi hatalı pin onaylayan isteyen' },
    { to: '/panel/satis-ekrani/paket/siparisler', label: 'Paket siparişler', icon: <FactCheckIcon />, permission: 'POS_MANAGE' as const, keywords: 'gel al sipariş listesi paket servis teslimat' },
    { to: '/panel/satis-ekrani/paket/mutabakat', label: 'Sipariş karşılaştırma', icon: <FactCheckIcon />, permission: 'POS_MANAGE' as const, needsModule: 'CHANNELS' as const, keywords: 'mutabakat eksik sipariş iptal iade yemek platformu tutar' },
    { to: POS_PATHS.deliveryPlatforms, label: 'Yemek platformları', icon: <DeliveryDiningIcon />, permission: 'POS_MANAGE' as const, needsModule: 'CHANNELS' as const, keywords: 'getir yemeksepeti trendyol migros fuudy toplu aç kapat hazırlama süresi sipariş gelmedi istek kaydı merkez' },
    { to: '/panel/satis-ekrani/paket/ayarlar', label: 'Teslimat ayarları', icon: <LocalShippingIcon />, permission: 'POS_MANAGE' as const, keywords: 'platform bağlantı kurye teslimat sağlayıcı entegrasyon paket' },
    { to: '/panel/satis-ekrani/paket/bolgeler', label: 'Teslimat bölgeleri', icon: <LocalShippingIcon />, permission: 'POS_MANAGE' as const, keywords: 'mahalle teslimat ücreti paket ücreti en az sepet minimum tutar bölge dışı' },
    { to: '/panel/satis-ekrani/paket/kuryeler', label: 'Kurye raporu', icon: <AssessmentIcon />, permission: 'POS_MANAGE' as const, keywords: 'kurye teslimat raporu nakit kart süre paket sayısı' },
    { to: '/panel/satis-ekrani/paket/fiyatlar', label: 'Kanal fiyatları', icon: <PriceChangeIcon />, permission: 'POS_MANAGE' as const, keywords: 'teslimat platform ürün fiyatı gel al paket fiyat' },
    { to: '/panel/satis-ekrani/paket/menu', label: 'QR ve mobil menü', icon: <RestaurantMenuIcon />, permission: 'POS_MANAGE' as const, needsModule: 'QR' as const, keywords: 'masa kodları qr raporları garson çağırma' },
    { to: '/panel/satis-ekrani/sikayetler', label: 'Şikâyetler', icon: <RateReviewIcon />, permission: 'POS_MANAGE' as const, keywords: 'müşteri şikayet geri bildirim qr görüş memnuniyet google yorum kvkk' },
    { to: POS_PATHS.paymentReports, label: 'Ödeme raporları', icon: <AssessmentIcon />, permission: 'SALES_VIEW' as const, needsModule: 'POS' as const, keywords: 'ödemeler bahşiş iade ödenmez bekleyen kart puan ile satış personel tüketimi loyalty sadakat ürünleri cari bakiye veresiye' },
    { to: '/panel/sadakat/kasa', label: 'Kasada sadakat', icon: <CardGiftcardIcon />, permission: 'LOYALTY_MANAGE' as const, needsModule: 'POS' as const, keywords: 'ödül ürün üyelik kart cüzdan puan' },
    { to: POS_PATHS.staffPoints, label: 'Personel ürün puanları', icon: <StarsIcon />, permission: 'POS_MANAGE' as const, wide: true, keywords: 'personel puanı ürün puanla ücretsiz kategoriye uygula' },
    { to: POS_PATHS.staffWallets, label: 'Personel indirimleri', icon: <CardGiftcardIcon />, permission: 'POS_MANAGE' as const, wide: true, keywords: 'personel puan cüzdan günlük puan yükleme kalan puan' },
    { to: POS_PATHS.terminals, label: "Terminaller ve PIN'ler", icon: <TabletMacIcon />, permission: 'POS_MANAGE' as const, keywords: 'tablet cihaz eşleme kasiyer pin' },
    { to: POS_PATHS.myPin, label: "PIN'im", icon: <PasswordIcon />, permission: 'POS_SELL' as const, keywords: 'şifre satış ekranı giriş' },
    { to: '/panel/satis-ekrani/mali', label: 'ÖKC ve satış belgeleri', icon: <CreditCardIcon />, permission: 'POS_MANAGE' as const, keywords: 'TSM KDV e-Arşiv e-Fatura e-Adisyon mali fiş muhasebe' },
    // POS-6: mutfak, yazıcı, fiş, numaratör, müşteri ekranı.
    ...POS6_NAV_ITEMS,
  ],
};
