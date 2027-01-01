/**
 * İşlem kuralları (POS-4): servis ücreti ve izinli indirim oranları, indirim
 * türleri, sebep listeleri, onay kuralları ve rol limitleri. Hepsi işletme
 * geneli; değişince terminaller yeni kuralı birkaç saniye içinde alır.
 * Sekme adreste (`?sekme=`). Form sekmelerinde (servis, onay, limit)
 * kaydedilmemiş değişiklik varken sekme, işletme ya da sayfa değiştirilirken
 * onay istenir.
 */
import CloseIcon from '@mui/icons-material/Close';
import {
  Alert,
  Box,
  Button,
  Card,
  Checkbox,
  FormControlLabel,
  FormGroup,
  IconButton,
  InputAdornment,
  MenuItem,
  Stack,
  Switch,
  Tab,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Tabs,
  TextField,
  type Theme,
  Typography,
  useMediaQuery,
} from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import { type FormEvent, type ReactNode, useEffect, useId, useState } from 'react';
import { Link as RouterLink, useSearchParams } from 'react-router-dom';

import { ApiError } from '../../../api/client';
import { EmptyState, ErrorAlert, Loading, PageHeader } from '../../../components/common';
import { SectionCard, StatusBadge } from '../../../components/ui';
import { useDs } from '../../../design/ds';
import { fmtDateTime, fmtMoney, fmtNumber } from '../../../lib/format';
import type { ApproverRequired, RulesPreview as RulesPreviewData } from '../../../lib/posApprovals';
import {
  bpInput,
  bpOf,
  kurusInput,
  kurusOf,
  LIMIT_FIELDS,
  type OpsAdmin,
  type OpsPolicy,
  OPS_PERMISSION_TEXT,
  type OrderType,
  ORDER_TYPE_TEXT,
  ORDER_TYPES,
  POS_OPS_INVALIDATE,
  type RoleLimitValues,
  SERVICE_CHARGE_HINT,
  SERVICE_CHARGE_LABEL,
  type ServiceChargeKind,
  thresholdText,
  usePosOps,
  wholePercentOf,
} from '../../../lib/posOps';
import { POS_PATHS } from '../../../lib/posPanel';
import { PAYMENT_POLICY_SWITCHES, type PaymentPolicy, paymentPolicyOf, policyHasPayment, TIP_DISTRIBUTION_TEXT, type TipDistribution } from '../../../lib/posPayments';
import { useAccountMutation } from '../../../lib/queries';
import { useSession } from '../../../lib/session';
import { useDebounced } from '../../../lib/useDebounced';
import { BusinessPicker, NoUnits, PART, usePosBusiness, withPart } from './common';
import { useLeaveGuard } from './leaveGuard';
import { DiscountsTab, ReasonsTab } from './OpsLists';
import { AskedRules } from './AskedRules';
import { t as translate, tx, signMark } from '../../../i18n';

const TABS = [
  { value: 'servis', label: tx('Servis ücreti ve indirim') },
  { value: 'indirimler', label: tx('İndirim türleri') },
  { value: 'sebepler', label: tx('Sebepler') },
  { value: 'onay', label: tx('Onay kuralları ve rol limitleri') },
  { value: 'odeme', label: tx('Ödeme') },
] as const;
type TabValue = (typeof TABS)[number]['value'];

export function PosOpsRulesPage() {
  const { units, businessId, setBusinessId } = usePosBusiness();
  const ops = usePosOps(businessId);
  const [dirty, setDirty] = useState(false);
  const leave = useLeaveGuard(dirty, translate('İşlem kurallarında kaydedilmemiş değişiklikler var. Çıkarsanız bu değişiklikler kaybolur.'));
  const [params, setParams] = useSearchParams();
  const raw = params.get('sekme');
  // Eşik ve rol limitleri aynı ekranda; eski `?sekme=limitler` adresi o bölüme iner.
  const tab: TabValue = raw === 'limitler' ? 'onay' : TABS.some((t) => t.value === raw) ? (raw as TabValue) : 'servis';
  const [rulesDirty, setRulesDirty] = useState(false);
  const [limitsDirty, setLimitsDirty] = useState(false);
  // Onay sekmesinde iki form var: biri bile değiştiyse sayfa "kaydedilmemiş" sayılır.
  useEffect(() => setDirty(rulesDirty || limitsDirty), [rulesDirty, limitsDirty]);
  useEffect(() => {
    if (raw === 'limitler') document.getElementById('rol-limitleri')?.scrollIntoView?.({ block: 'start' });
  }, [raw, ops.data]);
  const setTab = (v: TabValue) =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (v === 'servis') next.delete('sekme');
        else next.set('sekme', v);
        return next;
      },
      { replace: true },
    );

  if (units.query.isPending) return <Loading />;
  if (units.query.isError) return <ErrorAlert error={units.query.error} />;
  const data = ops.data && ops.data.business.id === businessId ? ops.data : undefined;

  return (
    <>
      <PageHeader
        title={translate('İşlem kuralları')}
        subtitle={translate('İkram, iptal, zayi, indirim, fiyat değişikliği ve ödeme işlemlerinin sebepleri, hangi işlemin yönetici onayı istediği, her rolün sınırları ve işletmenin ödeme ayarları (cari hesap, bahşiş). Kurallar işletmenin bütün terminallerinde geçerlidir.')}
      />
      {!businessId ? (
        <NoUnits />
      ) : (
        <>
          <Stack direction="row" spacing={1.5} sx={{ mb: 2 }} flexWrap="wrap" useFlexGap>
            <BusinessPicker businesses={units.businesses} value={businessId} onChange={(id) => leave.guard(() => setBusinessId(id))} />
          </Stack>
          {ops.isError ? (
            <ErrorAlert error={ops.error} onRetry={() => void ops.refetch()} />
          ) : !data ? (
            <Loading label={translate('İşlem kuralları yükleniyor')} />
          ) : (
            <>
              <Tabs
                data-tour="pos-kural-sekmeler"
                value={tab}
                onChange={(_, v: TabValue) => leave.guard(() => setTab(v))}
                aria-label={translate('İşlem kuralı bölümleri')}
                variant="scrollable"
                allowScrollButtonsMobile
                sx={{ mb: 2, borderBottom: 1, borderColor: 'divider' }}
              >
                {TABS.map((t) => (
                  <Tab key={t.value} value={t.value} label={translate(t.label)} id={`pos-ops-tab-${t.value}`} aria-controls={`pos-ops-panel-${t.value}`} />
                ))}
              </Tabs>
              <Box role="tabpanel" id={`pos-ops-panel-${tab}`} aria-labelledby={`pos-ops-tab-${tab}`}>
                {tab === 'servis' && <PolicyTab key={data.business.id} data={data} onDirtyChange={setDirty} />}
                {tab === 'indirimler' && <DiscountsTab data={data} />}
                {tab === 'sebepler' && <ReasonsTab data={data} />}
                {tab === 'onay' && (
                  <Stack spacing={3}>
                    <RulesTab key={data.business.id} data={data} onDirtyChange={setRulesDirty} guard={leave.guard} />
                    <Box id="rol-limitleri" sx={{ scrollMarginTop: 80 }}>
                      <LimitsTab key={data.business.id} data={data} onDirtyChange={setLimitsDirty} />
                    </Box>
                  </Stack>
                )}
                {tab === 'odeme' && <PaymentPolicyTab key={data.business.id} data={data} onDirtyChange={setRulesDirty} />}
              </Box>
            </>
          )}
        </>
      )}
      {leave.dialog}
    </>
  );
}

