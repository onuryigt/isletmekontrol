/**
 * Giderler: süzgeçli liste, kategori ve ödeme şekli dökümü, ciroya oran,
 * gider ekleme ve düzeltme (fiş ya da fatura ekiyle), CSV ve Excel.
 */
import { useSafePost } from '../../../lib/safePost';
import AddIcon from '@mui/icons-material/Add';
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
  MenuItem,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Typography,
} from '@mui/material';
import { useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import { ConfirmDialog, EmptyState, ErrorAlert, Loading, PageHeader } from '../../../components/common';
import { ResponsiveTable } from '../../../components/ResponsiveTable';
import { KEEP_VISIBLE, Meter, SectionCard, StatTile } from '../../../components/ui';
import { type Expense, FINANCE_INVALIDATE, financeQs, kurusOf, type PaymentMethodKey, tlInput, useExpenses, useFinanceCategories, useFinanceMeta } from '../../../lib/finance';
import { fmtDate, fmtMoney, fmtPct } from '../../../lib/format';
import { useAccountMutation } from '../../../lib/queries';
import { useSaveWithDocument } from '../SaveWithDocument';
import { DayField, Documents, ExportButtons, FilterBar, filterOf, FinanceBranchSelect, MoneyField, type ScopeBranch, todayKey, useFinanceScope, useRange } from './common';
import { invoicePath, type LedgerTag } from '../../../lib/ledger';
import { BillJumps } from './BillJumps';
import { DoubleExpenses } from './DoubleExpenses';
import { ExpenseBudgets } from './ExpenseBudgets';
import { SupplierField, TagChips, TagFilter, TagPicker } from './ledgerCommon';
import { t as translate, tx } from '../../../i18n';
import { paymentChoice } from './paymentChoice';

const SOURCES = [
  { value: '', label: tx('Bütün kaynaklar') },
  { value: 'MANUAL', label: tx('Elle girilen') },
  { value: 'RECURRING', label: tx('Sabit maliyetten') },
  { value: 'POS', label: tx('Satış ekranı|kaynak') },
  { value: 'CLOSING', label: tx('Kasa kapanışından') },
  { value: 'INVOICE', label: tx('Onaylı faturadan') },
];

/** Tek işletme varsa ya da şube seçiliyse kategoriler o işletmeden okunur. */
export function businessOf(branches: ScopeBranch[], branchId: string): string | undefined {
  const picked = branches.find((b) => b.id === branchId);
  if (picked) return picked.businessId;
  const ids = new Set(branches.map((b) => b.businessId));
  return ids.size === 1 ? [...ids][0] : undefined;
}

interface ExpenseDraft {
  branchId: string;
  categoryId: string;
  businessDate: string;
  amount: string;
  paymentMethod: PaymentMethodKey;
  supplierName: string;
  supplierId: string | null;
  tags: LedgerTag[];
  description: string;
}

function ExpenseDialog({ expense, branches, initialBranch, onClose }: { expense: Expense | null; branches: ScopeBranch[]; initialBranch: string; onClose(): void }) {
  const writable = branches.filter((b) => b.canManage);
  const meta = useFinanceMeta();
  const [d, setD] = useState<ExpenseDraft>(() =>
    expense
      ? {
          branchId: expense.branchId,
          categoryId: expense.categoryId,
          businessDate: expense.businessDate,
          amount: tlInput(expense.amount),
          paymentMethod: expense.paymentMethod,
          supplierName: expense.supplierName ?? '',
          supplierId: expense.supplierId ?? null,
          tags: expense.tags ?? [],
          description: expense.description ?? '',
        }
      : {
          branchId: writable.some((b) => b.id === initialBranch) ? initialBranch : (writable[0]?.id ?? ''),
          categoryId: '',
          businessDate: todayKey(),
          amount: '',
          paymentMethod: 'CASH',
          supplierName: '',
          supplierId: null,
          tags: [],
          description: '',
        },
  );
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);
  const set = (patch: Partial<ExpenseDraft>) => setD((x) => ({ ...x, ...patch }));
  const businessId = branches.find((b) => b.id === d.branchId)?.businessId;
  const categories = useFinanceCategories(businessId);
  const active = categories.data?.items ?? [];
  // Giderin kategorisi sonradan arşivlendiyse seçenekte yine görünür.
  const options = expense && categories.data && !active.some((c) => c.id === expense.categoryId) ? [...active, { id: expense.categoryId, name: translate('{name} (arşivli)', { name: expense.categoryName }) }] : active;
  const safe = useSafePost({ keepAfterSuccess: true });
  const save = useSaveWithDocument<Expense>({
    waitFor: expense ? 'finance-expenses' : undefined,
    file,
    path: id => `/finance/documents/EXPENSE/${id}`,
    invalidate: FINANCE_INVALIDATE,
    onClose,
    onDone: onClose,
    write: async (api, body) => {
      const saved = expense ? await api.patch<Expense>(`/finance/expenses/${expense.id}`, body) : await safe.post<Expense>(api, '/finance/expenses', body);
      return saved;
    },
  });

  const choice = paymentChoice(meta, d.paymentMethod, paymentMethod => set({ paymentMethod }));
  const submit = () => {
    if (save.isPending || !choice.valid) return;
    const amount = kurusOf(d.amount);
    if (!d.branchId) return setError(translate('Şubeyi seçin.'));
    if (!d.categoryId) return setError(translate('Kategoriyi seçin.'));
    if (!d.businessDate) return setError(translate('Gider gününü seçin.'));
    if (!amount) return setError(translate('Tutarı girin.'));
    setError(null);
    save.mutate(
      {
        ...(expense ? {} : { branchId: d.branchId }),
        // Arşivlenmiş kategorideki gider düzenlenirken kategori değişmediyse gönderilmez.
        ...(expense && d.categoryId === expense.categoryId ? {} : { categoryId: d.categoryId }),
        businessDate: d.businessDate,
        amount,
        paymentMethod: d.paymentMethod,
        supplierId: d.supplierId,
        supplierName: d.supplierName.trim() || null,
        tagIds: d.tags.map((t) => t.id),
        description: d.description.trim() || null,
      },
    );
  };

  if (save.dialog) return save.dialog;
  return (
    <Dialog open onClose={save.isPending ? undefined : onClose} maxWidth="sm" fullWidth>
      <DialogTitle>{expense ? translate('Gideri düzenle') : translate('Gider ekle')}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <FinanceBranchSelect branches={expense ? branches : writable} value={d.branchId} onChange={(branchId) => set({ branchId, categoryId: '' })} required fullWidth disabled={!!expense} />
          <TextField select size="small" label={translate('Kategori')} value={options.some((c) => c.id === d.categoryId) ? d.categoryId : ''} onChange={(e) => set({ categoryId: e.target.value })} required fullWidth>
            {options.map((c) => (
              <MenuItem key={c.id} value={c.id}>
                {c.name}
              </MenuItem>
            ))}
          </TextField>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <DayField label={translate('Gider günü')} value={d.businessDate} onChange={(businessDate) => set({ businessDate })} required fullWidth />
            <MoneyField label={translate('Tutar')} value={d.amount} onChange={(amount) => set({ amount })} required fullWidth />
          </Stack>
          {choice.field}
          <SupplierField businessId={businessId} supplierId={d.supplierId} supplierName={d.supplierName} onChange={(v) => set(v)} label={translate('Tedarikçi ya da ödeme yapılan yer')} />
          <TagPicker businessId={businessId} expenseSide value={d.tags} onChange={(tags) => set({ tags })} />
          <TextField size="small" label={translate('Açıklama')} value={d.description} onChange={(e) => set({ description: e.target.value })} fullWidth multiline minRows={2} slotProps={{ htmlInput: { maxLength: 300 } }} />
          {expense ? (
            <Documents ownerType="EXPENSE" ownerId={expense.id} documents={expense.documents} canManage={expense.canManage} />
          ) : (
            <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" alignItems="center">
              <Button component="label" size="small" variant="outlined">
                {translate('Fiş ya da fatura seç')}
                <input type="file" hidden accept="image/png,image/jpeg,image/webp,application/pdf" aria-label={translate('Fiş ya da fatura dosyası')} onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
              </Button>
              <Typography variant="body2" color="text.secondary" noWrap sx={{ minWidth: 0 }}>
                {file ? file.name : translate('İsteğe bağlı: görsel ya da PDF')}
              </Typography>
            </Stack>
          )}
          {d.paymentMethod === 'CASH_REGISTER' && (
            <Alert severity="info">{translate('Kasadan ödenen gider o günün kasa kapanışına da yansır. Kapanış onaylandıysa değiştirilemez.')}</Alert>
          )}
          {error && <Alert severity="error">{error}</Alert>}
          <ErrorAlert error={save.error ?? categories.error} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={save.isPending}>{translate('Vazgeç')}</Button>
        <Button variant="contained" onClick={submit} disabled={save.isPending || !choice.valid}>
          {translate('Kaydet')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

export function ExpensesPage() {
  const scope = useFinanceScope();
  const { range, setRange, error: rangeError } = useRange();
  const meta = useFinanceMeta();
  const [categoryId, setCategoryId] = useState('');
  const [paymentMethod, setPaymentMethod] = useState('');
  const [source, setSource] = useState('');
  const [q, setQ] = useState('');
  const [tagId, setTagId] = useState('');
  const [editing, setEditing] = useState<Expense | 'new' | null>(null);
  const [deleting, setDeleting] = useState<Expense | null>(null);
  const businessId = businessOf(scope.branches, scope.branchId);
  const categories = useFinanceCategories(businessId, true);
  const validCategory = categories.data?.items.some((c) => c.id === categoryId) ? categoryId : '';
  const filter = { ...filterOf(range, scope.branchId), categoryId: validCategory, paymentMethod, source, q: q.trim(), tagId };
  const list = useExpenses(filter);
  const remove = useAccountMutation((api, id: string) => api.delete(`/finance/expenses/${id}`), FINANCE_INVALIDATE);
  const data = list.data;
  // Düzenleme penceresi açıkken belge eklenince liste yenilenir: pencere güncel kaydı gösterir.
  const current = editing && editing !== 'new' ? (data?.items.find((e) => e.id === editing.id) ?? editing) : null;

  return (
    <>
      <PageHeader
        title={translate('Giderler')}
        subtitle={translate('İşletmenin günlük giderleri: kategori, ödeme şekli ve ciroya oranıyla.')}
        action={
          data?.canCreate && (
            <Button data-tour="muh-gider-yeni" variant="contained" startIcon={<AddIcon />} onClick={() => setEditing('new')}>
              {translate('Gider ekle')}
            </Button>
          )
        }
      />
      <FilterBar branches={scope.branches} branchId={scope.branchId} onBranch={scope.setBranchId} range={range} onRange={setRange}>
        {businessId && (
          <TextField select size="small" label={translate('Kategori')} value={validCategory} onChange={(e) => setCategoryId(e.target.value)} sx={{ minWidth: 170 }}>
            <MenuItem value="">{translate('Bütün kategoriler')}</MenuItem>
            {(categories.data?.items ?? []).map((c) => (
              <MenuItem key={c.id} value={c.id}>
                {c.name}
                {c.archivedAt ? translate(' (arşivli)') : ''}
              </MenuItem>
            ))}
          </TextField>
        )}
        <TextField select size="small" label={translate('Ödeme şekli')} value={paymentMethod} onChange={(e) => setPaymentMethod(e.target.value)} sx={{ minWidth: 160 }}>
          <MenuItem value="">{translate('Bütün ödeme şekilleri')}</MenuItem>
          {(meta.data?.paymentMethods ?? []).map((m) => (
            <MenuItem key={m.key} value={m.key}>
              {m.label}
            </MenuItem>
          ))}
        </TextField>
        <TextField data-tour="muh-gider-kaynak" select size="small" label={translate('Kaynak')} value={source} onChange={(e) => setSource(e.target.value)} sx={{ minWidth: 160 }}>
          {SOURCES.map((s) => (
            <MenuItem key={s.value} value={s.value}>
              {translate(s.label)}
            </MenuItem>
          ))}
        </TextField>
        <TagFilter businessId={businessId} value={tagId} onChange={setTagId} />
        <TextField {...KEEP_VISIBLE} size="small" label={translate('Ara')} placeholder={translate('Açıklama ya da tedarikçi')} value={q} onChange={(e) => setQ(e.target.value)} slotProps={{ htmlInput: { maxLength: 80 } }} />
      </FilterBar>
      {rangeError && (
        <Alert severity="warning" sx={{ mb: 2 }}>
          {rangeError}
        </Alert>
      )}
      {list.isPending && <Loading />}
      <ErrorAlert error={list.error} />

      {data && (
        <>
          <Grid container spacing={2} sx={{ mb: 2 }}>
            <Grid size={{ xs: 12, sm: 4 }}>
              <StatTile label={translate('Toplam gider')} value={fmtMoney(data.total.amount)} note={translate('{count} kayıt', { count: data.total.count })} />
            </Grid>
            <Grid size={{ xs: 6, sm: 4 }}>
              <StatTile label={translate('Dönem cirosu')} value={data.revenue ? fmtMoney(data.revenue.net) : '–'} note={data.revenue ? undefined : translate('Ciro verisi yok')} />
            </Grid>
            <Grid size={{ xs: 6, sm: 4 }}>
              <StatTile label={translate('Giderin ciroya oranı')} value={data.revenue?.ratioPct !== null && data.revenue?.ratioPct !== undefined ? fmtPct(data.revenue.ratioPct) : '–'} />
            </Grid>
          </Grid>

          <DoubleExpenses key={`cift-${scope.branchId}`} branchId={scope.branchId} />
          <BillJumps key={`yuksek-${scope.branchId}`} branchId={scope.branchId} onEdit={setEditing} />
          <ExpenseBudgets key={scope.branchId} branchId={scope.branchId} />

          {data.byCategory.length > 0 && (
            <Grid data-tour="muh-gider-dokum" container spacing={2} sx={{ mb: 2 }}>
              <Grid size={{ xs: 12, md: 7 }}>
                <SectionCard title={translate('Kategoriye göre')}>
                  <Stack spacing={1.25}>
                    {data.byCategory.map((c) => (
                      <div key={c.categoryId}>
                        <Stack direction="row" justifyContent="space-between" spacing={2}>
                          <Typography variant="body2">{c.name}</Typography>
                          <Typography variant="body2" sx={{ fontVariantNumeric: 'tabular-nums' }}>
                            {fmtMoney(c.amount)} · {fmtPct(c.sharePct)}
                          </Typography>
                        </Stack>
                        <Meter value={c.amount} max={data.total.amount || 1} label={translate('{name}: toplam giderin {oran} kadarı', { name: c.name, oran: fmtPct(c.sharePct) })} height={6} />
                      </div>
                    ))}
                  </Stack>
                </SectionCard>
              </Grid>
              <Grid size={{ xs: 12, md: 5 }}>
                <SectionCard title={translate('Ödeme şekline göre')}>
                  {data.byMethod.map((m) => (
                    <Stack key={m.method} direction="row" justifyContent="space-between" spacing={2} sx={{ py: 0.5 }}>
                      <Typography variant="body2">
                        {m.label} ({m.count})
                      </Typography>
                      <Typography variant="body2" sx={{ fontVariantNumeric: 'tabular-nums' }}>
                        {fmtMoney(m.amount)}
                      </Typography>
                    </Stack>
                  ))}
                </SectionCard>
              </Grid>
            </Grid>
          )}

          <Stack data-tour="muh-gider-disa-aktar" direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 1 }}>
            <Typography variant="body2" color="text.secondary">
              {fmtDate(data.from)} – {fmtDate(data.to)}
              {data.truncated ? translate(' · Liste çok uzun: ilk kayıtlar gösteriliyor, tamamı için dışa aktarın.') : ''}
            </Typography>
            <ExportButtons path={`/finance/expenses/export${financeQs(filter)}`} name="giderler" disabled={data.items.length === 0} />
          </Stack>

          {data.items.length === 0 ? (
            <EmptyState
              title={translate('Bu aralıkta gider yok')}
              text={data.canCreate ? translate('İlk gideri ekleyin ya da süzgeçleri değiştirin.') : translate('Süzgeçleri değiştirin.')}
              action={
                data.canCreate && (
                  <Button variant="contained" onClick={() => setEditing('new')}>
                    {translate('Gider ekle')}
                  </Button>
                )
              }
            />
          ) : (
            <Box data-tour="muh-gider-tablo">
              <ResponsiveTable
                label={translate('Giderler')}
                rows={data.items}
                rowKey={(e) => e.id}
                card={(e) => ({
                  label: translate('{categoryName} {tutar} gideri', { categoryName: e.categoryName, tutar: fmtMoney(e.amount) }),
                  title: e.categoryName,
                  subtitle: [fmtDate(e.businessDate), e.branchName].filter(Boolean).join(' · '),
                  amount: fmtMoney(e.amount),
                  badge: <TagChips tags={e.tags ?? []} />,
                  fields: [
                    e.source !== 'MANUAL' && { label: translate('Kaynak'), value: e.recurring ? translate('Sabit maliyet: {ad}', { ad: e.recurring.name }) : e.sourceLabel },
                    { label: translate('Açıklama'), value: e.description || '–' },
                    !!e.supplierName && { label: translate('Tedarikçi'), value: e.supplierName },
                    e.documents.length > 0 && { label: translate('Belge'), value: translate('{n} belge', { n: e.documents.length }) },
                    { label: translate('Ödeme şekli'), value: e.paymentMethodLabel },
                  ],
                  actions: (
                    <>
                      <Button size="small" onClick={() => setEditing(e)} aria-label={e.canManage ? translate('{kategori} {tutar} giderini düzenle', { kategori: e.categoryName, tutar: fmtMoney(e.amount) }) : translate('{kategori} {tutar} giderini aç', { kategori: e.categoryName, tutar: fmtMoney(e.amount) })}>
                        {e.canManage ? translate('Düzenle') : translate('Aç')}
                      </Button>
                      {e.canManage && (
                        <Button size="small" color="error" onClick={() => setDeleting(e)} aria-label={translate('{categoryName} {tutar} giderini sil', { categoryName: e.categoryName, tutar: fmtMoney(e.amount) })}>
                          {translate('Sil')}
                        </Button>
                      )}
                    </>
                  ),
                })}
              >
                <TableContainer component={Card}>
                  <Table size="small" aria-label={translate('Giderler')}>
                    <TableHead>
                      <TableRow>
                        <TableCell>{translate('Gün')}</TableCell>
                        <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>{translate('Şube')}</TableCell>
                        <TableCell>{translate('Kategori')}</TableCell>
                        <TableCell sx={{ display: { xs: 'none', sm: 'table-cell' } }}>{translate('Açıklama')}</TableCell>
                        <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>{translate('Ödeme şekli')}</TableCell>
                        <TableCell align="right">{translate('Tutar')}</TableCell>
                        <TableCell />
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {data.items.map((e) => (
                        <TableRow key={e.id} hover>
                          <TableCell sx={{ whiteSpace: 'nowrap' }}>{fmtDate(e.businessDate)}</TableCell>
                          <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>{e.branchName}</TableCell>
                          <TableCell>
                            {e.categoryName}
                            {e.source !== 'MANUAL' && (
                              <Typography variant="caption" color="text.secondary" component="div">
                                {e.recurring ? translate('Sabit maliyet: {ad}', { ad: e.recurring.name }) : e.sourceLabel}
                              </Typography>
                            )}
                            <TagChips tags={e.tags ?? []} />
                          </TableCell>
                          <TableCell sx={{ display: { xs: 'none', sm: 'table-cell' } }}>
                            {e.description || '–'}
                            {(e.supplierName || e.documents.length > 0) && (
                              <Typography variant="caption" color="text.secondary" component="div">
                                {[e.supplierName, e.documents.length ? translate('{n} belge', { n: e.documents.length }) : null].filter(Boolean).join(' · ')}
                              </Typography>
                            )}
                          </TableCell>
                          <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>{e.paymentMethodLabel}</TableCell>
                          <TableCell align="right" sx={{ whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>
                            {fmtMoney(e.amount)}
                          </TableCell>
                          <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                            <Button size="small" onClick={() => setEditing(e)} aria-label={e.canManage ? translate('{kategori} {tutar} giderini düzenle', { kategori: e.categoryName, tutar: fmtMoney(e.amount) }) : translate('{kategori} {tutar} giderini aç', { kategori: e.categoryName, tutar: fmtMoney(e.amount) })}>
                              {e.canManage ? translate('Düzenle') : translate('Aç')}
                            </Button>
                            {e.canManage && (
                              <Button size="small" color="error" onClick={() => setDeleting(e)} aria-label={translate('{categoryName} {tutar} giderini sil', { categoryName: e.categoryName, tutar: fmtMoney(e.amount) })}>
                                {translate('Sil')}
                              </Button>
                            )}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </TableContainer>
              </ResponsiveTable>
            </Box>
          )}
        </>
      )}

      {editing === 'new' && <ExpenseDialog expense={null} branches={scope.branches} initialBranch={scope.branchId} onClose={() => setEditing(null)} />}
      {current && (current.canManage ? <ExpenseDialog key={current.id} expense={current} branches={scope.branches} initialBranch={scope.branchId} onClose={() => setEditing(null)} /> : <ExpenseView expense={current} onClose={() => setEditing(null)} />)}
      <ConfirmDialog
        open={!!deleting}
        title={translate('Gider silinsin mi?')}
        text={deleting ? translate('{tarih} günlü {tutar} tutarındaki {categoryName} gideri silinir. Silme işlemi kayıt altına alınır.', { tarih: fmtDate(deleting.businessDate), tutar: fmtMoney(deleting.amount), categoryName: deleting.categoryName }) : ''}
        confirmLabel={translate('Sil')}
        danger
        busy={remove.isPending}
        error={remove.error}
        onConfirm={() => deleting && remove.mutate(deleting.id, { onSuccess: () => setDeleting(null) })}
        onClose={() => setDeleting(null)}
      />
    </>
  );
}

/** Düzenleme yetkisi olmayan kişi için giderin ayrıntısı. */
function ExpenseView({ expense: e, onClose }: { expense: Expense; onClose(): void }) {
  const rows: [string, string][] = [
    [translate('Gün'), fmtDate(e.businessDate)],
    [translate('Şube'), e.branchName],
    [translate('Kategori'), e.categoryName],
    [translate('Tutar'), fmtMoney(e.amount)],
    [translate('Ödeme şekli'), e.paymentMethodLabel],
    [translate('Tedarikçi'), e.supplierName ?? '–'],
    [translate('Açıklama'), e.description ?? '–'],
    [translate('Kaynak'), e.recurring ? translate('Sabit maliyet: {ad}', { ad: e.recurring.name }) : e.sourceLabel],
    [translate('Giren|kişi'), e.createdByName ?? '–'],
  ];
  return (
    <Dialog open onClose={onClose} maxWidth="xs" fullWidth>
      <DialogTitle>{translate('Gider')}</DialogTitle>
      <DialogContent>
        {rows.map(([k, v]) => (
          <Stack key={k} direction="row" justifyContent="space-between" spacing={2} sx={{ py: 0.5 }}>
            <Typography color="text.secondary">{k}</Typography>
            <Typography sx={{ textAlign: 'right' }}>{v}</Typography>
          </Stack>
        ))}
        <TagChips tags={e.tags ?? []} />
        {e.source === 'INVOICE' && <Alert severity="info" sx={{ my: 1 }}>{translate('Bu gider onaylı bir faturadan doğdu. Değiştirmek için faturanın onayını kaldırın.')}</Alert>}
        <Documents ownerType="EXPENSE" ownerId={e.id} documents={e.documents} canManage={false} />
      </DialogContent>
      <DialogActions>
        {e.invoiceId && (
          <Button component={RouterLink} to={invoicePath(e.invoiceId)}>
            {translate('Faturayı aç')}
          </Button>
        )}
        <Button onClick={onClose}>{translate('Kapat')}</Button>
      </DialogActions>
    </Dialog>
  );
}
