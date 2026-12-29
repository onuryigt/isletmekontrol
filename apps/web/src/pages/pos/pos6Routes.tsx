/**
 * POS-6 rotaları (docs/pos-6.md): panel sayfaları `/panel/satis-ekrani/*`,
 * tam ekran cihaz ekranları (mutfak ekranı, numaratör TV'si, müşteri ekranı).
 * Kök `routes.tsx` ve `posNav.tsx` bunları tek satırla ekler.
 */
import { type ComponentType, lazy, type ReactNode } from 'react';
import { Route } from 'react-router-dom';

import type { PermissionKey } from '../../lib/permissions';

const p = <T extends string>(load: () => Promise<Record<T, ComponentType>>, name: T) => lazy(() => load().then((m) => ({ default: m[name] })));

const PosPrintersPage = p(() => import('../panel/pos/printers/PosPrintersPage'), 'PosPrintersPage');
const PosStationsPage = p(() => import('../panel/pos/printers/PosStationsPage'), 'PosStationsPage');
const PosPrintQueuePage = p(() => import('../panel/pos/printers/PosPrintQueuePage'), 'PosPrintQueuePage');
const PosKitchenReportPage = p(() => import('../panel/pos/printers/PosKitchenReportPage'), 'PosKitchenReportPage');
const PosDrawerLogPage = p(() => import('../panel/pos/printers/PosDrawerLogPage'), 'PosDrawerLogPage');
const PosCallButtonsPage = p(() => import('../panel/pos/printers/PosCallButtonsPage'), 'PosCallButtonsPage');
const PosTemplatesPage = p(() => import('../panel/pos/receipts/PosTemplatesPage'), 'PosTemplatesPage');
const PosTemplateEditorPage = p(() => import('../panel/pos/receipts/PosTemplateEditorPage'), 'PosTemplateEditorPage');
const PosPrintSettingsPage = p(() => import('../panel/pos/receipts/PosPrintSettingsPage'), 'PosPrintSettingsPage');
const PosWifiPage = p(() => import('../panel/pos/receipts/PosWifiPage'), 'PosWifiPage');
const PosBoardsPage = p(() => import('../panel/pos/receipts/PosBoardsPage'), 'PosBoardsPage');
const PosDisplaysPage = p(() => import('../panel/pos/receipts/PosDisplaysPage'), 'PosDisplaysPage');
const PosLabelsPage = p(() => import('../panel/pos/receipts/PosLabelsPage'), 'PosLabelsPage');
const OrderTrackingPage = p(() => import('./OrderTrackingPage'), 'OrderTrackingPage');
const KdsPage = p(() => import('./kds/KdsPage'), 'KdsPage');
const BoardPage = p(() => import('./board/BoardPage'), 'BoardPage');
const CustomerDisplayPage = p(() => import('./display/CustomerDisplayPage'), 'CustomerDisplayPage');

export const POS6_PATHS = {
  printers: '/panel/satis-ekrani/yazicilar',
  stations: '/panel/satis-ekrani/mutfak-istasyonlari',
  printQueue: '/panel/satis-ekrani/yazdirma-kuyrugu',
  kitchenReport: '/panel/satis-ekrani/mutfak-raporu',
  drawerLog: '/panel/satis-ekrani/cekmece-kaydi',
  callButtons: '/panel/satis-ekrani/garson-zilleri',
  templates: '/panel/satis-ekrani/fis-sablonlari',
  printSettings: '/panel/satis-ekrani/yazdirma-ayarlari',
  wifi: '/panel/satis-ekrani/wifi',
  boards: '/panel/satis-ekrani/numarator',
  displays: '/panel/satis-ekrani/musteri-ekrani',
  labels: '/panel/satis-ekrani/etiketler',
  kds: '/mutfak',
  board: '/numarator',
  customerDisplay: '/satis/musteri-ekrani',
} as const;

const PANEL: { path: string; permission: PermissionKey; Page: ComponentType }[] = [
  { path: 'satis-ekrani/yazicilar', permission: 'POS_MANAGE', Page: PosPrintersPage },
  { path: 'satis-ekrani/mutfak-istasyonlari', permission: 'POS_MANAGE', Page: PosStationsPage },
  { path: 'satis-ekrani/yazdirma-kuyrugu', permission: 'POS_MANAGE', Page: PosPrintQueuePage },
  { path: 'satis-ekrani/mutfak-raporu', permission: 'POS_MANAGE', Page: PosKitchenReportPage },
  { path: 'satis-ekrani/cekmece-kaydi', permission: 'POS_MANAGE', Page: PosDrawerLogPage },
  { path: 'satis-ekrani/garson-zilleri', permission: 'POS_MANAGE', Page: PosCallButtonsPage },
  { path: 'satis-ekrani/fis-sablonlari', permission: 'POS_MANAGE', Page: PosTemplatesPage },
  { path: 'satis-ekrani/fis-sablonlari/:id', permission: 'POS_MANAGE', Page: PosTemplateEditorPage },
  { path: 'satis-ekrani/yazdirma-ayarlari', permission: 'POS_MANAGE', Page: PosPrintSettingsPage },
  { path: 'satis-ekrani/wifi', permission: 'POS_WIFI', Page: PosWifiPage },
  { path: 'satis-ekrani/numarator', permission: 'POS_MANAGE', Page: PosBoardsPage },
  { path: 'satis-ekrani/musteri-ekrani', permission: 'POS_MANAGE', Page: PosDisplaysPage },
  { path: 'satis-ekrani/etiketler', permission: 'POS_MANAGE', Page: PosLabelsPage },
];

type Guard = ComponentType<{ permission: PermissionKey; children: ReactNode }>;

export function pos6PanelRoutes(Guard: Guard) {
  return PANEL.map(({ path, permission, Page }) => (
    <Route key={path} path={path} element={<Guard permission={permission}><Page /></Guard>} />
  ));
}

/** Tam ekran cihaz ekranları (terminal cihaz anahtarıyla ya da gizli anahtarla; kişi oturumu yok). */
export const pos6AppRoutes = [
  <Route key="/siparis-takip" path="/siparis-takip" element={<OrderTrackingPage />} />,
  <Route key="/mutfak" path="/mutfak" element={<KdsPage />} />,
  <Route key="/numarator" path="/numarator/:anahtar" element={<BoardPage />} />,
  <Route key="/satis/musteri-ekrani" path="/satis/musteri-ekrani" element={<CustomerDisplayPage />} />,
];