// ---- Ortak ----

/** Bölümün değişiklik durumunu sayfaya bildirir; bölüm kapanınca temizler. */
function useReportDirty(dirty: boolean, onDirtyChange: (d: boolean) => void) {
  useEffect(() => onDirtyChange(dirty), [dirty, onDirtyChange]);
  useEffect(() => () => onDirtyChange(false), [onDirtyChange]);
}

function SaveBar({ dirty, problem, busy, saved, label, onReset }: { dirty: boolean; problem: string | null; busy: boolean; saved: boolean; label: string; onReset(): void }) {
  const ds = useDs();
  return (
    <Stack
      direction="row"
      spacing={1}
      justifyContent="flex-end"
      alignItems="center"
      flexWrap="wrap"
      useFlexGap
      sx={{ mt: 2, position: 'sticky', bottom: 0, py: 1.5, bgcolor: ds.surface, borderTop: `1px solid ${ds.line}`, zIndex: 1 }}
    >
      {saved && !dirty && (
        <Typography role="status" sx={{ fontSize: 13, color: ds.good, mr: 'auto' }}>
          {translate('Kaydedildi. Terminaller birkaç saniye içinde yeni kuralı alır.')}
        </Typography>
      )}
      {dirty && <StatusBadge status="behind" label={translate('Kaydedilmemiş değişiklik var')} />}
      {dirty && problem && (
        <Typography role="alert" sx={{ fontSize: 13, color: ds.crit }}>
          {problem}
        </Typography>
      )}
      <Button disabled={!dirty || busy} onClick={onReset}>
        {translate('Vazgeç')}
      </Button>
      <Button type="submit" variant="contained" disabled={!dirty || !!problem || busy}>
        {label}
      </Button>
    </Stack>
  );
}

function Hint({ children, id }: { children: ReactNode; id?: string }) {
  const ds = useDs();
  return (
    <Typography id={id} sx={{ fontSize: 12.5, color: ds.ink3, mt: 0.25 }}>
      {children}
    </Typography>
  );
}

// ---- Servis ücreti ve indirim ----

interface PolicyDraft {
  type: ServiceChargeKind;
  value: string;
  auto: boolean;
  orderTypes: OrderType[];
  rates: number[];
  onlyDefined: boolean;
}

const isMoney = (t: ServiceChargeKind) => t === 'FIXED' || t === 'PER_GUEST';

function policyDraft(p: OpsPolicy): PolicyDraft {
  return {
    type: p.serviceChargeType,
    value: p.serviceChargeType === 'NONE' || !p.serviceChargeValue ? '' : p.serviceChargeType === 'PERCENT' ? bpInput(p.serviceChargeValue) : kurusInput(p.serviceChargeValue),
    auto: p.serviceChargeAuto,
    orderTypes: ORDER_TYPES.filter((o) => p.serviceChargeOrderTypes.includes(o)),
    rates: [...p.allowedDiscountRates].sort((a, b) => a - b),
    onlyDefined: p.onlyDefinedDiscounts,
  };
}

/** Taslağın değeri (kuruş ya da on binde); NONE'da 0, geçersizse null. */
function draftValue(d: PolicyDraft): number | null {
  if (d.type === 'NONE') return 0;
  const v = d.type === 'PERCENT' ? bpOf(d.value) : kurusOf(d.value);
  return v && v > 0 ? v : null;
}

/** Karşılaştırma için tek biçim: NONE'da değer ve otomatik sunucudaki gibi sıfırlanır. */
function policyKey(d: PolicyDraft): string {
  const none = d.type === 'NONE';
  return JSON.stringify([d.type, none ? 0 : (draftValue(d) ?? `?${d.value}`), none ? false : d.auto, d.orderTypes, d.rates, d.onlyDefined]);
}

