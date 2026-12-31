/**
 * Personel ödemeleri listesi (46. aşama): hak ediş (borç) ve ödeme kayıtları.
 *
 * Aynı liste iki yerde kullanılır: "Personel ödemeleri" sayfasında (süzgeçler
 * adreste) ve personel kartının "Ödemeler" sekmesinde (kişiye süzülü).
 */
import { useSafePost } from '../../../lib/safePost';
import AddIcon from '@mui/icons-material/Add';
import AttachFileIcon from '@mui/icons-material/AttachFile';
import DownloadIcon from '@mui/icons-material/Download';
import {
  Alert,
  Box,
  Button,
  Card,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Grid,
  Link,
  MenuItem,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TableSortLabel,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from '@mui/material';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import { BONUS_SHARE_PATH } from '../../../lib/bonusShare';

import { ConfirmDialog, EmptyState, ErrorAlert, Loading } from '../../../components/common';
import { Meter, SectionCard, StatTile } from '../../../components/ui';
import { saveBlob } from '../../../lib/download';
import { kurusOf, tlInput } from '../../../lib/finance';
import { fmtDate, fmtDateTime, fmtMoney } from '../../../lib/format';
import { useAccountMutation } from '../../../lib/queries';
import { useSaveWithDocument } from '../SaveWithDocument';
import { useSession } from '../../../lib/session';
import {
  BANK_SUGGESTIONS,
  CATEGORIES,
  CATEGORY_LABEL,
  KIND_LABEL,
  METHOD_LABEL,
  METHODS,
  SOURCE_LABEL,
  STAFF_PAYMENT_INVALIDATE,
  type StaffDocument,
  type StaffEntry,
  type StaffFilter,
  type StaffLedgerKind,
  type StaffPaymentCategory,
  type StaffPaymentMethod,
  staffListPath,
  useStaffBankAccounts,
  useStaffPayments,
  useStaffPerson,
} from '../../../lib/staffPayments';
import { DayField, ExportButtons, MoneyField, todayKey } from '../finance/common';
import { currentLocale, t } from '../../../i18n';
import { AdvanceBasis } from './AdvanceBasis';

const MARK = '\u0000';

function withLink(sentence: string, link: ReactNode) {
  const [before, after = ''] = sentence.split(MARK);
  return <>{before}{link}{after}</>;
}

const MAX_DOCUMENTS = 3;
const ACCEPT = 'image/png,image/jpeg,image/webp,application/pdf';
const EXT: Record<string, string> = { 'application/pdf': 'pdf', 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };

/** Kayda ekli belgeler (dekont, makbuz): indir, kaldır, yenisini ekle. */
export function StaffDocuments({ entryId, documents, canManage }: { entryId: string; documents: StaffDocument[]; canManage: boolean }) {
  const { api } = useSession();
  const input = useRef<HTMLInputElement | null>(null);
  const [error, setError] = useState<unknown>(null);
  const upload = useAccountMutation((a, file: File) => {
    const form = new FormData();
    form.append('file', file);
    return a.upload(`/staff-payments/${entryId}/documents`, form);
  }, STAFF_PAYMENT_INVALIDATE);
  const remove = useAccountMutation((a, id: string) => a.delete(`/staff-payments/documents/${id}`), STAFF_PAYMENT_INVALIDATE);
  const open = async (d: StaffDocument) => {
    setError(null);
    try {
      const file = await api.download(`/staff-payments/documents/${d.id}`, `belge.${EXT[d.mimeType] ?? 'dat'}`);
      saveBlob(file.blob, file.filename);
    } catch (e) {
      setError(e);
    }
  };
  return (
    <Box>
      <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" alignItems="center">
        {documents.map((d, i) => (
          <Chip
            key={d.id}
            size="small"
            icon={<AttachFileIcon />}
            label={t('Belge {n}', { n: i + 1 })}
            onClick={() => void open(d)}
            onDelete={canManage ? () => remove.mutate(d.id) : undefined}
            aria-label={t('Belge {n}: indir', { n: i + 1 })}
          />
        ))}
        {canManage && documents.length < MAX_DOCUMENTS && (
          <>
            <Button size="small" startIcon={<AttachFileIcon />} disabled={upload.isPending} onClick={() => input.current?.click()}>
              {t('Dekont ya da makbuz ekle')}
            </Button>
            <input
              ref={input}
              type="file"
              hidden
              accept={ACCEPT}
              aria-label={t('Belge dosyası')}
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (file) upload.mutate(file);
              }}
            />
          </>
        )}
        {!canManage && documents.length === 0 && (
          <Typography variant="body2" color="text.secondary">
            {t('Belge yok')}
          </Typography>
        )}
      </Stack>
      <ErrorAlert error={error ?? upload.error ?? remove.error} />
    </Box>
  );
}

