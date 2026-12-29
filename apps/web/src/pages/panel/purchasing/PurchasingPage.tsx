/**
 * Satın alma: tek sayfa, sekmeli. Özet, talepler, siparişler (teslim alma ve
 * fatura eşleme sipariş ayrıntısında), sipariş önerisi, tedarikçi karnesi ve
 * ayarlar. Sekme, süzgeçler ve açık sipariş adreste tutulur (?sekme=&siparis=).
 */
import { Box, MenuItem, Stack, Tab, Tabs, TextField } from '@mui/material';
import { BranchTextField } from '../../../components/BranchTextField';
import { useCallback, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';

import { EmptyState, ErrorAlert, Loading, PageHeader } from '../../../components/common';
import { type PurchasingMeta, usePurchasingMeta } from '../../../lib/purchasing';
import { OrdersTab } from './OrdersTab';
import { PricesTab } from './PricesTab';
import { ReceiveTab } from './ReceiveTab';
import { RequestsTab } from './RequestsTab';
import { SettingsTab } from './SettingsTab';
import { SuggestionsTab } from './SuggestionsTab';
import { SummaryTab } from './SummaryTab';
import { SuppliersTab } from './SuppliersTab';
import { YearlyTab } from './YearlyTab';
import { t as translate, tx } from '../../../i18n';

export type TabKey = 'ozet' | 'teslim' | 'talepler' | 'siparisler' | 'oneri' | 'tedarikciler' | 'fiyatlar' | 'yillik' | 'ayarlar';

/** Sekmelerin paylaştığı kapsam: seçili işletme ve şube, sekme ve süzgeç geçişi. */
export interface PurchasingCtx {
  meta: PurchasingMeta;
  businessId?: string;
  branchId?: string;
  /** Bir sekmeye geçer ve adres süzgeçlerini ayarlar (ör. Özet kutucuğundan "geciken siparişler"). */
  go(tab: TabKey, params?: Record<string, string>): void;
  /** Sipariş ayrıntısını açar. */
  openOrder(id: string): void;
}

const TAB_LABELS: Record<TabKey, string> = {
  ozet: tx('Özet'),
  teslim: tx('Teslim alınacaklar'),
  talepler: tx('Talepler'),
  siparisler: tx('Siparişler'),
  oneri: tx('Sipariş önerisi'),
  tedarikciler: tx('Tedarikçiler'),
  fiyatlar: tx('Fiyatlar'),
  yillik: tx('Yıllık alış'),
  ayarlar: tx('Ayarlar'),
};

/** Sekmeye özgü adres süzgeçleri: sekme değişince temizlenir. */
const TAB_PARAMS = ['durum', 'talep', 'tedarikci', 'ara', 'bas', 'bit', 'depo', 'gun', 'siparis', 'gorunum', 'karne', 'yil', 'grup'];

export default function PurchasingPage() {
  const q = usePurchasingMeta();
  const [params, setParams] = useSearchParams();
  const meta = q.data;

  const tabs = useMemo<TabKey[]>(() => {
    if (!meta) return [];
    const t: TabKey[] = [];
    // Özet, öneri ve karne fiyat görme (stok görme ya da yönetimi) ister.
    if (meta.can.prices) t.push('ozet');
    // Mal kabul eden (stok girişi izni): beklenen güne göre teslim listesi ve tedarikçi teslim günleri (fiyatsız).
    if (meta.can.receive) t.push('teslim');
    t.push('talepler', 'siparisler');
    if (meta.can.prices) t.push('oneri', 'tedarikciler');
    if (meta.can.prices && meta.acceptsSupplierPrices) t.push('fiyatlar', 'yillik');
    if (meta.businesses.some((b) => b.canManage)) t.push('ayarlar');
    return t;
  }, [meta]);

  const raw = params.get('sekme') as TabKey | null;
  const tab: TabKey | undefined = raw && tabs.includes(raw) ? raw : tabs[0];

  const go = useCallback(
    (next: TabKey, extra: Record<string, string> = {}) => {
      setParams(
        (prev) => {
          const p = new URLSearchParams(prev);
          for (const k of TAB_PARAMS) p.delete(k);
          p.set('sekme', next);
          for (const [k, v] of Object.entries(extra)) if (v) p.set(k, v);
          return p;
        },
        { replace: false },
      );
    },
    [setParams],
  );

  const openOrder = useCallback(
    (id: string) => {
      setParams((prev) => {
        const p = new URLSearchParams(prev);
        p.set('sekme', 'siparisler');
        p.set('siparis', id);
        return p;
      });
    },
    [setParams],
  );

  const setScope = (key: 'isletme' | 'sube', value: string) =>
    setParams(
      (prev) => {
        const p = new URLSearchParams(prev);
        if (value) p.set(key, value);
        else p.delete(key);
        if (key === 'isletme') p.delete('sube');
        p.delete('depo');
        return p;
      },
      { replace: true },
    );

  const header = <PageHeader title={translate('Satın alma')} subtitle={translate('Talep, sipariş, teslim alma, fatura eşleme, sipariş önerisi ve tedarikçi karnesi')} />;

  if (q.isPending) {
    return (
      <Box>
        {header}
        <Loading label={translate('Satın alma yükleniyor')} />
      </Box>
    );
  }
  if (q.isError || !meta) {
    return (
      <Box>
        {header}
        <ErrorAlert error={q.error} onRetry={() => q.refetch()} />
      </Box>
    );
  }
  if (!meta.branches.length) {
    return (
      <Box>
        {header}
        <EmptyState title={translate('Görebildiğiniz şube yok')} text={translate('Satın alma kayıtları şubelere bağlıdır; şube yetkisi verildiğinde burada görünür.')} />
      </Box>
    );
  }

  const pickedBusiness = params.get('isletme') ?? '';
  const businessId = meta.businesses.length === 1 ? meta.businesses[0].id : meta.businesses.some((b) => b.id === pickedBusiness) ? pickedBusiness : undefined;
  const branches = meta.branches.filter((b) => !businessId || b.businessId === businessId);
  const pickedBranch = params.get('sube') ?? '';
  const branchId = branches.some((b) => b.id === pickedBranch) ? pickedBranch : undefined;
  const ctx: PurchasingCtx = { meta, businessId, branchId, go, openOrder };

  return (
    <Box>
      {header}
      <Stack direction="row" spacing={1.5} useFlexGap flexWrap="wrap" sx={{ mb: 1.5 }} role="group" aria-label={translate('Kapsam')}>
        {meta.businesses.length > 1 && (
          <TextField select size="small" label={translate('İşletme')} value={businessId ?? ''} onChange={(e) => setScope('isletme', e.target.value)} sx={{ minWidth: 170 }}>
            <MenuItem value="">{translate('Bütün işletmeler')}</MenuItem>
            {meta.businesses.map((b) => (
              <MenuItem key={b.id} value={b.id}>
                {b.name}
              </MenuItem>
            ))}
          </TextField>
        )}
        {branches.length > 1 && (
          <BranchTextField branches={branches} allLabel={translate('Bütün şubeler')} size="small" label={translate('Şube')} value={branchId ?? ''} onChange={(e) => setScope('sube', e.target.value)} sx={{ minWidth: 170 }} />
        )}
      </Stack>
      <Tabs
        value={tab}
        onChange={(_, v: TabKey) => go(v)}
        variant="scrollable"
        scrollButtons="auto"
        allowScrollButtonsMobile
        aria-label={translate('Satın alma bölümleri')}
        sx={{ mb: 2, borderBottom: 1, borderColor: 'divider' }}
      >
        {tabs.map((t) => (
          <Tab key={t} value={t} label={translate(TAB_LABELS[t])} id={`satin-alma-sekme-${t}`} aria-controls={`satin-alma-panel-${t}`} />
        ))}
      </Tabs>
      <Box role="tabpanel" id={`satin-alma-panel-${tab}`} aria-labelledby={`satin-alma-sekme-${tab}`}>
        {tab === 'ozet' && <SummaryTab ctx={ctx} />}
        {tab === 'teslim' && <ReceiveTab ctx={ctx} />}
        {tab === 'talepler' && <RequestsTab ctx={ctx} />}
        {tab === 'siparisler' && <OrdersTab ctx={ctx} />}
        {tab === 'oneri' && <SuggestionsTab ctx={ctx} />}
        {tab === 'tedarikciler' && <SuppliersTab ctx={ctx} />}
        {tab === 'fiyatlar' && <PricesTab ctx={ctx} />}
        {tab === 'yillik' && <YearlyTab ctx={ctx} />}
        {tab === 'ayarlar' && <SettingsTab ctx={ctx} />}
      </Box>
    </Box>
  );
}