function PolicyTab({ data, onDirtyChange }: { data: OpsAdmin; onDirtyChange(d: boolean): void }) {
  const ds = useDs();
  const base = policyDraft(data.policy);
  const [draft, setDraft] = useState<PolicyDraft>(base);
  const [saved, setSaved] = useState(false);
  const [rateText, setRateText] = useState('');
  const [rateProblem, setRateProblem] = useState<string | null>(null);
  const save = useAccountMutation((api, body: object) => api.put('/pos/ops/policy', body), POS_OPS_INVALIDATE);
  const dirty = policyKey(draft) !== policyKey(base);
  useReportDirty(dirty, onDirtyChange);
  const typeHintId = useId();
  const rateHintId = useId();

  const set = (patch: Partial<PolicyDraft>) => {
    setSaved(false);
    setDraft((d) => ({ ...d, ...patch }));
  };
  const value = draftValue(draft);
  const problem =
    value === null
      ? draft.type === 'PERCENT'
        ? translate('Servis ücreti yüzdesini yazın (ör. 10 ya da 12,5; en çok 100).')
        : translate('Servis ücreti tutarını TL olarak yazın (ör. 25 ya da 17,50).')
      : draft.type !== 'NONE' && draft.auto && draft.orderTypes.length === 0
        ? translate('Otomatik eklenecek en az bir sipariş türü seçin.')
        : null;
  const activeDiscounts = data.discounts.filter((d) => !d.archived).length;

  const addRate = () => {
    const v = wholePercentOf(rateText, 1);
    if (v === null) return setRateProblem(translate('1 ile 100 arasında tam sayı yazın.'));
    if (draft.rates.includes(v)) return setRateProblem(translate('%{oran} zaten listede.', { oran: v }));
    if (draft.rates.length >= 20) return setRateProblem(translate('En çok 20 oran tanımlanabilir.'));
    setRateProblem(null);
    setRateText('');
    set({ rates: [...draft.rates, v].sort((a, b) => a - b) });
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!dirty || problem || value === null) return;
    const none = draft.type === 'NONE';
    save.mutate(
      {
        businessId: data.business.id,
        serviceChargeType: draft.type,
        serviceChargeValue: none ? 0 : value,
        serviceChargeAuto: none ? false : draft.auto,
        serviceChargeOrderTypes: draft.orderTypes,
        allowedDiscountRates: draft.rates,
        onlyDefinedDiscounts: draft.onlyDefined,
        // POS-5: politika bütün olarak yazılır; ödeme ayarları olduğu gibi gider.
        ...(policyHasPayment(data.policy) ? paymentPolicyOf(data.policy) : {}),
      },
      { onSuccess: () => setSaved(true) },
    );
  };

  const updated = data.policy.updatedByName && data.policy.updatedAt ? translate('Son değişiklik: {kisi}, {tarih}.', { kisi: data.policy.updatedByName, tarih: fmtDateTime(data.policy.updatedAt) }) : null;

  return (
    <Box component="form" onSubmit={submit} noValidate>
      <Stack spacing={3}>
        <SectionCard title={translate('Servis ücreti')} subtitle={translate('Adisyona eklenen servis ücreti. Satış ekranında kaldırılması bir indirim gibi sebep ister ve onay kurallarına tabidir.') + (updated ? ` ${updated}` : '')}>
          <Stack spacing={2}>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems={{ sm: 'flex-start' }}>
              <TextField
                select
                label={translate('Servis ücreti')}
                value={draft.type}
                disabled={save.isPending}
                onChange={(e) => {
                  const t = e.target.value as ServiceChargeKind;
                  // Tutar ↔ yüzde geçişinde değer anlamını yitirir.
                  set({ type: t, value: isMoney(t) && isMoney(draft.type) ? draft.value : '' });
                }}
                helperText={translate(SERVICE_CHARGE_HINT[draft.type])}
                slotProps={{ formHelperText: { id: typeHintId } }}
                sx={{ minWidth: 260, flex: 1 }}
              >
                {(Object.keys(SERVICE_CHARGE_LABEL) as ServiceChargeKind[]).map((k) => (
                  <MenuItem key={k} value={k}>
                    {translate(SERVICE_CHARGE_LABEL[k])}
                  </MenuItem>
                ))}
              </TextField>
              {draft.type !== 'NONE' && (
                <TextField
                  label={draft.type === 'PERCENT' ? translate('Oran') : draft.type === 'PER_GUEST' ? translate('Kişi başı tutar') : translate('Tutar')}
                  value={draft.value}
                  disabled={save.isPending}
                  onChange={(e) => set({ value: e.target.value })}
                  error={!!draft.value && value === null}
                  helperText={draft.type === 'PERCENT' ? translate('Ör. 10 ya da 12,5') : translate('KDV dahil, ör. 25 ya da 17,50')}
                  slotProps={{
                    htmlInput: { inputMode: 'decimal', maxLength: 12 },
                    input: draft.type === 'PERCENT' ? { startAdornment: <InputAdornment position="start">%</InputAdornment> } : { endAdornment: <InputAdornment position="end">₺</InputAdornment> },
                  }}
                  sx={{ width: { xs: '100%', sm: 200 } }}
                />
              )}
            </Stack>
            {draft.type !== 'NONE' && (
              <Box>
                <FormControlLabel
                  control={<Switch checked={draft.auto} disabled={save.isPending} onChange={(e) => set({ auto: e.target.checked })} />}
                  label={translate('Yeni adisyona kendiliğinden ekle')}
                />
                <Hint>{translate('Kapalıysa kasiyer satış ekranında "Servis ücreti ekle" ile ekler. Açıksa seçilen sipariş türlerinde adisyon açılırken eklenir.')}</Hint>
                {draft.auto && (
                  <FormGroup row aria-label={translate('Servis ücretinin eklendiği sipariş türleri')} sx={{ mt: 1 }}>
                    {ORDER_TYPES.map((o) => (
                      <FormControlLabel
                        key={o}
                        control={
                          <Checkbox
                            checked={draft.orderTypes.includes(o)}
                            disabled={save.isPending}
                            onChange={(e) => set({ orderTypes: ORDER_TYPES.filter((x) => (x === o ? e.target.checked : draft.orderTypes.includes(x))) })}
                          />
                        }
                        label={translate(ORDER_TYPE_TEXT[o])}
                      />
                    ))}
                  </FormGroup>
                )}
              </Box>
            )}
          </Stack>
        </SectionCard>

        <SectionCard title={translate('İndirim')} subtitle={translate('Personelin elle yapabileceği indirimler. Hazır indirim türleri \'İndirim türleri\' sekmesinde tanımlanır.')}>
          <Stack spacing={2.5}>
            <Box>
              <FormControlLabel
                control={<Switch checked={draft.onlyDefined} disabled={save.isPending} onChange={(e) => set({ onlyDefined: e.target.checked })} />}
                label={translate('Yalnız tanımlı indirimler')}
              />
              <Hint>{translate('Açıksa satış ekranında elle oran ya da tutar girilemez; personel yalnız tanımlı indirim türlerinden birini seçer.')}</Hint>
              {draft.onlyDefined && activeDiscounts === 0 && (
                <Alert severity="warning" sx={{ mt: 1 }}>
                  {translate('Etkin indirim türü yok: bu ayar açıkken satış ekranında indirim yapılamaz. Önce "İndirim türleri" sekmesinde bir tür ekleyin.')}
                </Alert>
              )}
            </Box>
            <Box sx={{ opacity: draft.onlyDefined ? 0.6 : 1 }}>
              <Typography sx={{ fontWeight: 600, fontSize: 14 }}>{translate('İzinli indirim oranları')}</Typography>
              <Hint id={rateHintId}>
                {draft.onlyDefined
                  ? translate('Elle indirim kapalıyken bu oranlar kullanılmaz.')
                  : translate('Satış ekranında hızlı seçilen yüzdeler. Liste doluysa elle yüzde indirim yalnız bu oranlarla yapılır; boşsa her oran girilebilir.')}
              </Hint>
              <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap sx={{ mt: 1 }} component="ul" aria-label={translate('İzinli indirim oranları')} style={{ listStyle: 'none', padding: 0, margin: '8px 0 0' }}>
                {draft.rates.length === 0 ? (
                  <Typography component="li" sx={{ fontSize: 13, color: ds.ink3 }}>
                    {translate('Oran sınırı yok.')}
                  </Typography>
                ) : (
                  draft.rates.map((r) => (
                    <Box
                      key={r}
                      component="li"
                      sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.25, pl: 1.25, pr: 0.25, height: 32, borderRadius: '6px', border: `1px solid ${ds.line2}`, fontSize: 13.5, fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}
                    >
                      %{r}
                      <IconButton size="small" aria-label={translate('%{oran} oranını kaldır', { oran: r })} disabled={save.isPending} onClick={() => set({ rates: draft.rates.filter((x) => x !== r) })}>
                        <CloseIcon sx={{ fontSize: 16 }} />
                      </IconButton>
                    </Box>
                  ))
                )}
              </Stack>
              <Stack direction="row" spacing={1} alignItems="flex-start" sx={{ mt: 1.5 }}>
                <TextField
                  size="small"
                  label={translate('Oran ekle')}
                  value={rateText}
                  disabled={save.isPending}
                  onChange={(e) => {
                    setRateText(e.target.value.replace(/[^\d]/g, '').slice(0, 3));
                    setRateProblem(null);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      addRate();
                    }
                  }}
                  error={!!rateProblem}
                  helperText={rateProblem ?? ' '}
                  slotProps={{ htmlInput: { inputMode: 'numeric', 'aria-describedby': rateHintId }, input: { startAdornment: <InputAdornment position="start">%</InputAdornment> } }}
                  sx={{ width: 140 }}
                />
                <Button variant="outlined" onClick={addRate} disabled={!rateText || save.isPending} sx={{ mt: '2px' }}>
                  {translate('Ekle')}
                </Button>
              </Stack>
            </Box>
          </Stack>
        </SectionCard>
      </Stack>
      <ErrorAlert error={save.error} />
      <SaveBar dirty={dirty} problem={problem} busy={save.isPending} saved={saved} label={translate('Kaydet')} onReset={() => setDraft(base)} />
    </Box>
  );
}

// ---- Onay kuralları ----

