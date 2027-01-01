/**
 * Müşteri uygulaması yönetimi (k-mobil): uygulama bağlantısı, hikâye, slider,
 * açılış duyurusu, bildirim kampanyası ve gönderim kaydı, üyeler arası
 * hediyeler ve uygulamadan alınan ödemeler.
 */
import { Alert, Button, Grid, Stack, Tab, Table, TableBody, TableCell, TableHead, TableRow, Tabs, TextField } from '@mui/material';
import { type ReactNode, useState } from 'react';
import { useSearchParams } from 'react-router-dom';

import { EmptyState, ErrorAlert, Loading, PageHeader } from '../../../components/common';
import { ResponsiveTable } from '../../../components/ResponsiveTable';
import { SectionCard, StatTile, StatusBadge } from '../../../components/ui';
import { fmtDateTime, fmtMoney, fmtNumber } from '../../../lib/format';
import { useAccountMutation } from '../../../lib/queries';
import { KEYS, type Overview, stateOf, useAdmin } from './appAdmin';
import { CampaignsTab } from './AppCampaigns';
import { ContentsTab } from './AppContents';
import { RatingsTab } from './AppRatings';
import { ReportsTab } from './AppReport';
import { AppSettingsTab } from './AppSettings';
import { UnitSelects, useLoyaltyUnits } from './common';
import { useLeaveGuard } from '../pos/leaveGuard';
import { moduleOn } from '../../../lib/modules';
import { can } from '../../../lib/permissions';
import { useAccess } from '../../../lib/session';
import { AutoRulesTab, BranchesTab, CatalogTab, OrdersTab } from './MobileAppExtras';
import { resultUnknown, wasRepeat, withRequestId } from '../../../lib/requestIds';
import { LoyaltyCurrency, useLoyaltyCurrency } from '../../../lib/loyaltyCurrency';
import { PartialRefundDialog } from './MobilePaymentRefund';
import { useApproval } from '../../pos/payment/useApproval';
import { t, tx } from '../../../i18n';

interface Gift { id: string; fromName: string; toName: string; points: number; note: string | null; createdAt: string }
interface Payment { id: string; memberName: string; amount: number; note: string | null; status: 'PENDING' | 'PAID' | 'FAILED' | 'REFUNDED' | 'CANCELLED'; provider: string; closedByName: string | null; closeReason: string | null; createdAt: string; /** `amount` içindeki bahşiş. */ tip?: number; refundedAmount?: number; refundPending?: boolean; refundFailed?: boolean }

export const MOBILE_APP_PATH = '/panel/sadakat/mobil-uygulama';
const PAY_LABEL: Record<Payment['status'], string> = { PENDING: tx('Sonucu bekleniyor'), PAID: tx('Alındı'), FAILED: tx('Reddedildi'), REFUNDED: tx('İade edildi'), CANCELLED: tx('İptal edildi') };
function GiftsTab({ businessId, type }: { businessId: string; type?: string }) {
  const currency = useLoyaltyCurrency();
  const q = useAdmin<{ items: Gift[] }>('mobile-gifts', '/mobile-admin/gifts', businessId);
  const unit = (n: number) => (type === 'STAMP' ? t('{n} damga', { n: fmtNumber(n) }) : fmtMoney(n, currency));
  if (q.isPending) return <Loading />;
  if (!q.data) return <ErrorAlert error={q.error} />;
  if (!q.data.items.length) return <EmptyState title={t('Henüz hediye yok')} text={t('Üyeler uygulamada kart kodunu girerek birbirine puan gönderebilir (günde en çok 3).')} />;
  return (
    <ResponsiveTable label={t('Üyeler arası hediyeler')} rows={q.data.items} rowKey={(r) => r.id} card={(r) => ({ title: `${r.fromName} → ${r.toName}`, subtitle: fmtDateTime(r.createdAt), amount: unit(r.points), fields: [!!r.note && { label: t('Not'), value: r.note }] })}>
      <Table size="small" aria-label={t('Üyeler arası hediyeler')}>
        <TableHead><TableRow><TableCell>{t('Zaman')}</TableCell><TableCell>{t('Gönderen')}</TableCell><TableCell>{t('Alan')}</TableCell><TableCell align="right">{t('Miktar')}</TableCell><TableCell>{t('Not')}</TableCell></TableRow></TableHead>
        <TableBody>{q.data.items.map((r) => <TableRow key={r.id}><TableCell>{fmtDateTime(r.createdAt)}</TableCell><TableCell>{r.fromName}</TableCell><TableCell>{r.toName}</TableCell><TableCell align="right">{unit(r.points)}</TableCell><TableCell>{r.note ?? ''}</TableCell></TableRow>)}</TableBody>
      </Table>
    </ResponsiveTable>
  );
}

