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
  Typography,
} from '@mui/material';
import { type FormEvent, type ReactNode, useEffect, useId, useState } from 'react';
import { Link as RouterLink, useSearchParams } from 'react-router-dom';

import { EmptyState, ErrorAlert, Loading, PageHeader } from '../../../components/common';
import { SectionCard, StatusBadge } from '../../../components/ui';
import { useDs } from '../../../design/ds';
import { fmtDateTime } from '../../../lib/format';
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
import { BusinessPicker, NoUnits, useNarrow, usePosBusiness } from './common';
import { useLeaveGuard } from './leaveGuard';
import { DiscountsTab, ReasonsTab } from './OpsLists';

const TABS = [
  { value: 'servis', label: 'Servis ücreti ve indirim' },
  { value: 'indirimler', label: 'İndirim türleri' },
  { value: 'sebepler', label: 'Sebepler' },
  { value: 'onay', label: 'Onay kuralları' },
  { value: 'limitler', label: 'Rol limitleri' },
  { value: 'odeme', label: 'Ödeme' },
] as const;
type TabValue = (typeof TABS)[number]['value'];

export function PosOpsRulesPage() {
  const { units, businessId, setBusinessId } = usePosBusiness();
  const ops = usePosOps(businessId);
  const [dirty, setDirty] = useState(false);
  const leave = useLeaveGuard(dirty, 'İşlem kurallarında kaydedilmemiş değişiklikler var. Çıkarsanız bu değişiklikler kaybolur.');
  const [params, setParams] = useSearchParams();
  const raw = params.get('sekme');
  const tab: TabValue = TABS.some((t) => t.value === raw) ? (raw as TabValue) : 'servis';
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
        title="İşlem kuralları"
        subtitle="İkram, iptal, zayi, indirim, fiyat değişikliği ve ödeme işlemlerinin sebepleri, hangi işlemin yönetici onayı istediği, her rolün sınırları ve işletmenin ödeme ayarları (cari hesap, bahşiş). Kurallar işletmenin bütün terminallerinde geçerlidir."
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
            <Loading label="İşlem kuralları yükleniyor" />
          ) : (
            <>
              <Tabs
                value={tab}
                onChange={(_, v: TabValue) => leave.guard(() => setTab(v))}
                aria-label="İşlem kuralı bölümleri"
                variant="scrollable"
                allowScrollButtonsMobile
                sx={{ mb: 2, borderBottom: 1, borderColor: 'divider' }}
              >
                {TABS.map((t) => (
                  <Tab key={t.value} value={t.value} label={t.label} id={`pos-ops-tab-${t.value}`} aria-controls={`pos-ops-panel-${t.value}`} />
                ))}
              </Tabs>
              <Box role="tabpanel" id={`pos-ops-panel-${tab}`} aria-labelledby={`pos-ops-tab-${tab}`}>
                {tab === 'servis' && <PolicyTab key={data.business.id} data={data} onDirtyChange={setDirty} />}
                {tab === 'indirimler' && <DiscountsTab data={data} />}
                {tab === 'sebepler' && <ReasonsTab data={data} />}
                {tab === 'onay' && <RulesTab key={data.business.id} data={data} onDirtyChange={setDirty} />}
                {tab === 'limitler' && <LimitsTab key={data.business.id} data={data} onDirtyChange={setDirty} />}
                {tab === 'odeme' && <PaymentPolicyTab key={data.business.id} data={data} onDirtyChange={setDirty} />}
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
          Kaydedildi. Terminaller birkaç saniye içinde yeni kuralı alır.
        </Typography>
      )}
      {dirty && <StatusBadge status="behind" label="Kaydedilmemiş değişiklik var" />}
      {dirty && problem && (
        <Typography role="alert" sx={{ fontSize: 13, color: ds.crit }}>
          {problem}
        </Typography>
      )}
      <Button disabled={!dirty || busy} onClick={onReset}>
        Vazgeç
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
        ? 'Servis ücreti yüzdesini yazın (ör. 10 ya da 12,5; en çok 100).'
        : 'Servis ücreti tutarını TL olarak yazın (ör. 25 ya da 17,50).'
      : draft.type !== 'NONE' && draft.auto && draft.orderTypes.length === 0
        ? 'Otomatik eklenecek en az bir sipariş türü seçin.'
        : null;
  const activeDiscounts = data.discounts.filter((d) => !d.archived).length;

  const addRate = () => {
    const v = wholePercentOf(rateText, 1);
    if (v === null) return setRateProblem('1 ile 100 arasında tam sayı yazın.');
    if (draft.rates.includes(v)) return setRateProblem(`%${v} zaten listede.`);
    if (draft.rates.length >= 20) return setRateProblem('En çok 20 oran tanımlanabilir.');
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

  const updated = data.policy.updatedByName && data.policy.updatedAt ? `Son değişiklik: ${data.policy.updatedByName}, ${fmtDateTime(data.policy.updatedAt)}.` : null;

  return (
    <Box component="form" onSubmit={submit} noValidate>
      <Stack spacing={3}>
        <SectionCard title="Servis ücreti" subtitle={`Adisyona eklenen servis ücreti. Satış ekranında kaldırılması bir indirim gibi sebep ister ve onay kurallarına tabidir.${updated ? ` ${updated}` : ''}`}>
          <Stack spacing={2}>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems={{ sm: 'flex-start' }}>
              <TextField
                select
                label="Servis ücreti"
                value={draft.type}
                disabled={save.isPending}
                onChange={(e) => {
                  const t = e.target.value as ServiceChargeKind;
                  // Tutar ↔ yüzde geçişinde değer anlamını yitirir.
                  set({ type: t, value: isMoney(t) && isMoney(draft.type) ? draft.value : '' });
                }}
                helperText={SERVICE_CHARGE_HINT[draft.type]}
                slotProps={{ formHelperText: { id: typeHintId } }}
                sx={{ minWidth: 260, flex: 1 }}
              >
                {(Object.keys(SERVICE_CHARGE_LABEL) as ServiceChargeKind[]).map((k) => (
                  <MenuItem key={k} value={k}>
                    {SERVICE_CHARGE_LABEL[k]}
                  </MenuItem>
                ))}
              </TextField>
              {draft.type !== 'NONE' && (
                <TextField
                  label={draft.type === 'PERCENT' ? 'Oran' : draft.type === 'PER_GUEST' ? 'Kişi başı tutar' : 'Tutar'}
                  value={draft.value}
                  disabled={save.isPending}
                  onChange={(e) => set({ value: e.target.value })}
                  error={!!draft.value && value === null}
                  helperText={draft.type === 'PERCENT' ? 'Ör. 10 ya da 12,5' : 'KDV dahil, ör. 25 ya da 17,50'}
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
                  label="Yeni adisyona kendiliğinden ekle"
                />
                <Hint>Kapalıysa kasiyer satış ekranında "Servis ücreti ekle" ile ekler. Açıksa seçilen sipariş türlerinde adisyon açılırken eklenir.</Hint>
                {draft.auto && (
                  <FormGroup row aria-label="Servis ücretinin eklendiği sipariş türleri" sx={{ mt: 1 }}>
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
                        label={ORDER_TYPE_TEXT[o]}
                      />
                    ))}
                  </FormGroup>
                )}
              </Box>
            )}
          </Stack>
        </SectionCard>

        <SectionCard title="İndirim" subtitle="Personelin elle yapabileceği indirimler. Hazır indirim türleri 'İndirim türleri' sekmesinde tanımlanır.">
          <Stack spacing={2.5}>
            <Box>
              <FormControlLabel
                control={<Switch checked={draft.onlyDefined} disabled={save.isPending} onChange={(e) => set({ onlyDefined: e.target.checked })} />}
                label="Yalnız tanımlı indirimler"
              />
              <Hint>Açıksa satış ekranında elle oran ya da tutar girilemez; personel yalnız tanımlı indirim türlerinden birini seçer.</Hint>
              {draft.onlyDefined && activeDiscounts === 0 && (
                <Alert severity="warning" sx={{ mt: 1 }}>
                  Etkin indirim türü yok: bu ayar açıkken satış ekranında indirim yapılamaz. Önce "İndirim türleri" sekmesinde bir tür ekleyin.
                </Alert>
              )}
            </Box>
            <Box sx={{ opacity: draft.onlyDefined ? 0.6 : 1 }}>
              <Typography sx={{ fontWeight: 600, fontSize: 14 }}>İzinli indirim oranları</Typography>
              <Hint id={rateHintId}>
                {draft.onlyDefined
                  ? 'Elle indirim kapalıyken bu oranlar kullanılmaz.'
                  : 'Satış ekranında hızlı seçilen yüzdeler. Liste doluysa elle yüzde indirim yalnız bu oranlarla yapılır; boşsa her oran girilebilir.'}
              </Hint>
              <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap sx={{ mt: 1 }} component="ul" aria-label="İzinli indirim oranları" style={{ listStyle: 'none', padding: 0, margin: '8px 0 0' }}>
                {draft.rates.length === 0 ? (
                  <Typography component="li" sx={{ fontSize: 13, color: ds.ink3 }}>
                    Oran sınırı yok.
                  </Typography>
                ) : (
                  draft.rates.map((r) => (
                    <Box
                      key={r}
                      component="li"
                      sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.25, pl: 1.25, pr: 0.25, height: 32, borderRadius: 999, border: `1px solid ${ds.line2}`, fontSize: 13.5, fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}
                    >
                      %{r}
                      <IconButton size="small" aria-label={`%${r} oranını kaldır`} disabled={save.isPending} onClick={() => set({ rates: draft.rates.filter((x) => x !== r) })}>
                        <CloseIcon sx={{ fontSize: 16 }} />
                      </IconButton>
                    </Box>
                  ))
                )}
              </Stack>
              <Stack direction="row" spacing={1} alignItems="flex-start" sx={{ mt: 1.5 }}>
                <TextField
                  size="small"
                  label="Oran ekle"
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
                  Ekle
                </Button>
              </Stack>
            </Box>
          </Stack>
        </SectionCard>
      </Stack>
      <ErrorAlert error={save.error} />
      <SaveBar dirty={dirty} problem={problem} busy={save.isPending} saved={saved} label="Kaydet" onReset={() => setDraft(base)} />
    </Box>
  );
}