interface RuleDraft {
  /** Şube kapsamında: şubeye özel kural var mı (yoksa işletme kuralı geçerli). İşletme kapsamında hep true. */
  own: boolean;
  enabled: boolean;
  threshold: string;
}

/** Eşik metni → kuruş; boş 0, geçersizse null. */
const thresholdOf = (text: string): number | null => (text.trim() === '' ? 0 : kurusOf(text));

/** Kural kapsamı adreste (`?kapsam=<şube>`); boş = işletme geneli. */
function RulesTab({ data, onDirtyChange, guard }: { data: OpsAdmin; onDirtyChange(d: boolean): void; guard(run: () => void): void }) {
  const [params, setParams] = useSearchParams();
  const branches = data.branches ?? [];
  const raw = params.get('kapsam') ?? '';
  const branchId = branches.some((b) => b.id === raw) ? raw : '';
  const setScope = (id: string) =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (id) next.set('kapsam', id);
        else next.delete('kapsam');
        return next;
      },
      { replace: true },
    );
  const ownCount = (id: string) => (data.branchRules ?? []).filter((r) => r.branchId === id).length;
  return (
    <Stack spacing={2}>
      {branches.length > 0 && (
        <TextField
          select
          label={translate('Kural kapsamı')}
          value={branchId}
          onChange={(e) => guard(() => setScope(e.target.value))}
          helperText={translate('Şubeye özel kural, o işlem için işletme kuralının yerine geçer. Şube kuralı yoksa şube işletme kuralını kullanır.')}
          sx={{ maxWidth: 420 }}
        >
          <MenuItem value="">{translate('İşletme geneli')}</MenuItem>
          {branches.map((b) => (
            <MenuItem key={b.id} value={b.id}>
              {b.name}
              {ownCount(b.id) ? translate(' · {adet} özel kural', { adet: ownCount(b.id) }) : translate(' · işletme kuralını kullanıyor')}
              {b.approverCount === 0 ? translate(' · onaycı yok') : ''}
            </MenuItem>
          ))}
        </TextField>
      )}
      <RulesForm key={branchId || 'business'} data={data} branchId={branchId} onDirtyChange={onDirtyChange} />
    </Stack>
  );
}

function ruleBase(data: OpsAdmin, branchId: string): Record<string, RuleDraft> {
  return Object.fromEntries(
    data.rules.map((r) => {
      const own = branchId ? (data.branchRules ?? []).find((b) => b.branchId === branchId && b.action === r.action) : undefined;
      const src = own ?? r;
      return [r.action, { own: !branchId || !!own, enabled: src.enabled, threshold: src.threshold ? kurusInput(src.threshold) : '' }];
    }),
  ) as Record<string, RuleDraft>;
}

