/**
 * Satış ekranı (POS-1) menü grubu: PanelLayout'taki NAV_GROUPS'a tek satırla
 * eklenir. POS modülü kapalıyken izinler gelmediği için grup görünmez.
 */
import CreditCardIcon from '@mui/icons-material/CreditCard';
import OpenInNewIcon from '@mui/icons-material/OpenInNew';
import PasswordIcon from '@mui/icons-material/Password';
import RestaurantMenuIcon from '@mui/icons-material/RestaurantMenu';
import TabletMacIcon from '@mui/icons-material/TabletMac';
import TuneIcon from '@mui/icons-material/Tune';

import { POS_ANY, POS_PATHS } from '../../../lib/posPanel';

export const POS_NAV_GROUP = {
  label: 'Satış ekranı',
  items: [
    { to: POS_PATHS.screen, label: 'Satış ekranını aç', icon: <OpenInNewIcon />, anyOf: POS_ANY, keywords: 'pos adisyon kasa satış yap terminal' },
    { to: POS_PATHS.catalog, label: 'Satış kataloğu', icon: <RestaurantMenuIcon />, permission: 'POS_MANAGE' as const, keywords: 'menü ürün fiyat kategori barkod kdv' },
    { to: POS_PATHS.options, label: 'Seçenekler', icon: <TuneIcon />, permission: 'POS_MANAGE' as const, keywords: 'seçim grubu opsiyon porsiyon boy ekstra set menü bölüm hazır not' },
    { to: POS_PATHS.paymentMethods, label: 'Ödeme yöntemleri', icon: <CreditCardIcon />, permission: 'POS_MANAGE' as const, keywords: 'nakit kart yemek kartı multinet sodexo' },
    { to: POS_PATHS.terminals, label: "Terminaller ve PIN'ler", icon: <TabletMacIcon />, permission: 'POS_MANAGE' as const, keywords: 'tablet cihaz eşleme kasiyer pin' },
    { to: POS_PATHS.myPin, label: "PIN'im", icon: <PasswordIcon />, permission: 'POS_SELL' as const, keywords: 'şifre satış ekranı giriş' },
  ],
};
