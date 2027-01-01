/** POS-6 menü öğeleri (`posNav.tsx` tek satırla ekler). */
import CountertopsIcon from '@mui/icons-material/Countertops';
import LabelIcon from '@mui/icons-material/Label';
import NotificationsActiveIcon from '@mui/icons-material/NotificationsActive';
import PointOfSaleIcon from '@mui/icons-material/PointOfSale';
import PrintIcon from '@mui/icons-material/Print';
import QueueIcon from '@mui/icons-material/Queue';
import ReceiptLongIcon from '@mui/icons-material/ReceiptLong';
import SettingsApplicationsIcon from '@mui/icons-material/SettingsApplications';
import TimerIcon from '@mui/icons-material/Timer';
import TvIcon from '@mui/icons-material/Tv';
import WifiIcon from '@mui/icons-material/Wifi';
import ConnectedTvIcon from '@mui/icons-material/ConnectedTv';

import { POS6_PATHS } from '../../pos/pos6Routes';
import { tx } from '../../../i18n';

const M = 'POS_MANAGE' as const;

export const POS6_NAV_ITEMS = [
  { to: POS6_PATHS.printers, label: tx('Yazıcılar ve mutfak ekranları'), icon: <PrintIcon />, permission: M, keywords: 'yazıcı kds mutfak ekranı termal etiket ağ usb köprü yedek yazıcı arşiv' },
  { to: POS6_PATHS.stations, label: tx('Mutfak istasyonları'), icon: <CountertopsIcon />, permission: M, wide: true, keywords: 'istasyon mutfak bar sıcak soğuk tatlı yönlendirme ürün kategori marş' },
  { to: POS6_PATHS.printSettings, label: tx('Yazdırma ayarları'), icon: <SettingsApplicationsIcon />, permission: M, wide: true, keywords: 'yazdırma kural sipariş girilince yazdır iptal fişi taşıma marş kurs zil numarası' },
  { to: POS6_PATHS.templates, label: tx('Fiş şablonları'), icon: <ReceiptLongIcon />, permission: M, wide: true, keywords: 'adisyon fişi mutfak fişi rapor fişi şablon tasarım logo qr' },
  { to: POS6_PATHS.printQueue, label: tx('Yazdırma kuyruğu'), icon: <QueueIcon />, permission: M, keywords: 'yazdırma işi hata yeniden dene kağıt bitti köprü kasa ajanı' },
  { to: POS6_PATHS.boards, label: tx('Numaratör ekranları'), icon: <TvIcon />, permission: M, keywords: 'numaratör sipariş durum tv hazır sırada zil numarası' },
  { to: POS6_PATHS.displays, label: tx('Müşteri ekranı ve slaytlar'), icon: <ConnectedTvIcon />, permission: M, wide: true, keywords: 'müşteri ekranı arka ekran slayt slider görsel video' },
  { to: POS6_PATHS.labels, label: tx('Barkod etiketleri'), icon: <LabelIcon />, permission: M, wide: true, keywords: 'etiket barkod fiyat etiketi a4 60x40 tartı' },
  { to: POS6_PATHS.wifi, label: tx('Wi-Fi bilgileri'), icon: <WifiIcon />, permission: 'POS_WIFI' as const, keywords: 'wifi kablosuz internet ağ şifre parola misafir' },
  { to: POS6_PATHS.callButtons, label: tx('Garson zilleri'), icon: <NotificationsActiveIcon />, permission: M, keywords: 'garson çağırma zil wifi düğme masa' },
  { to: POS6_PATHS.kitchenReport, label: tx('Mutfak raporu'), icon: <TimerIcon />, permission: M, keywords: 'hazırlama süresi ortalama gecikme istasyon' },
  { to: POS6_PATHS.drawerLog, label: tx('Çekmece kaydı'), icon: <PointOfSaleIcon />, permission: M, keywords: 'para çekmecesi satışsız açılış' },
];