interface Draft {
  membershipId: string;
  kind: StaffLedgerKind;
  category: StaffPaymentCategory;
  amount: string;
  entryDate: string;
  periodStart: string;
  periodEnd: string;
  method: StaffPaymentMethod | '';
  bankName: string;
  bankAccountId: string;
  description: string;
}

/** Hak ediş ya da ödeme ekleme ve düzeltme penceresi. */
export function StaffEntryDialog(props: {
  entry: StaffEntry | null;
  initialKind: StaffLedgerKind;
  people: { membershipId: string; personName: string; left: boolean }[];
  fixedMembershipId?: string;
  onClose(): void;
}) {
  const { entry } = props;
  const [d, setD] = useState<Draft>(() =>
    entry
      ? {
          membershipId: entry.membershipId,
          kind: entry.kind,
          category: entry.category,
          amount: tlInput(entry.amount),
          entryDate: entry.entryDate,
          periodStart: entry.periodStart ?? '',
          periodEnd: entry.periodEnd ?? '',
          method: entry.method ?? '',
          bankName: entry.bankName ?? '',
          bankAccountId: entry.bankAccountId ?? '',
          description: entry.description ?? '',
        }
      : {
          membershipId: props.fixedMembershipId ?? '',
          kind: props.initialKind,
          category: 'SALARY',
          amount: '',
          entryDate: todayKey(),
          periodStart: '',
          periodEnd: '',
          method: props.initialKind === 'PAYMENT' ? 'BANK_TRANSFER' : '',
          bankName: '',
          bankAccountId: '',
          description: '',
        },
  );
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);
  const set = (patch: Partial<Draft>) => setD((x) => ({ ...x, ...patch }));
  const payment = d.kind === 'PAYMENT';
  // Yeni ödemede banka adı kişinin özlük bilgisinden önerilir.
  const summary = useStaffPerson(d.membershipId, !entry && payment);
  const suggestedBank = summary.data?.bankName ?? '';
  useEffect(() => {
    if (!entry && suggestedBank) setD((x) => (x.bankName ? x : { ...x, bankName: suggestedBank }));
  }, [entry, suggestedBank]);
  // k5-finans A13: havale ödemesinde paranın çıktığı hazine banka hesabı (isteğe bağlı).
  const transfer = payment && d.method === 'BANK_TRANSFER';
  const banks = useStaffBankAccounts(transfer);
  const bankChoices = (banks.data?.items ?? []).filter((b) => !b.archived || b.id === d.bankAccountId);
  const bankLocked = !!entry?.bankLineId;

  const safe = useSafePost({ keepAfterSuccess: true });
  const save = useSaveWithDocument<StaffEntry>({
    waitFor: entry ? 'staff-payments' : undefined,
    file,
    path: id => `/staff-payments/${id}/documents`,
    invalidate: STAFF_PAYMENT_INVALIDATE,
    onClose: props.onClose,
    onDone: props.onClose,
    write: async (api, body) => {
      const saved = entry ? await api.patch<StaffEntry>(`/staff-payments/${entry.id}`, body) : await safe.post<StaffEntry>(api, '/staff-payments', body);
      return saved;
    },
  });

  const choices = props.people.filter((p) => !p.left || p.membershipId === d.membershipId);
  const submit = () => {
    const amount = kurusOf(d.amount);
    if (!d.membershipId) return setError(t('Kişiyi seçin.'));
    if (!amount) return setError(t('Tutarı girin.'));
    if (!d.entryDate) return setError(t('Tarihi seçin.'));
    if (!!d.periodStart !== !!d.periodEnd) return setError(t('Dönemin başını ve sonunu birlikte girin.'));
    if (d.periodStart && d.periodEnd && d.periodStart > d.periodEnd) return setError(t('Dönem sonu başından önce olamaz.'));
    setError(null);
    save.mutate(
      {
        ...(entry ? {} : { membershipId: d.membershipId }),
        kind: d.kind,
        category: d.category,
        amount,
        entryDate: d.entryDate,
        periodStart: d.periodStart || null,
        periodEnd: d.periodEnd || null,
        method: payment ? d.method || null : null,
        bankName: payment ? d.bankName.trim() || null : null,
        bankAccountId: transfer ? d.bankAccountId || null : null,
        description: d.description.trim() || null,
      },
    );
  };

  if (save.dialog) return save.dialog;
  return (
    <Dialog open onClose={save.isPending ? undefined : props.onClose} maxWidth="sm" fullWidth>
      <DialogTitle>{entry ? t('{KIND_LABEL} kaydını düzenle', { KIND_LABEL: t(KIND_LABEL[entry.kind]) }) : payment ? t('Ödeme ekle') : t('Hak ediş ekle')}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <ToggleButtonGroup
            exclusive
            size="small"
            value={d.kind}
            onChange={(_, kind: StaffLedgerKind | null) => kind && set({ kind, method: kind === 'PAYMENT' ? d.method || 'BANK_TRANSFER' : '' })}
            aria-label={t('Kayıt türü')}
          >
            <ToggleButton value="ACCRUAL">{t('Hak ediş (borç)')}</ToggleButton>
            <ToggleButton value="PAYMENT">{t('Ödeme')}</ToggleButton>
          </ToggleButtonGroup>
          <Typography variant="body2" color="text.secondary">
            {payment ? t('Kişiye yapılan ödeme: kalan borcu azaltır.') : t('Kişinin hak ettiği tutar: işletmenin kişiye borcunu artırır.')}
          </Typography>
          <TextField
            select
            size="small"
            label={t('Kişi')}
            value={choices.some((p) => p.membershipId === d.membershipId) ? d.membershipId : ''}
            onChange={(e) => set({ membershipId: e.target.value, bankName: '' })}
            required
            fullWidth
            disabled={!!entry || !!props.fixedMembershipId}
          >
            {choices.map((p) => (
              <MenuItem key={p.membershipId} value={p.membershipId}>
                {p.personName}
                {p.left ? ' ' + t('(ayrıldı)') : ''}
              </MenuItem>
            ))}
          </TextField>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <TextField select size="small" label={t('Kalem')} value={d.category} onChange={(e) => set({ category: e.target.value as StaffPaymentCategory })} fullWidth>
              {CATEGORIES.map((c) => (
                <MenuItem key={c} value={c}>
                  {t(CATEGORY_LABEL[c])}
                </MenuItem>
              ))}
            </TextField>
            <MoneyField label={t('Tutar')} value={d.amount} onChange={(amount) => set({ amount })} required fullWidth />
          </Stack>
          <DayField label={payment ? t('Ödeme tarihi') : t('Hak ediş tarihi')} value={d.entryDate} onChange={(entryDate) => set({ entryDate })} required fullWidth />
          {payment && d.category === 'ADVANCE' && d.membershipId && (
            <AdvanceBasis membershipId={d.membershipId} day={d.entryDate} exceptId={entry?.id} amount={kurusOf(d.amount) ?? 0} onFill={(amount) => set({ amount: tlInput(amount) })} />
          )}
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <DayField label={t('Dönem başı (isteğe bağlı)')} value={d.periodStart} onChange={(periodStart) => set({ periodStart })} fullWidth />
            <DayField label={t('Dönem sonu')} value={d.periodEnd} onChange={(periodEnd) => set({ periodEnd })} min={d.periodStart || undefined} fullWidth />
          </Stack>
          {payment && (
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
              <TextField select size="small" label={t('Ödeme şekli')} value={d.method} onChange={(e) => set({ method: e.target.value as StaffPaymentMethod })} fullWidth>
                {METHODS.map((m) => (
                  <MenuItem key={m} value={m}>
                    {t(METHOD_LABEL[m])}
                  </MenuItem>
                ))}
              </TextField>
              <TextField
                size="small"
                label={t('Banka')}
                value={d.bankName}
                onChange={(e) => set({ bankName: e.target.value })}
                fullWidth
                helperText={!entry && suggestedBank && d.bankName === suggestedBank ? t('Kişinin özlük bilgisinden') : undefined}
                slotProps={{ htmlInput: { maxLength: 80, list: 'staff-bank-names' } }}
              />
              <datalist id="staff-bank-names">
                {BANK_SUGGESTIONS.map((b) => (
                  <option key={b} value={b} />
                ))}
              </datalist>
            </Stack>
          )}
          {transfer && (
            <TextField
              select
              size="small"
              label={t('Ödenen hesap (isteğe bağlı)')}
              value={bankChoices.some((b) => b.id === d.bankAccountId) ? d.bankAccountId : ''}
              onChange={(e) => set({ bankAccountId: e.target.value })}
              disabled={bankLocked}
              helperText={
                bankLocked
                  ? t('Ödeme banka ekstresindeki bir satıra eşlendi; hesabı değiştirmek için önce eşlemeyi geri alın.')
                  : t('Hazine banka hesaplarınızdan. Ödeme yeniden kayıt açmaz: ekstre içe aktarılınca bu ödemeye eşlenir.')
              }
              fullWidth
            >
              <MenuItem value="">{t('Seçilmedi')}</MenuItem>
              {bankChoices.map((b) => (
                <MenuItem key={b.id} value={b.id}>
                  {b.name}
                  {b.bankName ? ` · ${b.bankName}` : ''}
                </MenuItem>
              ))}
            </TextField>
          )}
          <TextField size="small" label={t('Açıklama')} value={d.description} onChange={(e) => set({ description: e.target.value })} fullWidth multiline minRows={2} slotProps={{ htmlInput: { maxLength: 300 } }} />
          {entry ? (
            <StaffDocuments entryId={entry.id} documents={entry.documents} canManage={entry.canManage} />
          ) : (
            <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" alignItems="center">
              <Button component="label" size="small" variant="outlined">
                {t('Dekont ya da makbuz seç')}
                <input type="file" hidden accept={ACCEPT} aria-label={t('Dekont ya da makbuz dosyası')} onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
              </Button>
              <Typography variant="body2" color="text.secondary" noWrap sx={{ minWidth: 0 }}>
                {file ? file.name : t('İsteğe bağlı: görsel ya da PDF')}
              </Typography>
            </Stack>
          )}
          {entry && entry.source !== 'MANUAL' && (
            <Alert severity="info">
              {t('Bu kayıt {kaynak} ekranından geldi. Burada yapılan düzeltme kaynağı değiştirmez.', { kaynak: t(SOURCE_LABEL[entry.source] ?? entry.source) })}
            </Alert>
          )}
          {error && <Alert severity="error">{error}</Alert>}
          <ErrorAlert error={save.error} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={props.onClose} disabled={save.isPending}>{t('Vazgeç')}</Button>
        <Button variant="contained" onClick={submit} disabled={save.isPending}>
          {t('Kaydet')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

/** Düzenleme yetkisi olmayan kişi için kaydın ayrıntısı. */
function StaffEntryView({ entry: e, onClose }: { entry: StaffEntry; onClose(): void }) {
  const rows: [string, string][] = [
    [t('Kişi'), e.personName],
    [t('Tür'), t(KIND_LABEL[e.kind])],
    [t('Kalem'), t(CATEGORY_LABEL[e.category])],
    [t('Tutar'), fmtMoney(e.amount)],
    [t('Tarih'), fmtDate(e.entryDate)],
    [t('Dönem'), e.periodStart && e.periodEnd ? `${fmtDate(e.periodStart)} – ${fmtDate(e.periodEnd)}` : '–'],
    [t('Ödeme şekli'), e.method ? t(METHOD_LABEL[e.method]) : '–'],
    [t('Banka'), e.bankName ?? '–'],
    [t('Ödenen hesap'), e.bankAccountName ? `${e.bankAccountName}${e.bankLineId ? ` · ${t('ekstreye eşlendi')}` : ''}` : '–'],
    [t('Açıklama'), e.description ?? '–'],
    [t('Kaynak'), t(SOURCE_LABEL[e.source] ? t(SOURCE_LABEL[e.source]) : e.source)],
    [t('Giren|kişi'), `${e.createdByName} · ${fmtDateTime(e.createdAt)}`],
  ];
  if (e.updatedByName) rows.push([t('Son düzelten'), `${e.updatedByName} · ${fmtDateTime(e.updatedAt)}`]);
  return (
    <Dialog open onClose={onClose} maxWidth="xs" fullWidth>
      <DialogTitle>{t(KIND_LABEL[e.kind])}</DialogTitle>
      <DialogContent>
        {rows.map(([k, v]) => (
          <Stack key={k} direction="row" justifyContent="space-between" spacing={2} sx={{ py: 0.5 }}>
            <Typography color="text.secondary">{k}</Typography>
            <Typography sx={{ textAlign: 'right' }}>{v}</Typography>
          </Stack>
        ))}
        {e.locked && (
          <Alert severity="info" sx={{ mt: 1 }}>
            {withLink(
              t('Bu kayıt prim paylaşımından aktarıldı; defterde değiştirilemez. Düzeltmek için {baglanti} paylaşımı geri alıp yeniden aktarın.', { baglanti: MARK }),
              <Link component={RouterLink} to={BONUS_SHARE_PATH}>
                {t('prim paylaşımında')}
              </Link>,
            )}
          </Alert>
        )}
        <StaffDocuments entryId={e.id} documents={e.documents} canManage={false} />
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>{t('Kapat')}</Button>
      </DialogActions>
    </Dialog>
  );
}

type SortKey = 'date' | 'amount' | 'person' | 'category';

function SortHead({ id, label, filter, onFilter, align }: { id: SortKey; label: string; filter: StaffFilter; onFilter(p: Partial<StaffFilter>): void; align?: 'right' }) {
  const by = (filter.sort as SortKey | undefined) ?? 'date';
  const dir = (filter.dir as 'asc' | 'desc' | undefined) ?? 'desc';
  return (
    <TableSortLabel
      active={by === id}
      direction={by === id ? dir : 'desc'}
      onClick={() => onFilter({ sort: id === 'date' ? undefined : id, dir: by === id && dir === 'desc' ? 'asc' : undefined })}
      sx={align === 'right' ? { flexDirection: 'row-reverse' } : undefined}
    >
      {label}
    </TableSortLabel>
  );
}

/**
 * Kayıt listesi: toplamlar, kaleme göre döküm, sıralanabilir tablo, dışa
 * aktarma, silme ve geri alma. Süzgeçler dışarıdan gelir.
 */
export function StaffLedgerList(props: {
  filter: StaffFilter;
  onFilter(patch: Partial<StaffFilter>): void;
  /** Kişi kartında: liste bu kişiye süzülü, kişi seçimi gizli. */
  fixedMembershipId?: string;
  exportName: string;
  compact?: boolean;
}) {
  const { filter, onFilter } = props;
  const list = useStaffPayments(filter);
  const data = list.data;
  const [editing, setEditing] = useState<StaffEntry | StaffLedgerKind | null>(null);
  const [deleting, setDeleting] = useState<StaffEntry | null>(null);
  const remove = useAccountMutation((api, id: string) => api.delete(`/staff-payments/${id}`), STAFF_PAYMENT_INVALIDATE);
  const restore = useAccountMutation((api, id: string) => api.post(`/staff-payments/${id}/restore`, {}), STAFF_PAYMENT_INVALIDATE);
  const current = editing && typeof editing === 'object' ? (data?.items.find((e) => e.id === editing.id) ?? editing) : null;
  const canManage = !!data?.canManage && !filter.deleted;
  const showPerson = !props.fixedMembershipId;

  return (
    <>
      {canManage && (
        <Stack direction="row" spacing={1} sx={{ mb: 2 }}>
          <Button variant="contained" startIcon={<AddIcon />} onClick={() => setEditing('ACCRUAL')}>
            {t('Hak ediş ekle')}
          </Button>
          <Button variant="outlined" startIcon={<AddIcon />} onClick={() => setEditing('PAYMENT')}>
            {t('Ödeme ekle')}
          </Button>
        </Stack>
      )}
      {list.isPending && <Loading />}
      <ErrorAlert error={list.error} />
      {data && (
        <>
          <Grid container spacing={2} sx={{ mb: 2 }}>
            <Grid size={{ xs: 12, sm: 4 }}>
              <StatTile label={t('Toplam hak ediş')} value={fmtMoney(data.totals.accrued)} note={filter.deleted ? t('Silinen kayıtlar') : undefined} />
            </Grid>
            <Grid size={{ xs: 6, sm: 4 }}>
              <StatTile label={t('Toplam ödeme')} value={fmtMoney(data.totals.paid)} />
            </Grid>
            <Grid size={{ xs: 6, sm: 4 }}>
              <StatTile
                label={data.totals.balance >= 0 ? t('Kalan (ödenecek)') : t('Fazla ödenen')}
                value={fmtMoney(Math.abs(data.totals.balance))}
                note={filter.from || filter.to ? t('Seçilen aralıkta') : t('Bütün kayıtlar')}
              />
            </Grid>
          </Grid>

          {!props.compact && data.byCategory.length > 0 && (
            <SectionCard title={t('Kaleme göre')}>
              <Stack spacing={1.25}>
                {data.byCategory.map((c) => {
                  const max = data.totals.accrued + data.totals.paid || 1;
                  return (
                    <div key={c.category}>
                      <Stack direction="row" justifyContent="space-between" spacing={2}>
                        <Typography variant="body2">{t(CATEGORY_LABEL[c.category])}</Typography>
                        <Typography variant="body2" sx={{ fontVariantNumeric: 'tabular-nums' }}>
                          {t('Hak ediş {hakedis} · Ödeme {odeme}', { hakedis: fmtMoney(c.accrued), odeme: fmtMoney(c.paid) })}
                        </Typography>
                      </Stack>
                      <Meter value={c.accrued + c.paid} max={max} label={t('{CATEGORY_LABEL} kalemi', { CATEGORY_LABEL: t(CATEGORY_LABEL[c.category]) })} height={6} />
                    </div>
                  );
                })}
              </Stack>
            </SectionCard>
          )}

          <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ my: 1.5 }} spacing={2}>
            <Typography variant="body2" color="text.secondary">
              {t('{n} kayıt', { n: data.totals.count })}
              {data.truncated ? ' · ' + t('Liste çok uzun: ilk kayıtlar gösteriliyor, tamamı için dışa aktarın.') : ''}
            </Typography>
            <ExportButtons path={staffListPath(filter)} name={props.exportName} disabled={data.items.length === 0} />
          </Stack>

          {data.items.length === 0 ? (
            <EmptyState
              title={filter.deleted ? t('Silinen kayıt yok') : t('Kayıt yok')}
              text={filter.deleted ? t('Silinen hak ediş ve ödemeler burada görünür ve geri alınabilir.') : canManage ? t('İlk hak edişi ya da ödemeyi ekleyin veya süzgeçleri değiştirin.') : t('Süzgeçleri değiştirin.')}
              action={
                canManage && (
                  <Button variant="contained" onClick={() => setEditing('ACCRUAL')}>
                    {t('Hak ediş ekle')}
                  </Button>
                )
              }
            />
          ) : (
            <TableContainer component={Card}>
              <Table size="small" aria-label={t('Personel ödemeleri')}>
                <TableHead>
                  <TableRow>
                    <TableCell>
                      <SortHead id="date" label={t('Tarih')} filter={filter} onFilter={onFilter} />
                    </TableCell>
                    {showPerson && (
                      <TableCell>
                        <SortHead id="person" label={t('Kişi')} filter={filter} onFilter={onFilter} />
                      </TableCell>
                    )}
                    <TableCell>
                      <SortHead id="category" label={t('Kalem')} filter={filter} onFilter={onFilter} />
                    </TableCell>
                    <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>{t('Açıklama')}</TableCell>
                    <TableCell align="right">
                      <SortHead id="amount" label={t('Hak ediş')} filter={filter} onFilter={onFilter} align="right" />
                    </TableCell>
                    <TableCell align="right">
                      <SortHead id="amount" label={t('Ödeme')} filter={filter} onFilter={onFilter} align="right" />
                    </TableCell>
                    <TableCell />
                  </TableRow>
                </TableHead>
                <TableBody>
                  {data.items.map((e) => {
                    const label = `${e.personName} ${fmtDate(e.entryDate)} ${t(CATEGORY_LABEL[e.category])} ${fmtMoney(e.amount)}`;
                    return (
                      <TableRow key={e.id} hover>
                        <TableCell sx={{ whiteSpace: 'nowrap' }}>{fmtDate(e.entryDate)}</TableCell>
                        {showPerson && <TableCell>{e.personName}</TableCell>}
                        <TableCell>
                          <Stack direction="row" spacing={0.75} alignItems="center" useFlexGap flexWrap="wrap">
                            <span>{t(CATEGORY_LABEL[e.category])}</span>
                            <Chip size="small" variant="outlined" label={t(KIND_LABEL[e.kind])} color={e.kind === 'PAYMENT' ? 'success' : 'default'} />
                          </Stack>
                          {(e.source !== 'MANUAL' || e.method) && (
                            <Typography variant="caption" color="text.secondary" component="div">
                              {[e.source !== 'MANUAL' ? (SOURCE_LABEL[e.source] ? t(SOURCE_LABEL[e.source]) : e.source) : null, e.method ? t(METHOD_LABEL[e.method]) : null, e.bankName, e.bankAccountName, e.bankLineId ? t('ekstreye eşlendi') : null].filter(Boolean).join(' · ')}
                            </Typography>
                          )}
                        </TableCell>
                        <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>
                          {e.description || '–'}
                          {(e.periodStart || e.documents.length > 0) && (
                            <Typography variant="caption" color="text.secondary" component="div">
                              {[e.periodStart && e.periodEnd ? t('Dönem: {fmtDate} – {fmtDate2}', { fmtDate: fmtDate(e.periodStart), fmtDate2: fmtDate(e.periodEnd) }) : null, e.documents.length ? t('{n} belge', { n: e.documents.length }) : null].filter(Boolean).join(' · ')}
                            </Typography>
                          )}
                          {e.deletedAt && (
                            <Typography variant="caption" color="text.secondary" component="div">
                              {t('Silen:')}{' '}{e.deletedByName ?? '–'} · {fmtDateTime(e.deletedAt)}
                            </Typography>
                          )}
                        </TableCell>
                        <TableCell align="right" sx={{ whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>
                          {e.kind === 'ACCRUAL' ? fmtMoney(e.amount) : ''}
                        </TableCell>
                        <TableCell align="right" sx={{ whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>
                          {e.kind === 'PAYMENT' ? fmtMoney(e.amount) : ''}
                        </TableCell>
                        <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                          {e.deletedAt ? (
                            e.canManage && (
                              <Button size="small" disabled={restore.isPending} onClick={() => restore.mutate(e.id)} aria-label={t('{label} kaydını geri al', { label })}>
                                {t('Geri al')}
                              </Button>
                            )
                          ) : (
                            <>
                              <Button size="small" onClick={() => setEditing(e)} aria-label={e.canManage ? t('{label} kaydını düzenle', { label }) : t('{label} kaydını aç', { label })}>
                                {e.canManage ? t('Düzenle') : t('Aç')}
                              </Button>
                              {e.canManage && (
                                <Button size="small" color="error" onClick={() => setDeleting(e)} aria-label={t('{label} kaydını sil', { label })}>
                                  {t('Sil')}
                                </Button>
                              )}
                            </>
                          )}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </TableContainer>
          )}
          <ErrorAlert error={restore.error} />
        </>
      )}

      {(editing === 'ACCRUAL' || editing === 'PAYMENT') && (
        <StaffEntryDialog entry={null} initialKind={editing} people={data?.people ?? []} fixedMembershipId={props.fixedMembershipId} onClose={() => setEditing(null)} />
      )}
      {current &&
        (current.canManage ? (
          <StaffEntryDialog key={current.id} entry={current} initialKind={current.kind} people={data?.people ?? []} onClose={() => setEditing(null)} />
        ) : (
          <StaffEntryView entry={current} onClose={() => setEditing(null)} />
        ))}
      <ConfirmDialog
        open={!!deleting}
        title={t('Kayıt silinsin mi?')}
        text={
          deleting
            ? t('{personName} için {fmtDate} günlü {fmtMoney} tutarındaki {toLocaleLowerCase} {toLocaleLowerCase2} kaydı silinir. Silinenler sekmesinden geri alınabilir.', { personName: deleting.personName, fmtDate: fmtDate(deleting.entryDate), fmtMoney: fmtMoney(deleting.amount), toLocaleLowerCase: t(CATEGORY_LABEL[deleting.category]).toLocaleLowerCase(currentLocale()), toLocaleLowerCase2: t(KIND_LABEL[deleting.kind]).toLocaleLowerCase(currentLocale()) })
            : ''
        }
        confirmLabel={t('Sil')}
        danger
        busy={remove.isPending}
        error={remove.error}
        onConfirm={() => deleting && remove.mutate(deleting.id, { onSuccess: () => setDeleting(null) })}
        onClose={() => setDeleting(null)}
      />
    </>
  );
}

/** PDF indirme düğmesi (tahmini maaş, puantaj, İK raporu). */
export function PdfButton({ path, name, label = 'PDF', disabled }: { path: string; name: string; label?: string; disabled?: boolean }) {
  const { api } = useSession();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      const sep = path.includes('?') ? '&' : '?';
      const file = await api.download(`${path}${sep}format=pdf`, `${name}.pdf`);
      saveBlob(file.blob, file.filename);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Box>
      <Button size="small" variant="outlined" startIcon={<DownloadIcon />} disabled={busy || disabled} onClick={() => void run()}>
        {label}
      </Button>
      {!!error && (
        <Box sx={{ mt: 1 }}>
          <ErrorAlert error={error} />
        </Box>
      )}
    </Box>
  );
}
