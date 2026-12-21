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
import { DayField, Documents, FinanceBranchSelect, MoneyField, type ScopeBranch, todayKey, useFinanceScope } from './common';
import type { LedgerTag } from '../../../lib/ledger';
import { SupplierField, TagChips, TagFilter, TagPicker } from './ledgerCommon';

/** Sabit gider ayrıntı sayfası (57. aşama). */
export const recurringCostPath = (id: string) => `/panel/finans/sabit-maliyetler/${id}`;

const SCHEDULES: { value: ScheduleKind; label: string }[] = [
  { value: 'MONTHLY', label: 'Her ay, belirli günlerde' },
  { value: 'YEARLY', label: 'Her yıl, belirli tarihlerde' },
  { value: 'DAILY', label: 'Her gün' },
  { value: 'NONE', label: 'Takvimsiz (kendim eklerim)' },
];

const MONTHS = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'];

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

  const submit = () => {
    const amount = kurusOf(d.amount);
    if (!d.branchId) return setError('Şubeyi seçin.');
    if (!d.categoryId) return setError('Kategoriyi seçin.');
    if (!d.name.trim()) return setError('Maliyetin adını yazın.');
    if (!amount) return setError('Tutarı girin.');
    let monthDays: number[] = [];
    let yearDates: { month: number; day: number }[] = [];
    if (d.schedule === 'MONTHLY') {
      const parsed = parseMonthDays(d.monthDays);
      if (!parsed) return setError('Ayın günlerini 1 ile 31 arasında, virgülle ayırarak yazın (ör. 1, 15).');
      monthDays = parsed;
    }
    if (d.schedule === 'YEARLY') {
      yearDates = d.yearDates.map((y) => ({ month: y.month, day: Number(y.day) }));
      if (!yearDates.length || yearDates.some((y) => !Number.isInteger(y.day) || y.day < 1 || y.day > 31)) return setError('Yıllık ödeme tarihlerinde günü 1 ile 31 arasında yazın.');
    }
    if (d.endDate && d.endDate < d.startDate) return setError('Bitiş günü başlangıçtan önce olamaz.');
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
      <DialogTitle>{cost ? 'Sabit maliyeti düzenle' : 'Sabit maliyet ekle'}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <FinanceBranchSelect branches={cost ? branches : writable} value={d.branchId} onChange={(branchId) => set({ branchId, categoryId: '' })} required fullWidth disabled={!!cost} />
          <TextField size="small" label="Ad" placeholder="Kira, elektrik, internet…" value={d.name} onChange={(e) => set({ name: e.target.value })} required fullWidth slotProps={{ htmlInput: { maxLength: 80 } }} />
          <TextField select size="small" label="Kategori" value={options.some((c) => c.id === d.categoryId) ? d.categoryId : ''} onChange={(e) => set({ categoryId: e.target.value })} required fullWidth>
            {options.map((c) => (
              <MenuItem key={c.id} value={c.id}>
                {c.name}
              </MenuItem>
            ))}
          </TextField>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <MoneyField label="Tutar" value={d.amount} onChange={(amount) => set({ amount })} required fullWidth />
            <TextField select size="small" label="Tutar türü" value={d.amountType} onChange={(e) => set({ amountType: e.target.value as 'FIXED' | 'VARIABLE' })} fullWidth helperText={d.amountType === 'VARIABLE' ? 'Tutar tahminidir; öderken gerçek tutarı yazarsınız.' : undefined}>
              <MenuItem value="FIXED">Sabit</MenuItem>
              <MenuItem value="VARIABLE">Değişken</MenuItem>
            </TextField>
          </Stack>
          <TextField select size="small" label="Ödeme takvimi" value={d.schedule} onChange={(e) => set({ schedule: e.target.value as ScheduleKind })} fullWidth>
            {SCHEDULES.map((s) => (
              <MenuItem key={s.value} value={s.value}>
                {s.label}
              </MenuItem>
            ))}
          </TextField>
          {d.schedule === 'MONTHLY' && (
            <TextField
              size="small"
              label="Ayın günleri"
              value={d.monthDays}
              onChange={(e) => set({ monthDays: e.target.value })}
              fullWidth
              helperText="Virgülle ayırın (ör. 1, 15). Ay o kadar gün çekmiyorsa ayın son günü sayılır."
            />
          )}
          {d.schedule === 'YEARLY' && (
            <Box role="group" aria-label="Yıllık ödeme tarihleri">
              {d.yearDates.map((y, i) => (
                <Stack key={i} direction="row" spacing={1} sx={{ mb: 1 }} alignItems="center">
                  <TextField size="small" label="Gün" value={y.day} onChange={(e) => set({ yearDates: d.yearDates.map((x, j) => (j === i ? { ...x, day: e.target.value } : x)) })} sx={{ width: 90 }} slotProps={{ htmlInput: { inputMode: 'numeric' } }} />
                  <TextField select size="small" label="Ay" value={y.month} onChange={(e) => set({ yearDates: d.yearDates.map((x, j) => (j === i ? { ...x, month: Number(e.target.value) } : x)) })} sx={{ flex: 1 }}>
                    {MONTHS.map((m, k) => (
                      <MenuItem key={m} value={k + 1}>
                        {m}
                      </MenuItem>
                    ))}
                  </TextField>
                  {d.yearDates.length > 1 && (
                    <IconButton size="small" aria-label="Tarihi kaldır" onClick={() => set({ yearDates: d.yearDates.filter((_, j) => j !== i) })}>
                      <DeleteIcon fontSize="small" />
                    </IconButton>
                  )}
                </Stack>
              ))}
              <Button size="small" onClick={() => set({ yearDates: [...d.yearDates, { month: 1, day: '1' }] })}>
                Tarih ekle
              </Button>
            </Box>
          )}
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <DayField label="Başlangıç" value={d.startDate} onChange={(startDate) => set({ startDate })} fullWidth />
            <DayField label="Bitiş (isteğe bağlı)" value={d.endDate} onChange={(endDate) => set({ endDate })} fullWidth />
          </Stack>
          <TextField select size="small" label="Ödeme şekli" value={d.paymentMethod} onChange={(e) => set({ paymentMethod: e.target.value as PaymentMethodKey })} fullWidth>
            {(meta.data?.paymentMethods ?? []).map((m) => (
              <MenuItem key={m.key} value={m.key}>
                {m.label}
              </MenuItem>
            ))}
          </TextField>
          <SupplierField businessId={businessId} supplierId={d.supplierId} supplierName={d.supplierName} onChange={(v) => set(v)} label="Tedarikçi ya da ödeme yapılan yer" />
          <TagPicker businessId={businessId} expenseSide value={d.tags} onChange={(tags) => set({ tags })} />
          <TextField size="small" label="Not" value={d.note} onChange={(e) => set({ note: e.target.value })} fullWidth multiline minRows={2} slotProps={{ htmlInput: { maxLength: 300 } }} />
          {cost && <Documents ownerType="RECURRING_COST" ownerId={cost.id} documents={cost.documents} canManage={cost.canManage} />}
          {error && <Alert severity="error">{error}</Alert>}
          <ErrorAlert error={save.error ?? categories.error} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Vazgeç</Button>
        <Button variant="contained" onClick={submit} disabled={save.isPending}>
          Kaydet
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
  const decide = useAccountMutation((api, body: Record<string, unknown>) => api.post(`/finance/recurring-costs/occurrences/${o.id}/${action}`, body), FINANCE_INVALIDATE);
  const submit = () => {
    if (action === 'skip') return decide.mutate({ note: note.trim() || null }, { onSuccess: onClose });
    const kurus = kurusOf(amount);
    if (!kurus) return setError('Ödenen tutarı girin.');
    setError(null);
    decide.mutate({ amount: kurus, paidDate, paymentMethod: method, note: note.trim() || null }, { onSuccess: onClose });
  };
  return (
    <Dialog open onClose={onClose} maxWidth="xs" fullWidth>
      <DialogTitle>{action === 'pay' ? `${o.name}: ödendi` : `${o.name}: bu ödemeyi atla`}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <Typography color="text.secondary">
            {o.branchName} · {fmtDate(o.dueDate)} · beklenen {fmtMoney(o.amount)}
          </Typography>
          {action === 'pay' ? (
            <>
              <MoneyField label="Ödenen tutar" value={amount} onChange={setAmount} fullWidth />
              <DayField label="Ödeme günü" value={paidDate} onChange={setPaidDate} fullWidth />
              <TextField select size="small" label="Ödeme şekli" value={method} onChange={(e) => setMethod(e.target.value as PaymentMethodKey)} fullWidth>
                {(meta.data?.paymentMethods ?? []).map((m) => (
                  <MenuItem key={m.key} value={m.key}>
                    {m.label}
                  </MenuItem>
                ))}
              </TextField>
              <Typography variant="body2" color="text.secondary">
                Kaydedince bu tutarda bir gider kaydı oluşur ve ödemeye bağlanır.
              </Typography>
            </>
          ) : (
            <Typography variant="body2" color="text.secondary">
              Atlanan ödeme için gider oluşmaz; tahmini kâr hesabına girmez.
            </Typography>
          )}
          <TextField size="small" label="Not" value={note} onChange={(e) => setNote(e.target.value)} fullWidth slotProps={{ htmlInput: { maxLength: 300 } }} />
          {error && <Alert severity="error">{error}</Alert>}
          <ErrorAlert error={decide.error} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Vazgeç</Button>
        <Button variant="contained" onClick={submit} disabled={decide.isPending}>
          {action === 'pay' ? 'Ödendi olarak kaydet' : 'Atla'}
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
      <Stack data-tour="muh-sabit-takvim-suzgec" direction="row" spacing={1.5} useFlexGap flexWrap="wrap" sx={{ mb: 2 }} role="group" aria-label="Ödeme takvimi süzgeçleri">
        <DayField label="Başlangıç" value={range.from || data?.from || ''} onChange={(from) => setRange((r) => ({ from, to: r.to || data?.to || '' }))} />
        <DayField label="Bitiş" value={range.to || data?.to || ''} onChange={(to) => setRange((r) => ({ from: r.from || data?.from || '', to }))} />
        <TextField select size="small" label="Durum" value={status} onChange={(e) => setStatus(e.target.value)} sx={{ minWidth: 150 }}>
          <MenuItem value="">Hepsi</MenuItem>
          <MenuItem value="PENDING">Bekliyor</MenuItem>
          <MenuItem value="PAID">Ödendi</MenuItem>
          <MenuItem value="SKIPPED">Atlandı</MenuItem>
        </TextField>
      </Stack>
      {list.isPending && <Loading />}
      <ErrorAlert error={list.error ?? reset.error} />
      {data && (
        <>
          <Grid container spacing={2} sx={{ mb: 2 }}>
            <Grid size={{ xs: 6, md: 3 }}>
              <StatTile label="Bekleyen ödeme" value={fmtMoney(data.totals.pending)} />
            </Grid>
            <Grid size={{ xs: 6, md: 3 }}>
              <StatTile label="Geciken" value={fmtMoney(data.totals.overdue)} note={`${data.totals.overdueCount} ödeme`} trend={data.totals.overdueCount ? 'bad' : 'neutral'} />
            </Grid>
            <Grid size={{ xs: 6, md: 3 }}>
              <StatTile label="Önümüzdeki 7 gün" value={fmtMoney(data.totals.next7Days)} />
            </Grid>
            <Grid size={{ xs: 6, md: 3 }}>
              <StatTile label="Ödenen" value={fmtMoney(data.totals.paid)} />
            </Grid>
          </Grid>
          {data.overdueBefore > 0 && (
            <Alert severity="warning" sx={{ mb: 2 }}>
              Bu aralıktan önce ödenmemiş {data.overdueBefore} ödeme daha var. Görmek için başlangıç gününü geri alın.
            </Alert>
          )}
          {days.length === 0 ? (
            <EmptyState title="Bu aralıkta ödeme yok" text="Sabit maliyet tanımlayınca ödemeleri burada günlere göre sıralanır." />
          ) : (
            <Stack spacing={1.5}>
              {days.map((day) => (
                <SectionCard key={day} title={fmtLongDay(dayDate(day))} subtitle={day === data.today ? 'Bugün' : fmtDate(day)} padding={2}>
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
                            {[o.branchName, o.categoryName, o.supplierName, o.amountType === 'VARIABLE' ? 'tahmini tutar' : null].filter(Boolean).join(' · ')}
                          </Typography>
                        </Box>
                        <Typography sx={{ fontVariantNumeric: 'tabular-nums', minWidth: 96, textAlign: { sm: 'right' } }}>{fmtMoney(o.amount)}</Typography>
                        <StatusBadge status={o.overdue ? 'critical' : OCCURRENCE_BADGE[o.status]} label={o.overdue ? 'Gecikti' : o.statusLabel} />
                        {o.canManage && (
                          <Stack direction="row" spacing={0.5}>
                            {o.status === 'PENDING' ? (
                              <>
                                <Button size="small" variant="outlined" onClick={() => setDeciding({ occurrence: o, action: 'pay' })} aria-label={`${o.name} ${fmtDate(o.dueDate)}: ödendi`}>
                                  Ödendi
                                </Button>
                                <Button size="small" onClick={() => setDeciding({ occurrence: o, action: 'skip' })} aria-label={`${o.name} ${fmtDate(o.dueDate)}: atla`}>
                                  Atla
                                </Button>
                              </>
                            ) : (
                              <Button size="small" onClick={() => reset.mutate(o.id)} disabled={reset.isPending} aria-label={`${o.name} ${fmtDate(o.dueDate)}: geri al`}>
                                Geri al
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
        <Typography color="text.secondary">{data ? `Aylık tahmini sabit maliyet: ${fmtMoney(data.monthlyEstimate)}` : ''}</Typography>
        <Stack direction="row" spacing={1} alignItems="center">
          <TagFilter businessId={businessId} value={tagId} onChange={setTagId} />
          <Button size="small" onClick={() => setIncludeArchived((v) => !v)}>
            {includeArchived ? 'Arşivlileri gizle' : 'Arşivlileri göster'}
          </Button>
          {data?.canCreate && (
            <Button data-tour="muh-sabit-yeni" variant="contained" startIcon={<AddIcon />} onClick={() => setEditing('new')}>
              Sabit maliyet ekle
            </Button>
          )}
        </Stack>
      </Stack>
      {list.isPending && <Loading />}
      <ErrorAlert error={list.error ?? toggle.error} />
      {data &&
        (data.items.length === 0 ? (
          <EmptyState title="Sabit maliyet tanımlı değil" text="Kira, fatura, abonelik gibi yinelenen ödemeleri tanımlayın; günü gelince takvimde görünür." />
        ) : (
          <ResponsiveTable
            label="Sabit maliyet tanımları"
            rows={data.items}
            rowKey={(c) => c.id}
            card={(c) => ({
              label: c.name,
              title: `${c.name}${c.archivedAt ? ' (arşivli)' : ''}`,
              subtitle: [c.categoryName, c.supplierName, c.branchName].filter(Boolean).join(' · '),
              amount: fmtMoney(c.amount),
              amountLabel: c.amountTypeLabel,
              badge: (c.tags ?? []).length ? <TagChips tags={c.tags ?? []} /> : undefined,
              fields: [
                { label: 'Takvim', value: c.scheduleText },
                { label: 'Sonraki ödeme', value: c.nextDue ? fmtDate(c.nextDue) : '–' },
              ],
              onOpen: () => navigate(recurringCostPath(c.id)),
              actions: c.canManage ? (
                <>
                  {!c.archivedAt && (
                    <Button size="small" onClick={() => setEditing(c)} aria-label={`${c.name} tanımını düzenle`}>
                      Düzenle
                    </Button>
                  )}
                  <Button size="small" onClick={() => toggle.mutate(c)} disabled={toggle.isPending} aria-label={`${c.name} tanımını ${c.archivedAt ? 'geri al' : 'arşivle'}`}>
                    {c.archivedAt ? 'Geri al' : 'Arşivle'}
                  </Button>
                </>
              ) : undefined,
            })}
          >
          <TableContainer component={Card}>
            <Table size="small" aria-label="Sabit maliyet tanımları">
              <TableHead>
                <TableRow>
                  <TableCell>Ad</TableCell>
                  <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>Şube</TableCell>
                  <TableCell sx={{ display: { xs: 'none', sm: 'table-cell' } }}>Takvim</TableCell>
                  <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>Sonraki ödeme</TableCell>
                  <TableCell align="right">Tutar</TableCell>
                  <TableCell />
                </TableRow>
              </TableHead>
              <TableBody>
                {data.items.map((c) => (
                  <TableRow key={c.id} hover>
                    <TableCell>
                      <Box component={RouterLink} to={recurringCostPath(c.id)} sx={{ color: 'inherit', fontWeight: 500 }} aria-label={`${c.name} ayrıntısı`}>
                        {c.name}
                      </Box>
                      {c.archivedAt && ' (arşivli)'}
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
                            <Button size="small" onClick={() => setEditing(c)} aria-label={`${c.name} tanımını düzenle`}>
                              Düzenle
                            </Button>
                          )}
                          <Button size="small" onClick={() => toggle.mutate(c)} disabled={toggle.isPending} aria-label={`${c.name} tanımını ${c.archivedAt ? 'geri al' : 'arşivle'}`}>
                            {c.archivedAt ? 'Geri al' : 'Arşivle'}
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
      <PageHeader title="Sabit maliyetler" subtitle="Kira, fatura ve abonelik gibi yinelenen ödemeler: tanımlayın, günü gelince ödendi olarak işaretleyin." />
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems={{ sm: 'center' }} sx={{ mb: 2 }}>
        <FinanceBranchSelect branches={scope.branches} value={scope.branchId} onChange={scope.setBranchId} allLabel="Bütün şubeler" />
        <Tabs data-tour="muh-sabit-sekmeler" value={tab} onChange={(_, v: 'upcoming' | 'definitions') => setTab(v)} aria-label="Sabit maliyet görünümü">
          <Tab value="upcoming" label="Ödeme takvimi" />
          <Tab value="definitions" label="Tanımlar" />
        </Tabs>
      </Stack>
      {tab === 'upcoming' ? <Upcoming branchId={scope.branchId} /> : <Definitions branches={scope.branches} branchId={scope.branchId} />}
    </>
  );
}
