/**
 * Personel kartının sekme kaydı (39. aşama).
 *
 * Hangi sekmenin açık, kilitli (modülü kapalı) ya da gizli olduğunu sunucu
 * söyler (`GET /personnel/people/:id` yanıtındaki `tabs`); buradaki kayıt
 * sekmenin adını, adres çubuğundaki karşılığını ve ekranını verir.
 *
 * Yeni bir sekme eklemek için (ör. izin bakiyesi, ödemeler) bu listeye bir
 * satır eklemek yeter (ekranı `lazy` ile verilir). Sunucunun henüz bilmediği bir sekme `visible` ile
 * kendi görünürlüğünü belirleyebilir.
 */
import { type ComponentType, lazy } from 'react';

import type { MyAccess, PersonCard } from '../../../api/types';
import type { PersonTabProps } from './parts';
import { tx } from '../../../i18n';

// Sekme ekranları ilk açıldıklarında yüklenir: kart açılırken yalnızca görünen sekmenin kodu iner.
const work = () => import('./WorkTabs');
const OverviewTab = lazy(() => work().then((m) => ({ default: m.OverviewTab })));
const ShiftsTab = lazy(() => work().then((m) => ({ default: m.ShiftsTab })));
const AttendanceTab = lazy(() => work().then((m) => ({ default: m.AttendanceTab })));
const LeavesTab = lazy(() => work().then((m) => ({ default: m.LeavesTab })));
const TasksTab = lazy(() => work().then((m) => ({ default: m.TasksTab })));
const BonusTab = lazy(() => work().then((m) => ({ default: m.BonusTab })));
const PaymentsTab = lazy(() => import('./PaymentsTab').then((m) => ({ default: m.PaymentsTab })));
const RecordsTab = lazy(() => import('./RecordsTab').then((m) => ({ default: m.RecordsTab })));
const DocumentsTab = lazy(() => import('./DocumentsTab').then((m) => ({ default: m.DocumentsTab })));
const ProfileTab = lazy(() => import('./ProfileTab').then((m) => ({ default: m.ProfileTab })));
const WorkConditionsTab = lazy(() => import('./LeaveTermsTab').then((m) => ({ default: m.WorkConditionsTab })));
const AccountTab = lazy(() => import('./AccountTab').then((m) => ({ default: m.AccountTab })));
const PermissionOverridesTab = lazy(() => import('./PermissionOverridesTab').then((m) => ({ default: m.PermissionOverridesTab })));
const HrScoreTab = lazy(() => import('./HrScoreTab').then((m) => ({ default: m.HrScoreTab })));

export interface PersonTabDef {
  /** Sunucudaki sekme anahtarı. */
  key: string;
  /** Adresteki karşılığı: `?sekme=belgeler`. */
  slug: string;
  label: string;
  Component: ComponentType<PersonTabProps>;
  /** Sekme başlığının yanındaki kısa sayı ya da işaret (ör. bekleyen düzeltme). */
  badge?(card: PersonCard): string | undefined;
  /** Sunucunun `tabs` listesinde olmayan sekmeler için görünürlük. */
  visible?(card: PersonCard, access: MyAccess | undefined): 'open' | 'locked' | false;
}

export const PERSON_TABS: PersonTabDef[] = [
  { key: 'overview', slug: 'genel', label: tx('Genel görünüm'), Component: OverviewTab },
  { key: 'shifts', slug: 'vardiyalar', label: tx('Vardiyalar'), Component: ShiftsTab },
  { key: 'attendance', slug: 'giris-cikis', label: tx('Giriş-çıkış'), Component: AttendanceTab },
  { key: 'leaves', slug: 'izinler', label: tx('İzinler'), Component: LeavesTab },
  {
    key: 'workConditions',
    slug: 'calisma-kosullari',
    label: tx('Çalışma koşulları'),
    Component: WorkConditionsTab,
    // 40. aşama: sunucunun sekme listesinde yok; görme yetkisine göre açılır.
    visible: (card, access) =>
      card.person.self || ['PAYROLL_VIEW', 'PAYROLL_MANAGE', 'LEAVE_MANAGE', 'LEAVE_APPROVE'].some((k) => !!access?.permissions[k]) ? 'open' : false,
  },
  { key: 'tasks', slug: 'gorevler', label: tx('Görevler'), Component: TasksTab },
  { key: 'bonus', slug: 'prim', label: tx('Prim ve hedef'), Component: BonusTab },
  { key: 'payments', slug: 'odemeler', label: tx('Ödemeler'), Component: PaymentsTab },
  { key: 'records', slug: 'notlar', label: tx('Notlar ve uyarılar'), Component: RecordsTab },
  {
    key: 'documents',
    slug: 'belgeler',
    label: tx('Belgeler'),
    Component: DocumentsTab,
    badge: (card) => {
      const d = card.person.documents;
      const n = d ? d.expired + d.missing + d.expiring : 0;
      return n > 0 ? String(n) : undefined;
    },
  },
  { key: 'profile', slug: 'ozluk', label: tx('Özlük bilgileri'), Component: ProfileTab, badge: (card) => (card.person.pendingChange ? '1' : undefined) },
  { key: 'account', slug: 'hesap', label: tx('Hesap'), Component: AccountTab },
  {
    key: 'hrScore',
    slug: 'ik-karnesi',
    label: tx('İK karnesi'),
    Component: HrScoreTab,
    // 54. aşama: rapor ve personel görme izniyle açılır.
    visible: (_card, access) => (!!access?.permissions.REPORT_VIEW && !!access?.permissions.PERSONNEL_VIEW ? 'open' : false),
  },
  {
    key: 'permissionOverrides',
    slug: 'izin-istisnalari',
    label: tx('İzin istisnaları'),
    Component: PermissionOverridesTab,
    // 54. aşama: hesap sahibine ve kendine istisna tanımlanmaz.
    visible: (card, access) => (!card.person.self && !card.person.role.isOwner && !!access?.permissions.MEMBER_VIEW ? 'open' : false),
  },
];

export interface VisibleTab {
  def: PersonTabDef;
  state: 'open' | 'locked';
  module?: string;
}

/** Kişinin kartında gösterilecek sekmeler, kayıt sırasıyla. */
export function visibleTabs(card: PersonCard, access: MyAccess | undefined, defs: PersonTabDef[] = PERSON_TABS): VisibleTab[] {
  const out: VisibleTab[] = [];
  for (const def of defs) {
    const fromServer = card.tabs.find((t) => t.key === def.key);
    if (fromServer) out.push({ def, state: fromServer.state, module: fromServer.module });
    else {
      const own = def.visible?.(card, access);
      if (own) out.push({ def, state: own });
    }
  }
  return out;
}