function PaymentsTab({ businessId }: { businessId: string }) {
  const currency = useLoyaltyCurrency();
  const q = useAdmin<{ items: Payment[]; pending?: Payment[]; provider: string; acceptsRequestId?: boolean }>('mobile-payments', '/mobile-admin/payments', businessId);
  const approval = useApproval(null);
  const close = useAccountMutation((api, v: { id: string; action: 'REFUND' | 'CANCEL' }) => withRequestId(q.data?.acceptsRequestId, ['close', v.id, v.action], (id) => approval.run((ok) => api.post(`/mobile-admin/payments/${v.id}/close`, { businessId, action: v.action, reason: v.action === 'REFUND' ? 'Panelden iade' : 'Panelden iptal', ...id, ...(ok ? { approval: ok } : {}) }))), KEYS);
  // Reddedilen iade de satırı değiştirir ("para geri dönmedi"): liste hatada da yenilenir.
  const closeNow = (id: string, action: 'REFUND' | 'CANCEL') => close.mutate({ id, action }, { onError: () => void q.refetch() });
  // k4-sadakat 6: kısmi iade penceresi.
  const [partial, setPartial] = useState<string>();
  if (q.isPending) return <Loading />;
  if (!q.data) return <ErrorAlert error={q.error} />;
  const provider = q.data.provider;
  const available = !!provider && provider !== 'NONE';
  const rows = [...(q.data.pending ?? []), ...q.data.items];
  const actions = (r: Payment) => (available && r.provider === provider && r.status === 'PAID' ? <>
    <Button size="small" onClick={() => setPartial(r.id)}>{r.refundFailed || r.refundPending ? t('İadeye bak') : t('Kısmi iade')}</Button>
    {!r.refundPending && !r.refundFailed && <><Button size="small" disabled={close.isPending} onClick={() => closeNow(r.id, 'REFUND')}>{t('İade et')}</Button><Button size="small" color="error" disabled={close.isPending} onClick={() => closeNow(r.id, 'CANCEL')}>{t('İptal|eylem')}</Button></>}
  </> : null);
  const paymentLabel = (r: Payment) => (r.provider === 'FAKE' ? t('Deneme') + ' · ' : '') + t(PAY_LABEL[r.status]);
  const tipOf = (r: Payment) => (r.tip ? ` · ${t('{tutar} bahşiş dahil', { tutar: fmtMoney(r.tip, currency) })}` : '');
  const refunded = (r: Payment) => (r.refundFailed ? ` · ${t('Para geri dönmedi')}` : r.refundPending ? ` · ${t('İade sürüyor')}` : r.status === 'PAID' && r.refundedAmount ? ` · ${t('İade edilen')} ${fmtMoney(r.refundedAmount, currency)}` : '');
  return (
    <Stack spacing={2}>
      {!available && <Alert severity="info">{t('Uygulama ödemeleri kapalı. Geçmiş işlemler yalnızca görüntülenebilir.')}</Alert>}
      {provider === 'FAKE' && <Alert severity="warning">{t('Ödeme sağlayıcısı deneme kipinde: gerçek tahsilat ve iade yapılmaz. Gerçek tahsilat bir ödeme kuruluşu hesabı ister.')}</Alert>}
      <ErrorAlert error={close.error} />
      {q.data.acceptsRequestId && !!close.error && resultUnknown(close.error) && <Alert severity="info">{t('İade yapılmış olabilir. Aynı bilgilerle yeniden deneyin; ikinci kez iade edilmez.')}</Alert>}
      {close.isSuccess && wasRepeat(close.data) && <Alert severity="info">{t('Bu istek daha önce alınmıştı, ikinci kez yapılmadı.')}</Alert>}
      {approval.layer}
      {partial && available && q.data.items.some(r => r.id === partial && r.provider === provider && r.status === 'PAID') && <PartialRefundDialog businessId={businessId} paymentId={partial} invalidate={KEYS} onClose={() => setPartial(undefined)} />}
      {rows.some((r) => r.refundFailed) && <Alert severity="warning">{t('Bazı iadelerde para üyeye dönmedi. İadeye bakıp yeniden deneyin.')}</Alert>}
      {!rows.length ? <EmptyState title={t('Henüz uygulama ödemesi yok')} /> : (
        <ResponsiveTable label={t('Uygulama ödemeleri')} rows={rows} rowKey={(r) => r.id} card={(r) => ({ title: r.memberName, subtitle: fmtDateTime(r.createdAt), amount: fmtMoney(r.amount, currency), badge: <StatusBadge status={r.refundFailed ? 'behind' : r.status === 'PAID' ? 'ontrack' : 'info'} label={paymentLabel(r) + refunded(r)} />, fields: [!!r.note && { label: t('Not'), value: r.note }, !!r.closedByName && { label: t('Kapatan'), value: `${r.closedByName} · ${r.closeReason ?? ''}` }], actions: actions(r) })}>
          <Table size="small" aria-label={t('Uygulama ödemeleri')}>
            <TableHead><TableRow><TableCell>{t('Zaman')}</TableCell><TableCell>{t('Üye')}</TableCell><TableCell align="right">{t('Tutar')}</TableCell><TableCell>{t('Durum')}</TableCell><TableCell>{t('Not')}</TableCell><TableCell align="right">{t('İşlem')}</TableCell></TableRow></TableHead>
            <TableBody>{rows.map((r) => <TableRow key={r.id}><TableCell>{fmtDateTime(r.createdAt)}</TableCell><TableCell>{r.memberName}</TableCell><TableCell align="right">{fmtMoney(r.amount, currency)}</TableCell><TableCell>{paymentLabel(r)}{tipOf(r)}{refunded(r)}{r.closedByName ? ` · ${r.closedByName}` : ''}</TableCell><TableCell>{r.note ?? ''}</TableCell><TableCell align="right">{actions(r)}</TableCell></TableRow>)}</TableBody>
          </Table>
        </ResponsiveTable>
      )}
    </Stack>
  );
}