// ---- Onay kuralları ----

interface RuleDraft {
  enabled: boolean;
  threshold: string;
}

/** Eşik metni → kuruş; boş 0, geçersizse null. */
const thresholdOf = (text: string): number | null => (text.trim() === '' ? 0 : kurusOf(text));

function RulesTab({ data, onDirtyChange }: { data: OpsAdmin; onDirtyChange(d: boolean): void }) {
  const ds = useDs();
  const base = Object.fromEntries(data.rules.map((r) => [r.action, { enabled: r.enabled, threshold: r.threshold ? kurusInput(r.threshold) : '' }])) as Record<string, RuleDraft>;
  const [draft, setDraft] = useState<Record<string, RuleDraft>>(base);
  const [saved, setSaved] = useState(false);
  const save = useAccountMutation((api, body: object) => api.put('/pos/ops/rules', body), POS_OPS_INVALIDATE);
  const key = (d: Record<string, RuleDraft>) => JSON.stringify(data.rules.map((r) => [d[r.action]?.enabled ?? false, thresholdOf(d[r.action]?.threshold ?? '') ?? `?${d[r.action]?.threshold}`]));
  const dirty = key(draft) !== key(base);
  useReportDirty(dirty, onDirtyChange);
  const bad = data.rules.filter((r) => thresholdOf(draft[r.action]?.threshold ?? '') === null);
  const problem = bad.length ? `${bad[0].label} eşiğini TL olarak yazın (ör. 250 ya da 99,90; boş = her zaman).` : null;
  const set = (action: string, patch: Partial<RuleDraft>) => {
    setSaved(false);
    setDraft((d) => ({ ...d, [action]: { ...d[action], ...patch } }));
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!dirty || problem) return;
    save.mutate(
      { businessId: data.business.id, rules: data.rules.map((r) => ({ action: r.action, enabled: draft[r.action].enabled, threshold: thresholdOf(draft[r.action].threshold)! })) },
      { onSuccess: () => setSaved(true) },
    );
  };

  return (
    <Box component="form" onSubmit={submit} noValidate>
      <SectionCard title="Onay kuralları" subtitle="Açık kuraldaki işlem, tutarı eşik ve üstündeyse yerinde yöneticinin PIN'iyle onaylanmadan yapılamaz. Eşik 0 ya da boşsa işlem her zaman onay ister.">
        <Alert severity="info" icon={false} sx={{ mb: 2 }}>
          <Typography sx={{ fontSize: 13.5 }}>
            Onay satış ekranında, yanındaki yönetici kendi PIN'ini girerek verir. Uzaktan (telefondan) onay POS-10 aşamasında gelecek. "İşlemleri onaylama" yetkisi olan roller (onaycılar) kurallardan ve rol limitlerinden muaftır. Yetkisi olmayan kişi de işlemi
            yapabilir ama her seferinde onay gerekir.
          </Typography>
          <Typography sx={{ fontSize: 13.5, mt: 0.75 }}>
            Eşik işletme genelidir; roller arasında fark koymak için{' '}
            <Box component={RouterLink} to={`${POS_PATHS.opsRules}?sekme=limitler`} sx={{ color: ds.accent }}>
              rol limitlerini
            </Box>{' '}
            kullanın.
          </Typography>
        </Alert>
        <Stack component="ul" aria-label="Onay kuralları" divider={<Box component="li" aria-hidden sx={{ borderTop: `1px solid ${ds.line}`, listStyle: 'none' }} />} sx={{ listStyle: 'none', p: 0, m: 0, border: `1px solid ${ds.line}`, borderRadius: 3 }}>
          {data.rules.map((r) => {
            const d = draft[r.action];
            const t = thresholdOf(d.threshold);
            return (
              <Stack
                key={r.action}
                component="li"
                aria-label={r.label}
                direction={{ xs: 'column', sm: 'row' }}
                spacing={1.5}
                justifyContent="space-between"
                alignItems={{ sm: 'center' }}
                sx={{ px: 2, py: 1.5 }}
              >
                <Box sx={{ minWidth: 0, flex: 1 }}>
                  <FormControlLabel
                    control={<Switch checked={d.enabled} disabled={save.isPending} onChange={(e) => set(r.action, { enabled: e.target.checked })} />}
                    label={<Typography sx={{ fontWeight: 600, fontSize: 14 }}>{r.label}</Typography>}
                    sx={{ mr: 0 }}
                  />
                  <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap sx={{ pl: { xs: 0, sm: 6.5 } }}>
                    <Typography sx={{ fontSize: 12.5, color: ds.ink3 }}>
                      {d.enabled ? (t === null ? 'Eşik geçersiz' : thresholdText(t)) : 'Kural kapalı'}
                      {OPS_PERMISSION_TEXT[r.permission] ? ` · ${OPS_PERMISSION_TEXT[r.permission]} olmayan her zaman onay ister` : ''}
                    </Typography>
                    {/* POS-5 geldi: ödeme silme ve iade kuralları artık etkin; eski sunucunun "POS-5" notu gösterilmez. */}
                    {r.laterStage && r.laterStage !== 'POS-5' && <StatusBadge status="info" label={`Ödeme aşamasıyla (${r.laterStage}) etkin olur`} />}
                  </Stack>
                </Box>
                <TextField
                  size="small"
                  label="Eşik"
                  value={d.threshold}
                  disabled={save.isPending || !d.enabled}
                  onChange={(e) => set(r.action, { threshold: e.target.value })}
                  error={t === null}
                  placeholder="0"
                  slotProps={{ htmlInput: { inputMode: 'decimal', maxLength: 12, 'aria-label': `${r.label} eşiği` }, input: { endAdornment: <InputAdornment position="end">₺</InputAdornment> } }}
                  sx={{ width: { xs: '100%', sm: 160 }, flexShrink: 0 }}
                />
              </Stack>
            );
          })}
        </Stack>
      </SectionCard>
      <ErrorAlert error={save.error} />
      <SaveBar dirty={dirty} problem={problem} busy={save.isPending} saved={saved} label="Kuralları kaydet" onReset={() => setDraft(base)} />
    </Box>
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
  const narrow = useNarrow();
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
      problem = `${l.roleName}: ${f.label} geçersiz (${f.unit === 'money' ? 'TL, ör. 250' : f.unit === 'percent' ? '0-100 arası tam sayı' : 'tam sayı'}; boş = sınırsız).`;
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
        label={withLabel ? f.label : undefined}
        value={text}
        placeholder="Sınırsız"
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
        title="Rol limitleri"
        subtitle="Her rol için ayrı sınır: sınırı aşan işlem yerinde yöneticinin onayını ister. Boş alan sınır yok demektir. Günlük sınırlar kişi başına, o günün işlemleriyle sayılır."
      >
        {data.limits.length === 0 ? (
          <EmptyState
            title="Satış yapan rol yok"
            text="Limit, satış ekranında satış yapma izni olan rollere konur. Rollere bu izni Roller sayfasından verin."
            action={
              <Button component={RouterLink} to="/panel/roller" variant="outlined">
                Rollere git
              </Button>
            }
          />
        ) : narrow ? (
          <Stack component="ul" spacing={1.5} aria-label="Rol limitleri" sx={{ listStyle: 'none', p: 0, m: 0 }}>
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
            <Table size="small" aria-label="Rol limitleri">
              <TableHead>
                <TableRow>
                  <TableCell>Rol</TableCell>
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
            Hesap sahibi listede yer almaz; ona limit konmaz. Onay kuralının eşiği bütün işletme için tektir; rol limiti ise rolden role değişir — iki kural birlikte uygulanır.
          </Typography>
        )}
      </SectionCard>
      <ErrorAlert error={save.error} />
      {editable.length > 0 && <SaveBar dirty={dirty} problem={problem} busy={save.isPending} saved={saved} label="Limitleri kaydet" onReset={() => setDraft(base)} />}
    </Box>
  );
}

