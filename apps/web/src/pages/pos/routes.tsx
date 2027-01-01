/**
 * Satış ekranı (POS-1) rotaları: kök `routes.tsx` bunları tek yerden ekler.
 * Panel ayarları `/panel/satis-ekrani/*` (panel kabuğunun içinde), tam ekran
 * satış ekranı `/satis` (panel kabuğunun dışında; terminal cihaz anahtarıyla
 * çalışır, kişi oturumu istemez — /kiosk gibi).
 */
import { type ComponentType, lazy, type ReactNode } from 'react';
import { Route } from 'react-router-dom';

import type { ModuleKey } from '../../lib/modules';
import { can, type PermissionKey } from '../../lib/permissions';
import { useAccess } from '../../lib/session';

const DrawerPanel = lazy(() => import('./drawer/Panel'));
const ApprovalPage = lazy(() => import('./ApprovalPage').then(m => ({ default: m.ApprovalPage })));
const PosSetupCenter = lazy(() => import('../panel/pos/PosSetupCenter'));
const PosCatalogPage = lazy(() => import('../panel/pos/PosCatalogPage').then((m) => ({ default: m.PosCatalogPage })));
const PosPaymentMethodsPage = lazy(() => import('../panel/pos/PosPaymentMethodsPage').then((m) => ({ default: m.PosPaymentMethodsPage })));
const PosFiscalPage = lazy(() => import('../panel/pos/PosFiscalPage'));
const PosTerminalsPage = lazy(() => import('../panel/pos/PosTerminalsPage').then((m) => ({ default: m.PosTerminalsPage })));
const PosOptionsPage = lazy(() => import('../panel/pos/PosOptionsPage').then((m) => ({ default: m.PosOptionsPage })));
const PosFloorPage = lazy(() => import('../panel/pos/PosFloorPage').then((m) => ({ default: m.PosFloorPage })));
const PosSettingsPage = lazy(() => import('../panel/pos/PosSettingsPage').then((m) => ({ default: m.PosSettingsPage })));
const PosItemDetailPage = lazy(() => import('../panel/pos/PosItemDetailPage').then((m) => ({ default: m.PosItemDetailPage })));
const PosOpsRulesPage = lazy(() => import('../panel/pos/PosOpsRulesPage').then((m) => ({ default: m.PosOpsRulesPage })));
const ItemPackagesPage = lazy(() => import('../panel/pos/ItemPackagesPage').then((m) => ({ default: m.ItemPackagesPage })));
const PosPromotionsPage = lazy(() => import('../panel/pos/PosPromotionsPage').then((m) => ({ default: m.PosPromotionsPage })));
const PosApprovalsPage = lazy(() => import('../panel/pos/PosApprovalsPage').then((m) => ({ default: m.PosApprovalsPage })));
const PosOpsLogPage = lazy(() => import('../panel/pos/PosOpsLogPage').then((m) => ({ default: m.PosOpsLogPage })));
const PosMyPinPage = lazy(() => import('../panel/pos/PosMyPinPage').then((m) => ({ default: m.PosMyPinPage })));
const PosScreenPage = lazy(() => import('./PosScreenPage').then((m) => ({ default: m.PosScreenPage })));
const PosStockOutsPage = lazy(() => import('../panel/pos/PosStockOutsPage').then((m) => ({ default: m.PosStockOutsPage })));
// d1c: seçim grubu ve menü bölümü detay sayfaları.
const PosOptionGroupPage = lazy(() => import('../panel/pos/OptionDetailPages').then((m) => ({ default: m.PosOptionGroupPage })));
const PosSetSlotPage = lazy(() => import('../panel/pos/OptionDetailPages').then((m) => ({ default: m.PosSetSlotPage })));
// P2 (menü): fiyat versiyonları.
const PosPriceListsPage = lazy(() => import('../panel/pos/PosPriceListsPage').then((m) => ({ default: m.PosPriceListsPage })));
const PosPriceVersionsPage = lazy(() => import('../panel/pos/PosPriceVersionsPage').then((m) => ({ default: m.PosPriceVersionsPage })));
const PosPriceVersionDetail = lazy(() => import('../panel/pos/PosPriceVersionDetail').then((m) => ({ default: m.PosPriceVersionDetail })));

type Guard = ComponentType<{ permission: PermissionKey; needsModule?: ModuleKey; children: ReactNode }>;

const DeliveryPanel = lazy(() => import('./delivery/DeliveryPanel'));
const ReservationsPage = lazy(() => import('../panel/pos/reservations/ReservationsPage').then((m) => ({ default: m.ReservationsPage })));
const ComplaintsPage = lazy(() => import('../panel/pos/complaints/ComplaintsPage').then((m) => ({ default: m.ComplaintsPage })));
const AccountingTransferPage = lazy(() => import('../panel/pos/accounting/AccountingTransferPage').then((m) => ({ default: m.AccountingTransferPage })));
const LoyaltyJoinPage = lazy(() => import('./LoyaltyJoinPage'));
const LoyaltyEmailPage = lazy(() => import('./LoyaltyEmailPage'));
const MemberAppPage = lazy(() => import('./MemberAppPage'));
const MobileMenu = lazy(() => import('./delivery/MobileMenu'));
const SlugMenu = lazy(() => import('./delivery/MobileMenu').then((m) => ({ default: m.SlugMenu })));
export const deliveryRoutes = [
  <Route key="sadakat-katil" path="/sadakat/katil" element={<LoyaltyJoinPage />} />,
  <Route key="sadakat-eposta" path="/sadakat/eposta" element={<LoyaltyEmailPage />} />,
  <Route key="uye" path="/uye" element={<MemberAppPage />} />,
  <Route key="paket" path="/satis/paket" element={<PosScreenPage />} />,
  <Route key="kurye" path="/m/kurye" element={<PosScreenPage />} />,
  <Route key="menu" path="/menu" element={<MobileMenu />} />,
  <Route key="menu-slug" path="/menu/:slug" element={<SlugMenu />} />,
];