type TabKey = 'content' | 'notify' | 'auto' | 'catalog' | 'ratings' | 'branches' | 'orders' | 'reports' | 'gifts' | 'payments' | 'settings';
/** Bölüm ve onu açan izin; sunucu izinleri dönmezse (eski sürüm) hepsi görünür. */
const TABS: [TabKey, string, keyof NonNullable<Overview['permissions']> | null][] = [
  ['content', tx('İçerik'), 'content'], ['notify', tx('Bildirimler'), 'notify'], ['auto', tx('Otomatik'), 'notify'], ['catalog', tx('Hediye kataloğu'), 'loyalty'], ['ratings', tx('Değerlendirmeler'), 'loyalty'],
  ['branches', tx('Şubeler'), 'content'], ['orders', tx('Siparişler'), 'loyalty'], ['reports', tx('Raporlar'), 'loyalty'], ['gifts', tx('Hediyeler'), 'loyalty'], ['payments', tx('Ödemeler'), 'payment'],
  // Satış ekranı ayarıdır; izni ve modülü aşağıda ayrıca sorulur.
  ['settings', tx('Ayarlar'), null],
];

/** Bölümün adresteki adı (`?sekme=`): rehber ve bağlantı bölümü doğrudan açar. */
export const APP_TAB_SLUG: Record<TabKey, string> = { content: 'icerik', notify: 'bildirimler', auto: 'otomatik', catalog: 'katalog', ratings: 'degerlendirmeler', branches: 'subeler', orders: 'siparisler', reports: 'raporlar', gifts: 'hediyeler', payments: 'odemeler', settings: 'ayarlar' };

/** İşletmeler sadakat kapsamından gelir; yalnız içerik, bildirim ya da ödeme izni olan kişi de seçebilir. */
export function MobileAppPage() {
  const units = useLoyaltyUnits(true);
  const currency = units.business?.currency;
  return <LoyaltyCurrency.Provider value={currency}><AppAdmin businessId={units.businessId} branches={units.businessBranches} pending={units.scope.isPending} error={units.scope.error} select={(guard) => <UnitSelects units={{ ...units, setBusinessId: (id) => guard(() => units.setBusinessId(id)) }} showBranch={false} />} /></LoyaltyCurrency.Provider>;
}