function ApproverNote() {
  const ds = useDs();
  return (
    <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
      <StatusBadge status="ontrack" label="Onaycı — limit uygulanmaz" />
      <Typography sx={{ fontSize: 12.5, color: ds.ink3 }}>Bu rol işlemleri onaylayabildiği için kendi işlemlerinde de sınıra takılmaz.</Typography>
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
          <Alert severity="info">Sunucu henüz ödeme ayarlarını bildirmiyor; varsayılanlar gösteriliyor. Kaydedince işletmeye yazılır.</Alert>
        )}
        <SectionCard title="Ödeme ayarları" subtitle="İşletmenin bütün şubelerinde geçerli. Satış ekranının ödeme davranışı (hızlı ödeme, bahşiş yüzdeleri, kendiliğinden kapanma) Ayarlar ve profiller sayfasındadır.">
          <Stack spacing={1.5} role="group" aria-label="Ödeme ayarları">
            {PAYMENT_POLICY_SWITCHES.map((sw) => (
              <PolicySwitch key={sw.key} label={sw.label} hint={sw.hint} checked={draft[sw.key]} disabled={save.isPending} onChange={(v) => set({ [sw.key]: v } as Partial<PaymentPolicy>)} />
            ))}
            <Box>
              <TextField
                select
                size="small"
                label="Bahşiş kime yazılır"
                value={draft.tipDistribution}
                disabled={save.isPending}
                onChange={(e) => set({ tipDistribution: e.target.value as TipDistribution })}
                slotProps={{ htmlInput: { 'aria-describedby': distHintId } }}
                sx={{ minWidth: 240 }}
              >
                {(Object.keys(TIP_DISTRIBUTION_TEXT) as TipDistribution[]).map((k) => (
                  <MenuItem key={k} value={k}>
                    {TIP_DISTRIBUTION_TEXT[k].label}
                  </MenuItem>
                ))}
              </TextField>
              <Typography id={distHintId} sx={{ fontSize: 12.5, color: ds.ink3, mt: 0.5 }}>
                {TIP_DISTRIBUTION_TEXT[draft.tipDistribution].hint}
              </Typography>
            </Box>
          </Stack>
        </SectionCard>
        <SectionCard title="Ödeme doğrulaması" subtitle="Adisyon, ödenen tutar toplamı tam tutmadan kapanmaz (0,01 ₺ eksik dahil). Bu kural kapatılamaz; tutarı hatalı adisyon oluşmaz.">
          <Typography sx={{ fontSize: 13, color: ds.ink2 }}>
            Ödeme silme, ödeme düzenleme, iade ve yeniden açmanın onay kuralları "Onay kuralları" sekmesinde; sebep listeleri "Sebepler" sekmesindedir.
          </Typography>
        </SectionCard>
      </Stack>
      <ErrorAlert error={save.error} />
      <SaveBar dirty={dirty} problem={null} busy={save.isPending} saved={saved} label="Ödeme ayarlarını kaydet" onReset={() => setDraft(base)} />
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