/** `also`: bu izin de sayfayı açar (ör. muhasebeci). */
const PANEL: { path: string; permission: PermissionKey; also?: PermissionKey; Page: ComponentType }[] = [
  { path: 'satis-ekrani/paket/:section', permission: 'POS_MANAGE', Page: DeliveryPanel },
  { path: 'satis-ekrani/rezervasyonlar', permission: 'POS_RESERVATION', Page: ReservationsPage },
  { path: 'satis-ekrani/sikayetler', permission: 'POS_MANAGE', Page: ComplaintsPage },
  { path: 'satis-ekrani/kasa', permission: 'POS_REPORTS_VIEW', Page: DrawerPanel },
  { path: 'satis-ekrani/onaylar', permission: 'POS_APPROVE', Page: ApprovalPage },
  { path: 'satis-ekrani/kurulum', permission: 'POS_MANAGE', Page: PosSetupCenter },
  { path: 'satis-ekrani/katalog', permission: 'POS_MANAGE', Page: PosCatalogPage },
  { path: 'satis-ekrani/secenekler', permission: 'POS_MANAGE', Page: PosOptionsPage },
  { path: 'satis-ekrani/odeme-yontemleri', permission: 'POS_MANAGE', Page: PosPaymentMethodsPage },
  { path: 'satis-ekrani/mali', permission: 'POS_MANAGE', Page: PosFiscalPage },
  { path: 'satis-ekrani/terminaller', permission: 'POS_MANAGE', Page: PosTerminalsPage },
  { path: 'satis-ekrani/salon', permission: 'POS_MANAGE', Page: PosFloorPage },
  { path: 'satis-ekrani/ayarlar', permission: 'POS_MANAGE', Page: PosSettingsPage },
  { path: 'satis-ekrani/islem-kurallari', permission: 'POS_MANAGE', Page: PosOpsRulesPage },
  { path: 'satis-ekrani/promosyonlar', permission: 'POS_MANAGE', Page: PosPromotionsPage },
  { path: 'satis-ekrani/urun-paketleri', permission: 'POS_MANAGE', Page: ItemPackagesPage },
  { path: 'satis-ekrani/islem-gunlugu', permission: 'POS_MANAGE', Page: PosOpsLogPage },
  { path: 'satis-ekrani/onaylar/gecmis', permission: 'POS_MANAGE', Page: PosApprovalsPage },
  { path: 'satis-ekrani/pinim', permission: 'POS_SELL', Page: PosMyPinPage },
  // D1b: ürün detay sayfası (doğrudan adresle açılır).
  { path: 'satis-ekrani/katalog/urun/:id', permission: 'POS_MANAGE', Page: PosItemDetailPage },
  { path: 'satis-ekrani/tukenenler', permission: 'POS_MANAGE', Page: PosStockOutsPage },
  { path: 'satis-ekrani/secenekler/bolum/:id', permission: 'POS_MANAGE', Page: PosSetSlotPage },
  { path: 'satis-ekrani/secenekler/:id', permission: 'POS_MANAGE', Page: PosOptionGroupPage },
  { path: 'satis-ekrani/fiyat-listeleri', permission: 'POS_MANAGE', Page: PosPriceListsPage },
  { path: 'satis-ekrani/fiyat-versiyonlari', permission: 'POS_MANAGE', Page: PosPriceVersionsPage },
  { path: 'satis-ekrani/fiyat-versiyonlari/:id', permission: 'POS_MANAGE', Page: PosPriceVersionDetail },
  { path: 'satis-ekrani/muhasebe-aktarimi', permission: 'POS_MANAGE', also: 'FINANCE_MANAGE', Page: AccountingTransferPage },
];

function EitherGuard({ Guard, permission, also, children }: { Guard: Guard; permission: PermissionKey; also: PermissionKey; children: ReactNode }) {
  const { data } = useAccess();
  return <Guard permission={!can(data, permission) && can(data, also) ? also : permission} needsModule="POS">{children}</Guard>;
}

/** `/panel` altındaki rotalar; izin ve "modül kapalı" denetimi kökteki `RequirePermission` ile. */
export function posPanelRoutes(Guard: Guard) {
  return PANEL.map(({ path, permission, also, Page }) => (
    <Route
      key={path}
      path={path}
      element={
        also ? <EitherGuard Guard={Guard} permission={permission} also={also}><Page /></EitherGuard> : <Guard permission={permission}>
          <Page />
        </Guard>
      }
    />
  ));
}

/** Tam ekran satış ekranı. */
export const posAppRoute = <Route key="/satis" path="/satis" element={<PosScreenPage />} />;