function AppAdmin({ businessId, branches, pending, error, select }: { businessId: string | undefined; branches: { id: string; name: string }[]; pending: boolean; error: unknown; select(guard: (go: () => void) => void): ReactNode }) {
  const [params, setParams] = useSearchParams();
  const picked = TABS.find(([k]) => APP_TAB_SLUG[k] === params.get('sekme'))?.[0];
  const { data: access } = useAccess();
  const [dirty, setDirty] = useState(false);
  const leave = useLeaveGuard(dirty);
  const setTab = (k: TabKey) => leave.guard(() => setParams((p) => { p.set('sekme', APP_TAB_SLUG[k]); return p; }, { replace: true }));
  // İleri tarihli kampanya beklerken yenilenmez; gönderim başlayınca ilerleme izlenir.
  const q = useAdmin<Overview>('mobile-admin', '/mobile-admin', businessId, {}, (d) => (d?.campaigns.some((c) => ['QUEUED', 'SENDING'].includes(stateOf(c))) ? 5000 : false));
  const tabs = TABS.filter(([, , need]) => (need ? q.data?.permissions?.[need] !== false : can(access, 'POS_MANAGE') && moduleOn(access, 'POS')));
  const tab = tabs.some(([k]) => k === picked) ? picked : tabs[0]?.[0];
  const link = q.data ? `${window.location.origin}/uye#${q.data.appToken}` : '';
  return (
    <>
      <PageHeader title={t('Müşteri uygulaması')} subtitle={t('Telefona kurulan uygulama: kart ve puan, kampanyalar, hikâye ve slider, açılış duyurusu, hediye kataloğu, masadan sipariş, değerlendirme, şubeler, otomatik bildirim ve raporlar.')} />
      <Stack direction="row" spacing={1.5} useFlexGap flexWrap="wrap" sx={{ mb: 2 }}>
        {select(leave.guard)}
      </Stack>
      {(pending || (!!businessId && q.isPending)) && <Loading />}
      <ErrorAlert error={error ?? q.error} />
      {q.data && businessId && tab && (
        <Stack spacing={2}>
          {!q.data.program?.active && <Alert severity="info">{t('Sadakat programı kapalı: uygulama müşteriye açılmaz. Önce programı etkinleştirin.')}</Alert>}
          <SectionCard title={t('Uygulama bağlantısı')} subtitle={t('Müşteri bu bağlantıyı telefonda açar ve “Ana ekrana ekle” ile kurar. Mağaza hesabı gerekmez.')}>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'center' }} data-tour="k-mobil-baglanti">
              <TextField size="small" fullWidth value={link} slotProps={{ htmlInput: { readOnly: true, 'aria-label': t('Uygulama adresi') } }} />
              <Button variant="outlined" onClick={() => void navigator.clipboard?.writeText(link)}>{t('Kopyala')}</Button>
              <Button href={link} target="_blank" rel="noopener">{t('Aç')}</Button>
            </Stack>
          </SectionCard>
          <Grid container spacing={2} data-tour="k-mobil-ozet">
            <Grid size={{ xs: 12, sm: 4 }}><StatTile label={t('Üye')} value={String(q.data.stats.members)} /></Grid>
            <Grid size={{ xs: 12, sm: 4 }}><StatTile label={t('Uygulamayı kullanan')} value={String(q.data.stats.appUsers)} /></Grid>
            <Grid size={{ xs: 12, sm: 4 }}><StatTile label={t('Bildirimi açık')} value={String(q.data.stats.withDevice)} /></Grid>
          </Grid>
          <Tabs value={tab} onChange={(_, v: TabKey) => setTab(v)} variant="scrollable" allowScrollButtonsMobile aria-label={t('Uygulama bölümleri')} data-tour="k-mobil-sekmeler">
            {tabs.map(([k, label]) => <Tab key={k} value={k} label={t(label)} />)}
          </Tabs>
          <Stack spacing={2} data-tour="k-mobil-bolum">
          {tab === 'content' && <ContentsTab key={businessId} businessId={businessId} data={q.data} />}
          {tab === 'notify' && <CampaignsTab key={businessId} businessId={businessId} data={q.data} />}
          {tab === 'auto' && <AutoRulesTab key={businessId} businessId={businessId} type={q.data.program?.type} loyalty={q.data.permissions?.loyalty !== false} />}
          {tab === 'catalog' && <CatalogTab businessId={businessId} type={q.data.program?.type} />}
          {tab === 'ratings' && <RatingsTab key={businessId} businessId={businessId} branches={branches} editItems={can(access, 'POS_MANAGE') && moduleOn(access, 'POS')} />}
          {tab === 'branches' && <BranchesTab businessId={businessId} features={q.data.features} />}
          {tab === 'orders' && <OrdersTab businessId={businessId} />}
          {tab === 'reports' && <ReportsTab key={businessId} businessId={businessId} />}
          {tab === 'gifts' && <GiftsTab businessId={businessId} type={q.data.program?.type} />}
          {tab === 'payments' && <PaymentsTab businessId={businessId} />}
          {tab === 'settings' && <AppSettingsTab key={businessId} businessId={businessId} branches={branches} onDirty={setDirty} />}
          </Stack>
        </Stack>
      )}
      {leave.dialog}
    </>
  );
}
