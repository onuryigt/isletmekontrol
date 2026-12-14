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
import ConnectedTvIcon from '@mui/icons-material/ConnectedTv';

import { POS6_PATHS } from '../../pos/pos6Routes';

const M = 'POS_MANAGE' as const;

export const POS6_NAV_ITEMS = [
  { to: POS6_PATHS.printers, label: 'Yazıcılar ve mutfak ekranları', icon: <PrintIcon />, permission: M, keywords: 'yazıcı kds mutfak ekranı termal etiket ağ usb köprü yedek yazıcı arşiv' },
  { to: POS6_PATHS.stations, label: 'Mutfak istasyonları', icon: <CountertopsIcon />, permission: M, keywords: 'istasyon mutfak bar sıcak soğuk tatlı yönlendirme ürün kategori marş' },
  { to: POS6_PATHS.printSettings, label: 'Yazdırma ayarları', icon: <SettingsApplicationsIcon />, permission: M, keywords: 'yazdırma kural sipariş girilince yazdır iptal fişi taşıma marş kurs zil numarası wifi şifre' },
  { to: POS6_PATHS.templates, label: 'Fiş şablonları', icon: <ReceiptLongIcon />, permission: M, keywords: 'adisyon fişi mutfak fişi rapor fişi şablon tasarım logo qr' },
  { to: POS6_PATHS.printQueue, label: 'Yazdırma kuyruğu', icon: <QueueIcon />, permission: M, keywords: 'yazdırma işi hata yeniden dene kağıt bitti köprü kasa ajanı' },
  { to: POS6_PATHS.boards, label: 'Numaratör ekranları', icon: <TvIcon />, permission: M, keywords: 'numaratör sipariş durum tv hazır sırada zil numarası' },
  { to: POS6_PATHS.displays, label: 'Müşteri ekranı ve slaytlar', icon: <ConnectedTvIcon />, permission: M, keywords: 'müşteri ekranı arka ekran slayt slider görsel video' },
  { to: POS6_PATHS.labels, label: 'Ürün etiketleri', icon: <LabelIcon />, permission: M, keywords: 'etiket barkod fiyat etiketi a4 60x40 tartı' },
  { to: POS6_PATHS.callButtons, label: 'Garson zilleri', icon: <NotificationsActiveIcon />, permission: M, keywords: 'garson çağırma zil wifi düğme masa' },
  { to: POS6_PATHS.kitchenReport, label: 'Mutfak raporu', icon: <TimerIcon />, permission: M, keywords: 'hazırlama süresi ortalama gecikme istasyon' },
  { to: POS6_PATHS.drawerLog, label: 'Çekmece kaydı', icon: <PointOfSaleIcon />, permission: M, keywords: 'para çekmecesi satışsız açılış' },
];