function RulesForm({ data, branchId, onDirtyChange }: { data: OpsAdmin; branchId: string; onDirtyChange(d: boolean): void }) {
  const ds = useDs();
  const base = ruleBase(data, branchId);
  const [draft, setDraft] = useState<Record<string, RuleDraft>>(base);
  /** İade kuralı onaycıya da uygulansın (yalnız işletme kapsamında; eski sunucuda yok). */
  const second = branchId ? undefined : data.refundSecondApproval;
  const [secondOn, setSecondOn] = useState(second?.enabled);
  /** Alınmış ödemeyi silmek de aynı sınırda onay istesin. */
  const voids = branchId ? undefined : data.paymentVoidApproval;
  const [voidsOn, setVoidsOn] = useState(voids?.enabled);
  const [saved, setSaved] = useState(false);
  const save = useAccountMutation((api, body: object) => api.put('/pos/ops/rules', body), POS_OPS_INVALIDATE);
  const branch = (data.branches ?? []).find((b) => b.id === branchId);
  const key = (d: Record<string, RuleDraft>) =>
    JSON.stringify(data.rules.map((r) => [d[r.action]?.own, d[r.action]?.own ? [d[r.action]?.enabled ?? false, thresholdOf(d[r.action]?.threshold ?? '') ?? `?${d[r.action]?.threshold}`] : null]));
  const secondDirty = secondOn !== second?.enabled;
  const voidsDirty = voidsOn !== voids?.enabled;
  const dirty = secondDirty || voidsDirty || key(draft) !== key(base);
  useReportDirty(dirty, onDirtyChange);
  const bad = data.rules.filter((r) => draft[r.action].own && thresholdOf(draft[r.action]?.threshold ?? '') === null);
  const problem = bad.length ? translate('{etiket} eşiğini TL olarak yazın (ör. 250 ya da 99,90; boş = her zaman).', { etiket: bad[0].label }) : null;
  const set = (action: string, patch: Partial<RuleDraft>) => {
    setSaved(false);
    save.reset();
    setDraft((d) => ({ ...d, [action]: { ...d[action], ...patch } }));
  };
  /** Kuralın şu an geçerli değeri (şube kuralı yoksa işletme kuralı). */
  const effective = (r: OpsAdmin['rules'][number]) => {
    const d = draft[r.action];
    return d.own ? { enabled: d.enabled, threshold: thresholdOf(d.threshold) } : { enabled: r.enabled, threshold: r.threshold };
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!dirty || problem) return;
    const rules = data.rules.map((r) => {
      const d = draft[r.action];
      if (branchId && !d.own) return { action: r.action, inherit: true };
      return { action: r.action, enabled: d.enabled, threshold: thresholdOf(d.threshold)! };
    });
    save.mutate({ businessId: data.business.id, ...(branchId ? { branchId } : {}), rules, ...(secondDirty ? { refundSecondApproval: secondOn } : {}), ...(voidsDirty ? { paymentVoidApproval: voidsOn } : {}) }, { onSuccess: () => setSaved(true) });
  };
  const required = approverRequired(save.error);
  const noApprover = branchId ? branch?.approverCount === 0 : data.approverCount === 0;
  const scopeName = branchId ? (branch?.name ?? translate('Bu şube')) : translate('İşletme geneli');
  const previewRules = problem
    ? null
    : data.rules.map((r) => {
        const e = effective(r);
        return { action: r.action, enabled: e.enabled, threshold: e.threshold ?? 0 };
      });

  return (
    <Box component="form" onSubmit={submit} noValidate aria-label={translate('Onay kuralları formu')}>
      <SectionCard
        title={branchId ? translate('Onay kuralları: {scopeName}', { scopeName }) : translate('Onay kuralları')}
        subtitle={translate('Açık kuraldaki işlem, tutarı eşik ve üstündeyse yerinde yöneticinin PIN\'iyle onaylanmadan yapılamaz. Eşik 0 ya da boşsa işlem her zaman onay ister.')}
      >
        <Alert severity="info" icon={false} sx={{ mb: 2 }}>
          <Typography sx={{ fontSize: 13.5 }}>
            {translate('Onayı satış ekranında, yanındaki yönetici kendi PIN\'ini girerek ya da uzaktan verir. "İşlemleri onaylama" yetkisi olan roller (onaycılar) kurallardan ve rol limitlerinden muaftır; "Müdürün iadesi de onay istesin" açıksa iade kuralı onlara da uygulanır. Yetkisi olmayan kişi de işlemi yapabilir ama her seferinde onay gerekir.')}
          </Typography>
          <Typography sx={{ fontSize: 13.5, mt: 0.75 }}>
            {withPart(translate('Eşik kapsam içindeki herkes için aynıdır; roller arasında fark koymak için aşağıdaki {baglanti} kullanın.', { baglanti: PART }), (
              <Box component="a" href="#rol-limitleri" sx={{ color: ds.accent }}>
                {translate('rol limitlerini')}
              </Box>
            ))}
          </Typography>
        </Alert>
        {noApprover && (
          <Alert severity="warning" sx={{ mb: 2 }}>
            {branchId ? translate('{sube} şubesinde onay verebilecek kimse yok: satış ekranı PIN\'i ve "İşlemleri onaylama" yetkisi olan bir kişi gerekir. Bu durumda açık kural kaydedilemez.', { sube: scopeName }) : translate('Bu işletmede onay verebilecek kimse yok: satış ekranı PIN\'i ve "İşlemleri onaylama" yetkisi olan bir kişi gerekir. Bu durumda açık kural kaydedilemez.')}{' '}
            <Box component={RouterLink} to={POS_PATHS.terminals} sx={{ color: 'inherit', fontWeight: 600 }}>
              {translate('PIN tanımlamak için Terminaller ve PIN\'ler')}
            </Box>
          </Alert>
        )}
        <Stack component="ul" aria-label={translate('Onay kuralları')} divider={<Box component="li" aria-hidden sx={{ borderTop: `1px solid ${ds.line}`, listStyle: 'none' }} />} sx={{ listStyle: 'none', p: 0, m: 0, border: `1px solid ${ds.line}`, borderRadius: 3 }}>
          {data.rules.map((r) => {
            const d = draft[r.action];
            const t = thresholdOf(d.threshold);
            const blocked = !!required?.actions.includes(r.action);
            const overrides = !branchId ? (data.branchRules ?? []).filter((b) => b.action === r.action) : [];
            return (
              <Stack
                key={r.action}
                component="li"
                aria-label={r.label}
                direction={{ xs: 'column', sm: 'row' }}
                spacing={1.5}
                justifyContent="space-between"
                alignItems={{ sm: 'center' }}
                sx={{ px: 2, py: 1.5, bgcolor: blocked ? ds.critSoft : undefined }}
              >
                <Box sx={{ minWidth: 0, flex: 1 }}>
                  {d.own ? (
                    <FormControlLabel
                      control={<Switch checked={d.enabled} disabled={save.isPending} onChange={(e) => set(r.action, { enabled: e.target.checked })} />}
                      label={<Typography sx={{ fontWeight: 600, fontSize: 14 }}>{r.label}</Typography>}
                      sx={{ mr: 0 }}
                    />
                  ) : (
                    <Typography sx={{ fontWeight: 600, fontSize: 14, minHeight: 38, display: 'flex', alignItems: 'center' }}>{r.label}</Typography>
                  )}
                  <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap sx={{ pl: { xs: 0, sm: d.own ? 6.5 : 0 } }}>
                    <Typography sx={{ fontSize: 12.5, color: ds.ink3 }}>
                      {d.own
                        ? d.enabled
                          ? t === null
                            ? translate('Eşik geçersiz')
                            : thresholdText(t)
                          : translate('Kural kapalı')
                        : translate('İşletme kuralını kullanıyor: {kural}', { kural: r.enabled ? thresholdText(r.threshold) : translate('kural kapalı') })}
                      {OPS_PERMISSION_TEXT[r.permission] ? translate(' · {yetki} olmayan her zaman onay ister', { yetki: translate(OPS_PERMISSION_TEXT[r.permission]) }) : ''}
                    </Typography>
                    {/* POS-5 geldi: ödeme silme ve iade kuralları artık etkin; eski sunucunun "POS-5" notu gösterilmez. */}
                    {r.laterStage && r.laterStage !== 'POS-5' && <StatusBadge status="info" label={translate('Ödeme aşamasıyla ({asama}) etkin olur', { asama: r.laterStage })} />}
                    {branchId && d.own && <StatusBadge status="behind" label={translate('Şubeye özel')} />}
                  </Stack>
                  {overrides.length > 0 && (
                    <Typography sx={{ fontSize: 12.5, color: ds.ink2, mt: 0.25 }}>
                      {translate('Şube kuralı: {kurallar}', { kurallar: overrides.map((o) => `${o.branchName ?? translate('şube')} (${o.enabled ? thresholdText(o.threshold).toLocaleLowerCase('tr') : translate('kapalı')})`).join('; ') })}
                    </Typography>
                  )}
                  {r.action === 'REFUND' && second && d.enabled && (
                    <PolicySwitch
                      label={translate('Müdürün iadesi de onay istesin')}
                      hint={second.canTurnOff ? translate('Onayı başka bir yetkili verir. Hesap sahibi onay beklemez.') : translate('Onayı başka bir yetkili verir. Bu ayarı yalnız hesap sahibi kapatabilir.')}
                      checked={!!secondOn}
                      disabled={save.isPending || (second.enabled && !second.canTurnOff)}
                      onChange={(v) => { setSaved(false); save.reset(); setSecondOn(v); }}
                    />
                  )}
                  {r.action === 'REFUND' && voids && d.enabled && (
                    <PolicySwitch
                      label={translate('Müdür alınmış ödemeyi silerken de onay istensin')}
                      hint={voids.canTurnOff ? translate('Kapanmış satışın ödemesi ya da 15 dakikadan eski bir ödeme silinirken iadedeki eşik geçerlidir. Hesap sahibi onay beklemez.') : translate('Kapanmış satışın ödemesi ya da 15 dakikadan eski bir ödeme silinirken iadedeki eşik geçerlidir. Bu ayarı yalnız hesap sahibi kapatabilir.')}
                      checked={!!voidsOn}
                      disabled={save.isPending || (voids.enabled && !voids.canTurnOff)}
                      onChange={(v) => { setSaved(false); save.reset(); setVoidsOn(v); }}
                    />
                  )}
                </Box>
                <Stack direction="row" spacing={1} alignItems="center" sx={{ flexShrink: 0 }} flexWrap="wrap" useFlexGap>
                  {d.own && (
                    <TextField
                      size="small"
                      label={translate('Eşik')}
                      value={d.threshold}
                      disabled={save.isPending || !d.enabled}
                      onChange={(e) => set(r.action, { threshold: e.target.value })}
                      error={t === null}
                      placeholder="0"
                      slotProps={{ htmlInput: { inputMode: 'decimal', maxLength: 12, 'aria-label': translate('{etiket} eşiği', { etiket: r.label }) }, input: { endAdornment: <InputAdornment position="end">₺</InputAdornment> } }}
                      sx={{ width: { xs: '100%', sm: 160 } }}
                    />
                  )}
                  {branchId &&
                    (d.own ? (
                      <Button onClick={() => set(r.action, { own: false, enabled: r.enabled, threshold: r.threshold ? kurusInput(r.threshold) : '' })} disabled={save.isPending} sx={{ minHeight: 44, whiteSpace: 'nowrap' }} aria-label={translate('{etiket}: işletme kuralına dön', { etiket: r.label })}>
                        {translate('İşletme kuralına dön')}
                      </Button>
                    ) : (
                      <Button variant="outlined" onClick={() => set(r.action, { own: true })} disabled={save.isPending} sx={{ minHeight: 44, whiteSpace: 'nowrap' }} aria-label={translate('{etiket}: şubeye özel kural', { etiket: r.label })}>
                        {translate('Şubeye özel kural')}
                      </Button>
                    ))}
                </Stack>
              </Stack>
            );
          })}
        </Stack>
      </SectionCard>
      {required ? (
        <Alert severity="error" role="alert" sx={{ mt: 2 }}>
          <Typography sx={{ fontWeight: 600, fontSize: 14 }}>{translate('Bu kapsamda onay verebilecek, PIN\'i olan kimse yok; kurallar kaydedilmedi.')}</Typography>
          <Typography sx={{ fontSize: 13.5, mt: 0.5 }}>
            {withPart(translate('Etkilenen işlemler: {islemler}. Bu işlemlerin kuralını kapatın ya da bir yöneticiye "İşlemleri onaylama" yetkisi ve satış ekranı PIN\'i tanımlayın ({sayfa}).', { islemler: required.actions.map((a) => data.rules.find((r) => r.action === a)?.label ?? a).join(', '), sayfa: PART }), (
              <Box component={RouterLink} to={POS_PATHS.terminals} sx={{ color: 'inherit', fontWeight: 600 }}>
                {translate('Terminaller ve PIN\'ler')}
              </Box>
            ))}
          </Typography>
        </Alert>
      ) : (
        <ErrorAlert error={save.error} />
      )}
      <RulesPreview businessId={data.business.id} branchId={branchId || undefined} rules={previewRules} labels={Object.fromEntries(data.rules.map((r) => [r.action, r.label]))} busy={save.isPending} onThreshold={(action, threshold) => set(action, { own: true, enabled: true, threshold: kurusInput(threshold) })} />
      <SaveBar dirty={dirty} problem={problem} busy={save.isPending} saved={saved} label={translate('Kuralları kaydet')} onReset={() => { setDraft(base); setSecondOn(second?.enabled); setVoidsOn(voids?.enabled); }} />
    </Box>
  );
}

