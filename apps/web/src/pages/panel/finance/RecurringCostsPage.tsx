/**
 * Sabit maliyetler: kira, fatura, abonelik gibi yinelenen ödemelerin tanımı
 * ve yaklaşan ödemeler takvimi. "Ödendi" denince gider kaydı oluşur ve
 * ödemeye bağlanır.
 */
import AddIcon from '@mui/icons-material/Add';
import DeleteIcon from '@mui/icons-material/DeleteOutline';
import {
  Alert,
  Box,
  Button,
  Card,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Grid,
  IconButton,
  MenuItem,
  Stack,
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
import { useState } from 'react';
import { Link as RouterLink, useNavigate } from 'react-router-dom';

import { EmptyState, ErrorAlert, Loading, PageHeader } from '../../../components/common';
import { ResponsiveTable } from '../../../components/ResponsiveTable';
import { SectionCard, StatTile, StatusBadge } from '../../../components/ui';
import {
  FINANCE_INVALIDATE,
  kurusOf,
  type Occurrence,
  OCCURRENCE_BADGE,
  type PaymentMethodKey,
  type RecurringCost,
  type ScheduleKind,
  tlInput,
  useFinanceCategories,
  useFinanceMeta,
  useOccurrences,
  useRecurringCosts,
} from '../../../lib/finance';
import { fmtDate, fmtLongDay, fmtMoney } from '../../../lib/format';
import { useAccountMutation } from '../../../lib/queries';
import { confirmedFinancialRecord, useFinancialRecord } from '../useFinancialRecord';
import { PaymentMethodField, paymentSelection } from './PaymentMethodField';
import { DayField, Documents, FinanceBranchSelect, MoneyField, type ScopeBranch, todayKey, useFinanceScope } from './common';
import type { LedgerTag } from '../../../lib/ledger';
import { SupplierField, TagChips, TagFilter, TagPicker } from './ledgerCommon';
import { t as translate, tx } from '../../../i18n';

/** Sabit gider ayrıntı sayfası (57. aşama). */
export const recurringCostPath = (id: string) => `/panel/finans/sabit-maliyetler/${id}`;

const SCHEDULES: { value: ScheduleKind; label: string }[] = [
  { value: 'MONTHLY', label: tx('Her ay, belirli günlerde') },
  { value: 'YEARLY', label: tx('Her yıl, belirli tarihlerde') },
  { value: 'DAILY', label: tx('Her gün') },
  { value: 'NONE', label: tx('Takvimsiz (kendim eklerim)') },
];

const MONTHS = [tx('Ocak'), tx('Şubat'), tx('Mart'), tx('Nisan'), tx('Mayıs'), tx('Haziran'), tx('Temmuz'), tx('Ağustos'), tx('Eylül'), tx('Ekim'), tx('Kasım'), tx('Aralık')];

/** "1, 15" → [1, 15]; geçersizse null. */
export function parseMonthDays(text: string): number[] | null {
  const parts = text
    .split(/[\s,;]+/)
    .map((p) => p.trim())
    .filter(Boolean);
  if (!parts.length) return null;
  const days = parts.map(Number);
  if (days.some((d) => !Number.isInteger(d) || d < 1 || d > 31)) return null;
  return [...new Set(days)].sort((a, b) => a - b);
}

/** "YYYY-MM-DD" → yerel gün; uzun gün adı için. */
const dayDate = (day: string) => {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(y, m - 1, d);
};

interface CostDraft {
  branchId: string;
  categoryId: string;
  name: string;
  supplierName: string;
  supplierId: string | null;
  tags: LedgerTag[];
  amount: string;
  amountType: 'FIXED' | 'VARIABLE';
  schedule: ScheduleKind;
  monthDays: string;
  yearDates: { month: number; day: string }[];
  paymentMethod: PaymentMethodKey;
  startDate: string;
  endDate: string;
  note: string;
}

export function CostDialog({ cost, branches, initialBranch, onClose }: { cost: RecurringCost | null; branches: ScopeBranch[]; initialBranch: string; onClose(): void }) {
  const writable = branches.filter((b) => b.canManage);
  const meta = useFinanceMeta();
  const [d, setD] = useState<CostDraft>(() =>
    cost
      ? {
          branchId: cost.branchId,
          categoryId: cost.categoryId,
          name: cost.name,
          supplierName: cost.supplierName ?? '',
          supplierId: cost.supplierId ?? null,
          tags: cost.tags ?? [],
          amount: tlInput(cost.amount),
          amountType: cost.amountType,
          schedule: cost.schedule,
          monthDays: cost.monthDays.join(', '),
          yearDates: cost.yearDates.length ? cost.yearDates.map((y) => ({ month: y.month, day: String(y.day) })) : [{ month: 1, day: '1' }],
          paymentMethod: cost.paymentMethod,
          startDate: cost.startDate,
          endDate: cost.endDate ?? '',
          note: cost.note ?? '',
        }
      : {
          branchId: writable.some((b) => b.id === initialBranch) ? initialBranch : (writable[0]?.id ?? ''),
          categoryId: '',
          name: '',
          supplierName: '',
          supplierId: null,
          tags: [],
          amount: '',
          amountType: 'FIXED',
          schedule: 'MONTHLY',
          monthDays: '1',
          yearDates: [{ month: 1, day: '1' }],
          paymentMethod: 'BANK_TRANSFER',
          startDate: todayKey(),
          endDate: '',
          note: '',
        },
  );
  const [error, setError] = useState<string | null>(null);
  const set = (patch: Partial<CostDraft>) => setD((x) => ({ ...x, ...patch }));
  const businessId = branches.find((b) => b.id === d.branchId)?.businessId;
  const categories = useFinanceCategories(businessId);
  const active = categories.data?.items ?? [];
  const options = cost && categories.data && !active.some((c) => c.id === cost.categoryId) ? [...active, { id: cost.categoryId, name: `${cost.categoryName} (arşivli)` }] : active;
  const save = useAccountMutation(
    (api, body: Record<string, unknown>) => (cost ? api.patch(`/finance/recurring-costs/${cost.id}`, body) : api.post('/finance/recurring-costs', body)),
    FINANCE_INVALIDATE,
  );

  const paymentChoice = paymentSelection(meta, d.paymentMethod);
  const submit = () => {
    if (paymentChoice.blocked) return;
    const amount = kurusOf(d.amount);
    if (!d.branchId) return setError(translate('Şubeyi seçin.'));
    if (!d.categoryId) return setError(translate('Kategoriyi seçin.'));
    if (!d.name.trim()) return setError(translate('Maliyetin adını yazın.'));
    if (!amount) return setError(translate('Tutarı girin.'));
    let monthDays: number[] = [];
    let yearDates: { month: number; day: number }[] = [];
    if (d.schedule === 'MONTHLY') {
      const parsed = parseMonthDays(d.monthDays);
      if (!parsed) return setError(translate('Ayın günlerini 1 ile 31 arasında, virgülle ayırarak yazın (ör. 1, 15).'));
      monthDays = parsed;
    }
    if (d.schedule === 'YEARLY') {
      yearDates = d.yearDates.map((y) => ({ month: y.month, day: Number(y.day) }));
      if (!yearDates.length || yearDates.some((y) => !Number.isInteger(y.day) || y.day < 1 || y.day > 31)) return setError(translate('Yıllık ödeme tarihlerinde günü 1 ile 31 arasında yazın.'));
    }
    if (d.endDate && d.endDate < d.startDate) return setError(translate('Bitiş günü başlangıçtan önce olamaz.'));
    setError(null);
    save.mutate(
      {
        ...(cost ? {} : { branchId: d.branchId }),
        ...(cost && d.categoryId === cost.categoryId ? {} : { categoryId: d.categoryId }),
        name: d.name.trim(),
        supplierId: d.supplierId,
        supplierName: d.supplierName.trim() || null,
        tagIds: d.tags.map((t) => t.id),
        amount,
        amountType: d.amountType,
        schedule: d.schedule,
        monthDays,
        yearDates,
        paymentMethod: d.paymentMethod,
        startDate: d.startDate,
        endDate: d.endDate || null,
        note: d.note.trim() || null,
      },
      { onSuccess: onClose },
    );
  };

  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>{cost ? translate('Sabit maliyeti düzenle') : translate('Sabit maliyet ekle')}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <FinanceBranchSelect branches={cost ? branches : writable} value={d.branchId} onChange={(branchId) => set({ branchId, categoryId: '' })} required fullWidth disabled={!!cost} />
          <TextField size="small" label={translate('Ad')} placeholder={translate('Kira, elektrik, internet…')} value={d.name} onChange={(e) => set({ name: e.target.value })} required fullWidth slotProps={{ htmlInput: { maxLength: 80 } }} />
          <TextField select size="small" label={translate('Kategori')} value={options.some((c) => c.id === d.categoryId) ? d.categoryId : ''} onChange={(e) => set({ categoryId: e.target.value })} required fullWidth>
            {options.map((c) => (
              <MenuItem key={c.id} value={c.id}>
                {c.name}
              </MenuItem>
            ))}
          </TextField>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <MoneyField label={translate('Tutar')} value={d.amount} onChange={(amount) => set({ amount })} required fullWidth />
            <TextField select size="small" label={translate('Tutar türü')} value={d.amountType} onChange={(e) => set({ amountType: e.target.value as 'FIXED' | 'VARIABLE' })} fullWidth helperText={d.amountType === 'VARIABLE' ? translate('Tutar tahminidir; öderken gerçek tutarı yazarsınız.') : undefined}>
              <MenuItem value="FIXED">{translate('Sabit')}</MenuItem>
              <MenuItem value="VARIABLE">{translate('Değişken')}</MenuItem>
            </TextField>
          </Stack>
          <TextField select size="small" label={translate('Ödeme takvimi')} value={d.schedule} onChange={(e) => set({ schedule: e.target.value as ScheduleKind })} fullWidth>
            {SCHEDULES.map((s) => (
              <MenuItem key={s.value} value={s.value}>
                {translate(s.label)}
              </MenuItem>
            ))}
          </TextField>
          {d.schedule === 'MONTHLY' && (
            <TextField
              size="small"
              label={translate('Ayın günleri')}
              value={d.monthDays}
              onChange={(e) => set({ monthDays: e.target.value })}
              fullWidth
              helperText={translate('Virgülle ayırın (ör. 1, 15). Ay o kadar gün çekmiyorsa ayın son günü sayılır.')}
            />
          )}
          {d.schedule === 'YEARLY' && (
            <Box role="group" aria-label={translate('Yıllık ödeme tarihleri')}>
              {d.yearDates.map((y, i) => (
                <Stack key={i} direction="row" spacing={1} sx={{ mb: 1 }} alignItems="center">
                  <TextField size="small" label={translate('Gün')} value={y.day} onChange={(e) => set({ yearDates: d.yearDates.map((x, j) => (j === i ? { ...x, day: e.target.value } : x)) })} sx={{ width: 90 }} slotProps={{ htmlInput: { inputMode: 'numeric' } }} />
                  <TextField select size="small" label={translate('Ay')} value={y.month} onChange={(e) => set({ yearDates: d.yearDates.map((x, j) => (j === i ? { ...x, month: Number(e.target.value) } : x)) })} sx={{ flex: 1 }}>
                    {MONTHS.map((m, k) => (
                      <MenuItem key={m} value={k + 1}>
                        {translate(m)}
                      </MenuItem>
                    ))}
                  </TextField>
                  {d.yearDates.length > 1 && (
                    <IconButton size="small" aria-label={translate('Tarihi kaldır')} onClick={() => set({ yearDates: d.yearDates.filter((_, j) => j !== i) })}>
                      <DeleteIcon fontSize="small" />
                    </IconButton>
                  )}
                </Stack>
              ))}
              <Button size="small" onClick={() => set({ yearDates: [...d.yearDates, { month: 1, day: '1' }] })}>
                {translate('Tarih ekle')}
              </Button>
            </Box>
          )}
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <DayField label={translate('Başlangıç')} value={d.startDate} onChange={(startDate) => set({ startDate })} fullWidth />
            <DayField label={translate('Bitiş (isteğe bağlı)')} value={d.endDate} onChange={(endDate) => set({ endDate })} fullWidth />
          </Stack>
          <PaymentMethodField selection={paymentChoice} onChange={paymentMethod => set({ paymentMethod })} />
          <SupplierField businessId={businessId} supplierId={d.supplierId} supplierName={d.supplierName} onChange={(v) => set(v)} label={translate('Tedarikçi ya da ödeme yapılan yer')} />
          <TagPicker businessId={businessId} expenseSide value={d.tags} onChange={(tags) => set({ tags })} />
          <TextField size="small" label={translate('Not')} value={d.note} onChange={(e) => set({ note: e.target.value })} fullWidth multiline minRows={2} slotProps={{ htmlInput: { maxLength: 300 } }} />
          {cost && <Documents ownerType="RECURRING_COST" ownerId={cost.id} documents={cost.documents} canManage={cost.canManage} />}
          {error && <Alert severity="error">{error}</Alert>}
          <ErrorAlert error={save.error ?? categories.error} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>{translate('Vazgeç')}</Button>
        <Button variant="contained" onClick={submit} disabled={save.isPending || paymentChoice.blocked}>
          {translate('Kaydet')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

/** "Ödendi" ya da "Atla" penceresi. */
export function DecideDialog({ occurrence: o, action, onClose }: { occurrence: Occurrence; action: 'pay' | 'skip'; onClose(): void }) {
  const meta = useFinanceMeta();
  const [amount, setAmount] = useState(() => tlInput(o.amount));
  const [paidDate, setPaidDate] = useState(o.dueDate);
  const [method, setMethod] = useState<PaymentMethodKey>(o.paymentMethod);
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const decide = useFinancialRecord({
    create: action === 'pay', onClose, invalidate: FINANCE_INVALIDATE,
    write: async (api, body, init) => {
      const result = await api.post(`/finance/recurring-costs/occurrences/${o.id}/${action}`, body, init);
      return action === 'pay' ? confirmedFinancialRecord(result, o.id) : result;
    },
  });
  const paymentChoice = paymentSelection(meta, method);
  const submit = () => {
    if (action === 'skip') return decide.mutate({ note: note.trim() || null }, { onSuccess: onClose });
    if (paymentChoice.blocked) return;
    const kurus = kurusOf(amount);
    if (!kurus) return setError(translate('Ödenen tutarı girin.'));
    setError(null);
    decide.mutate({ amount: kurus, paidDate, paymentMethod: method, note: note.trim() || null }, { onSuccess: onClose });
  };
  if (decide.dialog) return decide.dialog;
  return (
    <Dialog open onClose={decide.isPending ? undefined : onClose} maxWidth="xs" fullWidth>
      <DialogTitle>{action === 'pay' ? translate('{name}: ödendi', { name: o.name }) : translate('{name}: bu ödemeyi atla', { name: o.name })}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <Typography color="text.secondary">
            {o.branchName} · {fmtDate(o.dueDate)} · {translate('beklenen {tutar}', { tutar: fmtMoney(o.amount) })}
          </Typography>
          {action === 'pay' ? (
            <>
              <MoneyField label={translate('Ödenen tutar')} value={amount} onChange={setAmount} fullWidth />
              <DayField label={translate('Ödeme günü')} value={paidDate} onChange={setPaidDate} fullWidth />
              <PaymentMethodField selection={paymentChoice} onChange={setMethod} />
              <Typography variant="body2" color="text.secondary">
                {translate('Kaydedince bu tutarda bir gider kaydı oluşur ve ödemeye bağlanır.')}
              </Typography>
            </>
          ) : (
            <Typography variant="body2" color="text.secondary">
              {translate('Atlanan ödeme için gider oluşmaz; tahmini kâr hesabına girmez.')}
            </Typography>
          )}
          <TextField size="small" label={translate('Not')} value={note} onChange={(e) => setNote(e.target.value)} fullWidth slotProps={{ htmlInput: { maxLength: 300 } }} />
          {error && <Alert severity="error">{error}</Alert>}
          <ErrorAlert error={decide.error} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={decide.isPending}>{translate('Vazgeç')}</Button>
        <Button variant="contained" onClick={submit} disabled={decide.isPending || (action === 'pay' && paymentChoice.blocked)}>
          {action === 'pay' ? translate('Ödendi olarak kaydet') : translate('Atla')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

function Upcoming({ branchId }: { branchId: string }) {
  const [range, setRange] = useState({ from: '', to: '' });
  const [status, setStatus] = useState('');
  const list = useOccurrences({ ...range, branchId, status });
  const [deciding, setDeciding] = useState<{ occurrence: Occurrence; action: 'pay' | 'skip' } | null>(null);
  const reset = useAccountMutation((api, id: string) => api.post(`/finance/recurring-costs/occurrences/${id}/reset`), FINANCE_INVALIDATE);
  const data = list.data;
  const days = [...new Set((data?.items ?? []).map((o) => o.dueDate))];

  return (
    <>
      <Stack data-tour="muh-sabit-takvim-suzgec" direction="row" spacing={1.5} useFlexGap flexWrap="wrap" sx={{ mb: 2 }} role="group" aria-label={translate('Ödeme takvimi süzgeçleri')}>
        <DayField label={translate('Başlangıç')} value={range.from || data?.from || ''} onChange={(from) => setRange((r) => ({ from, to: r.to || data?.to || '' }))} />
        <DayField label={translate('Bitiş')} value={range.to || data?.to || ''} onChange={(to) => setRange((r) => ({ from: r.from || data?.from || '', to }))} />
        <TextField select size="small" label={translate('Durum')} value={status} onChange={(e) => setStatus(e.target.value)} sx={{ minWidth: 150 }}>
          <MenuItem value="">{translate('Hepsi')}</MenuItem>
          <MenuItem value="PENDING">{translate('Bekliyor')}</MenuItem>
          <MenuItem value="PAID">{translate('Ödendi')}</MenuItem>
          <MenuItem value="SKIPPED">{translate('Atlandı')}</MenuItem>
        </TextField>
      </Stack>
      {list.isPending && <Loading />}
      <ErrorAlert error={list.error ?? reset.error} />
      {data && (
        <>
          <Grid container spacing={2} sx={{ mb: 2 }}>
            <Grid size={{ xs: 6, md: 3 }}>
              <StatTile label={translate('Bekleyen ödeme')} value={fmtMoney(data.totals.pending)} />
            </Grid>
            <Grid size={{ xs: 6, md: 3 }}>
              <StatTile label={translate('Geciken')} value={fmtMoney(data.totals.overdue)} note={translate('{overdueCount} ödeme', { overdueCount: data.totals.overdueCount })} trend={data.totals.overdueCount ? 'bad' : 'neutral'} />
            </Grid>
            <Grid size={{ xs: 6, md: 3 }}>
              <StatTile label={translate('Önümüzdeki 7 gün')} value={fmtMoney(data.totals.next7Days)} />
            </Grid>
            <Grid size={{ xs: 6, md: 3 }}>
              <StatTile label={translate('Ödenen')} value={fmtMoney(data.totals.paid)} />
            </Grid>
          </Grid>
          {data.overdueBefore > 0 && (
            <Alert severity="warning" sx={{ mb: 2 }}>
              {translate('Bu aralıktan önce ödenmemiş {n} ödeme daha var. Görmek için başlangıç gününü geri alın.', { n: data.overdueBefore })}
            </Alert>
          )}
          {days.length === 0 ? (
            <EmptyState title={translate('Bu aralıkta ödeme yok')} text={translate('Sabit maliyet tanımlayınca ödemeleri burada günlere göre sıralanır.')} />
          ) : (
            <Stack spacing={1.5}>
              {days.map((day) => (
                <SectionCard key={day} title={fmtLongDay(dayDate(day))} subtitle={day === data.today ? translate('Bugün') : fmtDate(day)} padding={2}>
                  {data.items
                    .filter((o) => o.dueDate === day)
                    .map((o) => (
                      <Stack key={o.id} direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'center' }} sx={{ py: 0.75 }}>
                        <Box sx={{ flex: 1, minWidth: 0 }}>
                          <Typography sx={{ fontWeight: 600 }}>
                            <Box component={RouterLink} to={recurringCostPath(o.costId)} sx={{ color: 'inherit' }}>
                              {o.name}
                            </Box>
                          </Typography>
                          <Typography variant="body2" color="text.secondary">
                            {[o.branchName, o.categoryName, o.supplierName, o.amountType === 'VARIABLE' ? translate('tahmini tutar') : null].filter(Boolean).join(' · ')}
                          </Typography>
                        </Box>
                        <Typography sx={{ fontVariantNumeric: 'tabular-nums', minWidth: 96, textAlign: { sm: 'right' } }}>{fmtMoney(o.amount)}</Typography>
                        <StatusBadge status={o.overdue ? 'critical' : OCCURRENCE_BADGE[o.status]} label={o.overdue ? translate('Gecikti') : o.statusLabel} />
                        {o.canManage && (
                          <Stack direction="row" spacing={0.5}>
                            {o.status === 'PENDING' ? (
                              <>
                                <Button size="small" variant="outlined" onClick={() => setDeciding({ occurrence: o, action: 'pay' })} aria-label={translate('{name} {tarih}: ödendi', { name: o.name, tarih: fmtDate(o.dueDate) })}>
                                  {translate('Ödendi')}
                                </Button>
                                <Button size="small" onClick={() => setDeciding({ occurrence: o, action: 'skip' })} aria-label={translate('{name} {tarih}: atla', { name: o.name, tarih: fmtDate(o.dueDate) })}>
                                  {translate('Atla')}
                                </Button>
                              </>
                            ) : (
                              <Button size="small" onClick={() => reset.mutate(o.id)} disabled={reset.isPending} aria-label={translate('{name} {tarih}: geri al', { name: o.name, tarih: fmtDate(o.dueDate) })}>
                                {translate('Geri al')}
                              </Button>
                            )}
                          </Stack>
                        )}
                      </Stack>
                    ))}
                </SectionCard>
              ))}
            </Stack>
          )}
        </>
      )}
      {deciding && <DecideDialog occurrence={deciding.occurrence} action={deciding.action} onClose={() => setDeciding(null)} />}
    </>
  );
}

function Definitions({ branches, branchId }: { branches: ScopeBranch[]; branchId: string }) {
  const [includeArchived, setIncludeArchived] = useState(false);
  const [tagId, setTagId] = useState('');
  const businessId = branches.find((b) => b.id === branchId)?.businessId ?? branches[0]?.businessId;
  const list = useRecurringCosts({ branchId, includeArchived, tagId });
  const [editing, setEditing] = useState<RecurringCost | 'new' | null>(null);
  const navigate = useNavigate();
  const toggle = useAccountMutation((api, c: RecurringCost) => api.post(`/finance/recurring-costs/${c.id}/${c.archivedAt ? 'restore' : 'archive'}`), FINANCE_INVALIDATE);
  const data = list.data;
  const current = editing && editing !== 'new' ? (data?.items.find((c) => c.id === editing.id) ?? editing) : null;
  return (
    <>
      <Stack direction="row" spacing={1.5} justifyContent="space-between" alignItems="center" useFlexGap flexWrap="wrap" sx={{ mb: 2 }}>
        <Typography color="text.secondary">{data ? translate('Aylık tahmini sabit maliyet: {tutar}', { tutar: fmtMoney(data.monthlyEstimate) }) : ''}</Typography>
        <Stack direction="row" spacing={1} alignItems="center">
          <TagFilter businessId={businessId} value={tagId} onChange={setTagId} />
          <Button size="small" onClick={() => setIncludeArchived((v) => !v)}>
            {includeArchived ? translate('Arşivlileri gizle') : translate('Arşivlileri göster')}
          </Button>
          {data?.canCreate && (
            <Button data-tour="muh-sabit-yeni" variant="contained" startIcon={<AddIcon />} onClick={() => setEditing('new')}>
              {translate('Sabit maliyet ekle')}
            </Button>
          )}
        </Stack>
      </Stack>
      {list.isPending && <Loading />}
      <ErrorAlert error={list.error ?? toggle.error} />
      {data &&
        (data.items.length === 0 ? (
          <EmptyState title={translate('Sabit maliyet tanımlı değil')} text={translate('Kira, fatura, abonelik gibi yinelenen ödemeleri tanımlayın; günü gelince takvimde görünür.')} />
        ) : (
          <ResponsiveTable
            label={translate('Sabit maliyet tanımları')}
            rows={data.items}
            rowKey={(c) => c.id}
            card={(c) => ({
              label: c.name,
              title: `${c.name}${c.archivedAt ? translate(' (arşivli)') : ''}`,
              subtitle: [c.categoryName, c.supplierName, c.branchName].filter(Boolean).join(' · '),
              amount: fmtMoney(c.amount),
              amountLabel: c.amountTypeLabel,
              badge: (c.tags ?? []).length ? <TagChips tags={c.tags ?? []} /> : undefined,
              fields: [
                { label: translate('Takvim'), value: c.scheduleText },
                { label: translate('Sonraki ödeme'), value: c.nextDue ? fmtDate(c.nextDue) : '–' },
              ],
              onOpen: () => navigate(recurringCostPath(c.id)),
              actions: c.canManage ? (
                <>
                  {!c.archivedAt && (
                    <Button size="small" onClick={() => setEditing(c)} aria-label={translate('{name} tanımını düzenle', { name: c.name })}>
                      {translate('Düzenle')}
                    </Button>
                  )}
                  <Button size="small" onClick={() => toggle.mutate(c)} disabled={toggle.isPending} aria-label={c.archivedAt ? translate('{name} tanımını geri al', { name: c.name }) : translate('{name} tanımını arşivle', { name: c.name })}>
                    {c.archivedAt ? translate('Geri al|arşiv') : translate('Arşivle')}
                  </Button>
                </>
              ) : undefined,
            })}
          >
          <TableContainer component={Card}>
            <Table size="small" aria-label={translate('Sabit maliyet tanımları')}>
              <TableHead>
                <TableRow>
                  <TableCell>{translate('Ad')}</TableCell>
                  <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>{translate('Şube')}</TableCell>
                  <TableCell sx={{ display: { xs: 'none', sm: 'table-cell' } }}>{translate('Takvim')}</TableCell>
                  <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>{translate('Sonraki ödeme')}</TableCell>
                  <TableCell align="right">{translate('Tutar')}</TableCell>
                  <TableCell />
                </TableRow>
              </TableHead>
              <TableBody>
                {data.items.map((c) => (
                  <TableRow key={c.id} hover>
                    <TableCell>
                      <Box component={RouterLink} to={recurringCostPath(c.id)} sx={{ color: 'inherit', fontWeight: 500 }} aria-label={translate('{name} ayrıntısı', { name: c.name })}>
                        {c.name}
                      </Box>
                      {c.archivedAt && translate(' (arşivli)')}
                      <Typography variant="caption" color="text.secondary" component="div">
                        {[c.categoryName, c.supplierName].filter(Boolean).join(' · ')}
                      </Typography>
                      <TagChips tags={c.tags ?? []} />
                    </TableCell>
                    <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>{c.branchName}</TableCell>
                    <TableCell sx={{ display: { xs: 'none', sm: 'table-cell' } }}>{c.scheduleText}</TableCell>
                    <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>{c.nextDue ? fmtDate(c.nextDue) : '–'}</TableCell>
                    <TableCell align="right" sx={{ whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>
                      {fmtMoney(c.amount)}
                      <Typography variant="caption" color="text.secondary" component="div">
                        {c.amountTypeLabel}
                      </Typography>
                    </TableCell>
                    <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                      {c.canManage && (
                        <>
                          {!c.archivedAt && (
                            <Button size="small" onClick={() => setEditing(c)} aria-label={translate('{name} tanımını düzenle', { name: c.name })}>
                              {translate('Düzenle')}
                            </Button>
                          )}
                          <Button size="small" onClick={() => toggle.mutate(c)} disabled={toggle.isPending} aria-label={c.archivedAt ? translate('{name} tanımını geri al', { name: c.name }) : translate('{name} tanımını arşivle', { name: c.name })}>
                            {c.archivedAt ? translate('Geri al|arşiv') : translate('Arşivle')}
                          </Button>
                        </>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
          </ResponsiveTable>
        ))}
      {editing === 'new' && <CostDialog cost={null} branches={branches} initialBranch={branchId} onClose={() => setEditing(null)} />}
      {current && <CostDialog key={current.id} cost={current} branches={branches} initialBranch={branchId} onClose={() => setEditing(null)} />}
    </>
  );
}

export function RecurringCostsPage() {
  const scope = useFinanceScope();
  const [tab, setTab] = useState<'upcoming' | 'definitions'>('upcoming');
  return (
    <>
      <PageHeader title={translate('Sabit maliyetler')} subtitle={translate('Kira, fatura ve abonelik gibi yinelenen ödemeler: tanımlayın, günü gelince ödendi olarak işaretleyin.')} />
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems={{ sm: 'center' }} sx={{ mb: 2 }}>
        <FinanceBranchSelect branches={scope.branches} value={scope.branchId} onChange={scope.setBranchId} allLabel={translate('Bütün şubeler')} />
        <Tabs data-tour="muh-sabit-sekmeler" value={tab} onChange={(_, v: 'upcoming' | 'definitions') => setTab(v)} aria-label={translate('Sabit maliyet görünümü')}>
          <Tab value="upcoming" label={translate('Ödeme takvimi')} />
          <Tab value="definitions" label={translate('Tanımlar')} />
        </Tabs>
      </Stack>
      {tab === 'upcoming' ? <Upcoming branchId={scope.branchId} /> : <Definitions branches={scope.branches} branchId={scope.branchId} />}
    </>
  );
}