/** 422 APPROVER_REQUIRED yanıtı (yoksa null). */
function approverRequired(err: unknown): ApproverRequired | null {
  if (!(err instanceof ApiError) || err.code !== 'APPROVER_REQUIRED') return null;
  const d = (err.details ?? {}) as Partial<ApproverRequired>;
  return { code: 'APPROVER_REQUIRED', actions: Array.isArray(d.actions) ? d.actions : [], branchId: d.branchId, message: err.message };
}

/**
 * "Son 30 günde kaç işlem onaya düşerdi": taslak değiştikçe (bekleyerek)
 * sunucuya sorulur; mevcut kurallarla yan yana.
 */
function RulesPreview({ businessId, branchId, rules, labels, busy, onThreshold }: { busy: boolean; onThreshold(action: string, threshold: number): void; businessId: string; branchId?: string; rules: { action: string; enabled: boolean; threshold: number }[] | null; labels: Record<string, string> }) {
  const ds = useDs();
  const { api, accountId } = useSession();
  const body = rules ? JSON.stringify({ businessId, ...(branchId ? { branchId } : {}), rules }) : null;
  const settled = useDebounced(body, 600);
  const q = useQuery({
    queryKey: ['pos-ops-preview', accountId, settled],
    queryFn: () => api.post<RulesPreviewData>('/pos/ops/rules/preview', JSON.parse(settled!)),
    enabled: !!accountId && !!settled,
    placeholderData: (prev) => prev,
    staleTime: 60_000,
  });
  const p = q.data;
  const shown = p ? p.actions.filter((a) => a.current.count || a.proposed.count) : [];
  const waiting = body !== settled || q.isFetching;
  const signed = (n: number, money = false) => (n === 0 ? (money ? fmtMoney(0) : '0') : `${n > 0 ? signMark('+') : signMark('−')}${money ? fmtMoney(Math.abs(n)) : fmtNumber(Math.abs(n))}`);
  return (
    <>
    {!!p?.asked?.length && <AskedRules asked={p.asked} labels={labels} rules={rules} busy={busy} onThreshold={onThreshold} />}
    <SectionCard
      title={translate('Son 30 günde kaç işlem onaya düşerdi')}
      subtitle={translate('Kuralları değiştirdikçe güncellenir: şu anki kurallarla ve bu taslakla son 30 günün işlemlerinden kaçı onay isterdi.')}
    >
      <Box aria-live="polite" aria-busy={waiting}>
        {!rules ? (
          <Typography sx={{ fontSize: 13.5, color: ds.ink3 }}>{translate('Önizleme için eşikleri geçerli girin.')}</Typography>
        ) : q.isError ? (
          <ErrorAlert error={q.error} onRetry={() => void q.refetch()} />
        ) : !p ? (
          <Loading label={translate('Önizleme hesaplanıyor')} rows={2} />
        ) : (
          <Stack spacing={1.5}>
            {p.truncated && <Alert severity="warning">{translate('Çok işlem var; önizleme en yeni 50.000 işlemden hesaplandı.')}</Alert>}
            {shown.length === 0 ? (
              <Typography sx={{ fontSize: 13.5 }}>{translate('Son 30 günde bu kurallara takılacak işlem yok.')}</Typography>
            ) : (
              <Box component="ul" aria-label={translate('Önizleme')} sx={{ listStyle: 'none', p: 0, m: 0, display: 'grid', gap: 1, gridTemplateColumns: { xs: '1fr', md: 'repeat(2, minmax(0, 1fr))' } }}>
                {shown.map((a) => (
                  <Card key={a.action} component="li" variant="outlined" aria-label={labels[a.action] ?? a.label} sx={{ p: 1.5 }}>
                    <Stack direction="row" justifyContent="space-between" alignItems="baseline" spacing={1}>
                      <Typography fontWeight={700}>{labels[a.action] ?? a.label}</Typography>
                      <StatusBadge status={a.delta.count > 0 ? 'behind' : a.delta.count < 0 ? 'ahead' : 'info'} label={translate('Fark {signed} · {signed2}', { signed: signed(a.delta.count), signed2: signed(a.delta.amount, true) })} />
                    </Stack>
                    <Box component="dl" sx={{ m: 0, mt: 0.75, display: 'grid', gridTemplateColumns: 'auto 1fr', columnGap: 1.5, rowGap: 0.25, fontSize: 13.5 }}>
                      <Box component="dt" sx={{ color: 'text.secondary' }}>
                        {translate('Şu an')}
                      </Box>
                      <Box component="dd" sx={{ m: 0, fontVariantNumeric: 'tabular-nums' }}>
                        {translate('{adet} işlem · {tutar}', { adet: fmtNumber(a.current.count), tutar: fmtMoney(a.current.amount) })}
                      </Box>
                      <Box component="dt" sx={{ color: 'text.secondary' }}>
                        {translate('Yeni kuralla')}
                      </Box>
                      <Box component="dd" sx={{ m: 0, fontVariantNumeric: 'tabular-nums', fontWeight: 600 }}>
                        {translate('{adet} işlem · {tutar}', { adet: fmtNumber(a.proposed.count), tutar: fmtMoney(a.proposed.amount) })}
                        {a.proposed.count ? translate(' (günde {adet})', { adet: fmtNumber(a.proposed.perDay, 1) }) : ''}
                      </Box>
                    </Box>
                    {a.proposed.topStaff.length > 0 && (
                      <Typography sx={{ fontSize: 12.5, color: ds.ink2, mt: 0.5 }}>
                        {translate('En çok düşen: {kisiler}', { kisiler: a.proposed.topStaff.map((s) => `${s.name} (${fmtNumber(s.count)})`).join(', ') })}
                      </Typography>
                    )}
                  </Card>
                ))}
              </Box>
            )}
            <Typography sx={{ fontSize: 12.5, color: ds.ink3 }}>
              {translate('Yalnız kural tartılır: yetkisi olmadığı ya da rol limitini aştığı için zaten onay isteyen işlemler bu sayıya ayrıca eklenmez. Onaycıların kendi işlemleri kurallardan muaf olduğu için sayılmadı')}
              {p.approverEventsExcluded ? translate(' ({adet} işlem)', { adet: fmtNumber(p.approverEventsExcluded) }) : ''}{translate('. Saat dilimi: {dilim}.', { dilim: p.timezone })}
            </Typography>
          </Stack>
        )}
      </Box>
    </SectionCard>
    </>
  );
}

// ---- Rol limitleri ----

type LimitDraft = Record<keyof RoleLimitValues, string>;

const UNIT_ADORN = { percent: '%', money: '₺', count: 'adet' } as const;

function limitInput(unit: 'percent' | 'money' | 'count', v: number | null): string {
  if (v === null) return '';
  return unit === 'money' ? kurusInput(v) : String(v);
}

/** Alan metni → değer; boş null (sınırsız); geçersizse undefined. */
function limitValue(unit: 'percent' | 'money' | 'count', text: string): number | null | undefined {
  if (text.trim() === '') return null;
  if (unit === 'money') return kurusOf(text) ?? undefined;
  if (unit === 'percent') return wholePercentOf(text) ?? undefined;
  const t = text.trim();
  return /^\d{1,5}$/.test(t) && Number(t) <= 10_000 ? Number(t) : undefined;
}

function LimitsTab({ data, onDirtyChange }: { data: OpsAdmin; onDirtyChange(d: boolean): void }) {
  const ds = useDs();
  // Altı alanlı tablo lg altında sığmıyordu (son sütunlar kesiliyordu): kart görünümü.
  const narrow = useMediaQuery((t: Theme) => t.breakpoints.down('lg'));
  const editable = data.limits.filter((l) => !l.approver);
  const base = Object.fromEntries(editable.map((l) => [l.roleId, Object.fromEntries(LIMIT_FIELDS.map((f) => [f.key, limitInput(f.unit, l[f.key])])) as LimitDraft]));
  const [draft, setDraft] = useState<Record<string, LimitDraft>>(base);
  const [saved, setSaved] = useState(false);
  const save = useAccountMutation((api, body: object) => api.put('/pos/ops/limits', body), POS_OPS_INVALIDATE);
  const key = (d: Record<string, LimitDraft>) => JSON.stringify(editable.map((l) => LIMIT_FIELDS.map((f) => limitValue(f.unit, d[l.roleId]?.[f.key] ?? '') ?? `?${d[l.roleId]?.[f.key]}`)));
  const dirty = key(draft) !== key(base);
  useReportDirty(dirty, onDirtyChange);
  let problem: string | null = null;
  for (const l of editable) {
    const f = LIMIT_FIELDS.find((x) => limitValue(x.unit, draft[l.roleId][x.key]) === undefined);
    if (f) {
      problem = translate('{rol}: {alan} geçersiz ({bicim}; boş = sınırsız).', { rol: l.roleName, alan: translate(f.label), bicim: f.unit === 'money' ? translate('TL, ör. 250') : f.unit === 'percent' ? translate('0-100 arası tam sayı') : translate('tam sayı') });
      break;
    }
  }
  const set = (roleId: string, k: keyof RoleLimitValues, v: string) => {
    setSaved(false);
    setDraft((d) => ({ ...d, [roleId]: { ...d[roleId], [k]: v } }));
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!dirty || problem) return;
    save.mutate(
      {
        businessId: data.business.id,
        limits: editable.map((l) => ({ roleId: l.roleId, ...Object.fromEntries(LIMIT_FIELDS.map((f) => [f.key, limitValue(f.unit, draft[l.roleId][f.key]) ?? null])) })),
      },
      { onSuccess: () => setSaved(true) },
    );
  };

  const field = (roleId: string, roleName: string, f: (typeof LIMIT_FIELDS)[number], withLabel: boolean) => {
    const text = draft[roleId][f.key];
    const bad = limitValue(f.unit, text) === undefined;
    return (
      <TextField
        size="small"
        label={withLabel ? translate(f.label) : undefined}
        value={text}
        placeholder={translate('Sınırsız')}
        disabled={save.isPending}
        error={bad}
        onChange={(e) => set(roleId, f.key, e.target.value)}
        slotProps={{
          htmlInput: { inputMode: f.unit === 'money' ? 'decimal' : 'numeric', maxLength: 12, 'aria-label': `${roleName}: ${f.label}` },
          input: { endAdornment: <InputAdornment position="end">{UNIT_ADORN[f.unit]}</InputAdornment> },
        }}
        sx={{ width: withLabel ? '100%' : 130 }}
      />
    );
  };

  return (
    <Box component="form" onSubmit={submit} noValidate>
      <SectionCard
        title={translate('Rol limitleri')}
        subtitle={translate('Her rol için ayrı sınır: sınırı aşan işlem yerinde yöneticinin onayını ister. Boş alan sınır yok demektir. Günlük sınırlar kişi başına, o günün işlemleriyle sayılır.')}
      >
        {data.limits.length === 0 ? (
          <EmptyState
            title={translate('Satış yapan rol yok')}
            text={translate('Limit, satış ekranında satış yapma izni olan rollere konur. Rollere bu izni Roller sayfasından verin.')}
            action={
              <Button component={RouterLink} to="/panel/roller" variant="outlined">
                {translate('Rollere git')}
              </Button>
            }
          />
        ) : narrow ? (
          <Stack component="ul" spacing={1.5} aria-label={translate('Rol limitleri')} sx={{ listStyle: 'none', p: 0, m: 0 }}>
            {data.limits.map((l) => (
              <Card key={l.roleId} component="li" variant="outlined" aria-label={l.roleName} sx={{ p: 1.5 }}>
                <Typography fontWeight={700} sx={{ mb: 1 }}>
                  {l.roleName}
                </Typography>
                {l.approver ? (
                  <ApproverNote />
                ) : (
                  <Stack spacing={1.5}>
                    {LIMIT_FIELDS.map((f) => (
                      <Box key={f.key}>
                        {field(l.roleId, l.roleName, f, true)}
                        <Hint>{f.hint}</Hint>
                      </Box>
                    ))}
                  </Stack>
                )}
              </Card>
            ))}
          </Stack>
        ) : (
          <TableContainer sx={{ border: `1px solid ${ds.line}`, borderRadius: 3 }}>
            <Table size="small" aria-label={translate('Rol limitleri')}>
              <TableHead>
                <TableRow>
                  <TableCell>{translate('Rol')}</TableCell>
                  {LIMIT_FIELDS.map((f) => (
                    <TableCell key={f.key} title={f.hint}>
                      {f.label}
                    </TableCell>
                  ))}
                </TableRow>
              </TableHead>
              <TableBody>
                {data.limits.map((l) => (
                  <TableRow key={l.roleId}>
                    <TableCell component="th" scope="row" sx={{ fontWeight: 600, whiteSpace: 'nowrap' }}>
                      {l.roleName}
                    </TableCell>
                    {l.approver ? (
                      <TableCell colSpan={LIMIT_FIELDS.length}>
                        <ApproverNote />
                      </TableCell>
                    ) : (
                      LIMIT_FIELDS.map((f) => <TableCell key={f.key}>{field(l.roleId, l.roleName, f, false)}</TableCell>)
                    )}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        )}
        {data.limits.length > 0 && (
          <Typography sx={{ fontSize: 12.5, color: ds.ink3, mt: 1.5 }}>
            {translate('Hesap sahibi listede yer almaz; ona limit konmaz. Onay kuralının eşiği kapsamdaki (işletme ya da şube) herkes için tektir; rol limiti ise rolden role değişir — iki kural birlikte uygulanır.')}
          </Typography>
        )}
      </SectionCard>
      <ErrorAlert error={save.error} />
      {editable.length > 0 && <SaveBar dirty={dirty} problem={problem} busy={save.isPending} saved={saved} label={translate('Limitleri kaydet')} onReset={() => setDraft(base)} />}
    </Box>
  );
}

function ApproverNote() {
  const ds = useDs();
  return (
    <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
      <StatusBadge status="ontrack" label={translate('Onaycı — limit uygulanmaz')} />
      <Typography sx={{ fontSize: 12.5, color: ds.ink3 }}>{translate('Bu rol işlemleri onaylayabildiği için kendi işlemlerinde de sınıra takılmaz.')}</Typography>
    </Stack>
  );
}

// ---- POS-5: işletme ödeme ayarları ----

/** Cari hesap, bahşiş dağıtımı, şube personel puanı ve rapor ortalaması (Kardo "Ödeme" ayarları + bizim fazlamız). */
function PaymentPolicyTab({ data, onDirtyChange }: { data: OpsAdmin; onDirtyChange(d: boolean): void }) {
  const ds = useDs();
  const base = paymentPolicyOf(data.policy);
  const [draft, setDraft] = useState<PaymentPolicy>(base);
  const [saved, setSaved] = useState(false);
  const save = useAccountMutation((api, body: object) => api.put('/pos/ops/policy', body), POS_OPS_INVALIDATE);
  const dirty = JSON.stringify(draft) !== JSON.stringify(base);
  useReportDirty(dirty, onDirtyChange);
  const distHintId = useId();
  const set = (patch: Partial<PaymentPolicy>) => {
    setSaved(false);
    setDraft((d) => ({ ...d, ...patch }));
  };
  const p = data.policy;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!dirty) return;
    // Sunucu politikayı bütün olarak alır: servis ücreti ve indirim alanları olduğu gibi gider.
    save.mutate(
      {
        businessId: data.business.id,
        serviceChargeType: p.serviceChargeType,
        serviceChargeValue: p.serviceChargeValue,
        serviceChargeAuto: p.serviceChargeAuto,
        serviceChargeOrderTypes: p.serviceChargeOrderTypes,
        allowedDiscountRates: p.allowedDiscountRates,
        onlyDefinedDiscounts: p.onlyDefinedDiscounts,
        ...draft,
      },
      { onSuccess: () => setSaved(true) },
    );
  };
  return (
    <Box component="form" onSubmit={submit} noValidate>
      <Stack spacing={3}>
        {!policyHasPayment(data.policy) && (
          <Alert severity="info">{translate('Sunucu henüz ödeme ayarlarını bildirmiyor; varsayılanlar gösteriliyor. Kaydedince işletmeye yazılır.')}</Alert>
        )}
        <SectionCard title={translate('Ödeme ayarları')} subtitle={translate('İşletmenin bütün şubelerinde geçerli. Satış ekranının ödeme davranışı (hızlı ödeme, bahşiş yüzdeleri, kendiliğinden kapanma) Ayarlar ve profiller sayfasındadır.')}>
          <Stack spacing={1.5} role="group" aria-label={translate('Ödeme ayarları')}>
            {PAYMENT_POLICY_SWITCHES.map((sw) => (
              <PolicySwitch key={sw.key} label={sw.label} hint={sw.hint} checked={draft[sw.key]} disabled={save.isPending} onChange={(v) => set({ [sw.key]: v } as Partial<PaymentPolicy>)} />
            ))}
            <Box>
              <TextField
                select
                size="small"
                label={translate('Bahşiş kime yazılır')}
                value={draft.tipDistribution}
                disabled={save.isPending}
                onChange={(e) => set({ tipDistribution: e.target.value as TipDistribution })}
                slotProps={{ htmlInput: { 'aria-describedby': distHintId } }}
                sx={{ minWidth: 240 }}
              >
                {(Object.keys(TIP_DISTRIBUTION_TEXT) as TipDistribution[]).map((k) => (
                  <MenuItem key={k} value={k}>
                    {translate(TIP_DISTRIBUTION_TEXT[k].label)}
                  </MenuItem>
                ))}
              </TextField>
              <Typography id={distHintId} sx={{ fontSize: 12.5, color: ds.ink3, mt: 0.5 }}>
                {translate(TIP_DISTRIBUTION_TEXT[draft.tipDistribution].hint)}
              </Typography>
            </Box>
          </Stack>
        </SectionCard>
        <SectionCard title={translate('Ödeme doğrulaması')} subtitle={translate('Adisyon, ödenen tutar toplamı tam tutmadan kapanmaz (0,01 ₺ eksik dahil). Bu kural kapatılamaz; tutarı hatalı adisyon oluşmaz.')}>
          <Typography sx={{ fontSize: 13, color: ds.ink2 }}>
            {translate('Ödeme silme, ödeme düzenleme, iade ve yeniden açmanın onay kuralları "Onay kuralları" sekmesinde; sebep listeleri "Sebepler" sekmesindedir.')}
          </Typography>
        </SectionCard>
      </Stack>
      <ErrorAlert error={save.error} />
      <SaveBar dirty={dirty} problem={null} busy={save.isPending} saved={saved} label={translate('Ödeme ayarlarını kaydet')} onReset={() => setDraft(base)} />
    </Box>
  );
}

function PolicySwitch({ label, hint, checked, disabled, onChange }: { label: string; hint: string; checked: boolean; disabled?: boolean; onChange(v: boolean): void }) {
  const ds = useDs();
  const hintId = useId();
  return (
    <Box>
      <FormControlLabel control={<Switch checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} slotProps={{ input: { 'aria-describedby': hintId } }} />} label={label} />
      <Typography id={hintId} sx={{ fontSize: 12.5, color: ds.ink3, pl: 6.5, mt: -0.5 }}>
        {hint}
      </Typography>
    </Box>
  );
}
