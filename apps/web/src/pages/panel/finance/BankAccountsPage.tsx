/**
 * Banka hesapları: hesap kartları (bakiye, son hareket, eşlenmemiş satır),
 * ekstre satırları ve eşleme önerileri (tek tık ve toplu onay, elle eşleme,
 * yok sayma, geri alma), ekstre içe aktarma sihirbazı ve geçmişi, bilinen
 * IBAN'lar, dışa aktarma. Cariyi etkileyen onaylar INVOICE_APPROVE ister.
 */
import AccountBalanceIcon from '@mui/icons-material/AccountBalance';
import AddIcon from '@mui/icons-material/Add';
import CheckIcon from '@mui/icons-material/Check';
import UploadFileIcon from '@mui/icons-material/UploadFile';
import {
  Alert,
  Box,
  Button,
  Card,
  CardActionArea,
  CardContent,
  Checkbox,
  Chip,
  Collapse,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  Grid,
  MenuItem,
  Paper,
  Stack,
  Tab,
  Tabs,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Tooltip,
  Typography,
} from '@mui/material';
import { useMemo, useState } from 'react';

import { ConfirmDialog, EmptyState, ErrorAlert, Loading, PageHeader } from '../../../components/common';
import { StatTile, StatusBadge } from '../../../components/ui';
import { financeQs, shiftDay, tlInput, useExpenses, useFinanceCategories } from '../../../lib/finance';
import { fmtDate, fmtDateTime, fmtMoney } from '../../../lib/format';
import { useOpenInvoices } from '../../../lib/ledger';
import { parseTl } from '../../../lib/posHub';
import { useAccountMutation } from '../../../lib/queries';
import {
  BANK_CURRENCIES,
  type BankAccount,
  type BankCurrency,
  type BankLine,
  CONFIDENCE_COLOR,
  CURRENCY_LABEL,
  fmtFx,
  parseRate,
  CONFIDENCE_LABEL,
  formatIban,
  ibanHint,
  LINE_STATUS_BADGE,
  LINE_STATUS_LABEL,
  type LineFilter,
  type LineStatus,
  MATCH_KIND_LABEL,
  type MatchBody,
  type MatchKind,
  matchTitle,
  type Suggestion,
  suggestionTitle,
  TREASURY_INVALIDATE,
  useBankAccounts,
  useBankLines,
  useCheques,
} from '../../../lib/treasury';
import { DayField, ExportButtons, MoneyField, todayKey } from './common';
import { ImportsPanel, ImportWizard, KnownIbansPanel } from './BankImportWizard';
import { BusinessSelect, NUM, PartySelect, ReasonDialog, useLedgerBranches } from './ledgerCommon';

type Panel = 'lines' | 'imports' | 'ibans';

// ---------------------------------------------------------------------------
// Hesap penceresi
// ---------------------------------------------------------------------------

function AccountDialog(props: { account: BankAccount | null; branches: { id: string; name: string }[]; onClose(): void; onSaved(a: BankAccount): void }) {
  const a = props.account;
  const [name, setName] = useState(a?.name ?? '');
  const [bankName, setBankName] = useState(a?.bankName ?? '');
  const [iban, setIban] = useState(formatIban(a?.iban));
  const [branchId, setBranchId] = useState(a?.branchId ?? props.branches[0]?.id ?? '');
  const [opening, setOpening] = useState(a ? tlInput(a.openingBalance) : '');
  const [openingDate, setOpeningDate] = useState(a?.openingDate ?? todayKey());
  const [currency, setCurrency] = useState<BankCurrency>(a?.currency ?? 'TRY');
  const [rate, setRate] = useState(a?.fxRate ? String(a.fxRate).replace('.', ',') : '');
  const [error, setError] = useState<string | null>(null);
  const currencyLocked = !!a && a.lineCount > 0;
  const save = useAccountMutation(
    (api, body: object) => (a ? api.patch<BankAccount>(`/finance/bank-accounts/${a.id}`, body) : api.post<BankAccount>('/finance/bank-accounts', body)),
    TREASURY_INVALIDATE,
  );
  const hint = ibanHint(iban);
  const submit = () => {
    if (!name.trim()) return setError('Hesaba bir ad verin (ör. “İş Bankası vadesiz”).');
    if (!branchId) return setError('Şube seçin.');
    if (hint) return setError(hint);
    const tl = opening.trim() ? parseTl(opening) : 0;
    if (tl === null) return setError(`Açılış bakiyesini ${currency === 'TRY' ? 'TL' : currency} olarak yazın (ör. 12.500,00 ya da -300).`);
    const fx = currency === 'TRY' || !rate.trim() ? null : parseRate(rate);
    if (currency !== 'TRY' && rate.trim() && fx === null) return setError('Kuru 1 birim dövizin TL karşılığı olarak yazın (ör. 32,5).');
    setError(null);
    save.mutate(
      {
        name: name.trim(),
        bankName: bankName.trim() || null,
        iban: iban.replace(/\s+/g, '').toUpperCase() || null,
        branchId,
        openingBalance: Math.round(tl * 100),
        openingDate,
        ...(!a || a.currency !== currency ? { currency } : {}),
        ...(currency !== 'TRY' && (fx !== (a?.fxRate ?? null)) ? { fxRate: fx } : {}),
      },
      {
        onSuccess: (saved) => {
          props.onSaved(saved);
          props.onClose();
        },
      },
    );
  };
  return (
    <Dialog open onClose={props.onClose} maxWidth="sm" fullWidth>
      <DialogTitle>{a ? 'Banka hesabını düzenle' : 'Banka hesabı ekle'}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <TextField size="small" label="Hesap adı" value={name} onChange={(e) => setName(e.target.value)} required autoFocus fullWidth slotProps={{ htmlInput: { maxLength: 80 } }} />
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <TextField size="small" label="Banka" value={bankName} onChange={(e) => setBankName(e.target.value)} fullWidth slotProps={{ htmlInput: { maxLength: 80 } }} />
            <TextField select size="small" label="Şube" value={branchId} onChange={(e) => setBranchId(e.target.value)} required fullWidth>
              {props.branches.map((b) => (
                <MenuItem key={b.id} value={b.id}>
                  {b.name}
                </MenuItem>
              ))}
            </TextField>
          </Stack>
          <TextField
            size="small"
            label="IBAN"
            value={iban}
            onChange={(e) => setIban(e.target.value)}
            fullWidth
            error={!!hint}
            helperText={hint ?? 'Boşluklu yazabilirsiniz; kaydederken düzenlenir.'}
            slotProps={{ htmlInput: { maxLength: 40, autoCapitalize: 'characters' } }}
          />
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <TextField
              select
              size="small"
              label="Para birimi"
              value={currency}
              onChange={(e) => setCurrency(e.target.value as BankCurrency)}
              disabled={currencyLocked}
              helperText={currencyLocked ? 'Ekstre satırı olan hesabın para birimi değişmez.' : undefined}
              fullWidth
            >
              {BANK_CURRENCIES.map((c) => (
                <MenuItem key={c} value={c}>
                  {CURRENCY_LABEL[c]}
                </MenuItem>
              ))}
            </TextField>
            {currency !== 'TRY' && (
              <TextField
                size="small"
                label={`Kur (1 ${currency} = ? TL)`}
                value={rate}
                onChange={(e) => setRate(e.target.value)}
                fullWidth
                helperText={a?.fxRateDate ? `Son kur ${fmtDate(a.fxRateDate)} günü girildi. Kur elle girilir; otomatik çekilmez.` : 'Kur elle girilir; otomatik çekilmez. TL karşılığı ve eşlemeler bu kurla hesaplanır.'}
                slotProps={{ htmlInput: { inputMode: 'decimal' } }}
              />
            )}
          </Stack>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <MoneyField label={currency === 'TRY' ? 'Açılış bakiyesi' : `Açılış bakiyesi (${currency})`} value={opening} onChange={setOpening} fullWidth helperText="Bu tarihteki banka bakiyesi; eksi olabilir." />
            <DayField label="Açılış tarihi" value={openingDate} onChange={setOpeningDate} fullWidth />
          </Stack>
          {error && <Alert severity="error">{error}</Alert>}
          <ErrorAlert error={save.error} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={props.onClose}>Vazgeç</Button>
        <Button variant="contained" onClick={submit} disabled={save.isPending}>
          Kaydet
        </Button>
      </DialogActions>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Hesap kartı
// ---------------------------------------------------------------------------

function AccountCard(props: { account: BankAccount; selected: boolean; onSelect(): void; onEdit(): void; onArchive(): void }) {
  const a = props.account;
  return (
    <Card variant="outlined" sx={{ height: '100%', borderColor: props.selected ? 'primary.main' : undefined, borderWidth: props.selected ? 2 : 1, opacity: a.archived ? 0.7 : 1 }}>
      <CardActionArea onClick={props.onSelect} aria-pressed={props.selected} aria-label={`${a.name} hesabını göster`}>
        <CardContent sx={{ pb: 1 }}>
          <Stack direction="row" spacing={1} alignItems="flex-start" justifyContent="space-between">
            <Box sx={{ minWidth: 0 }}>
              <Typography sx={{ fontWeight: 650, overflowWrap: 'anywhere' }}>{a.name}</Typography>
              <Typography variant="caption" color="text.secondary">
                {[a.bankName, a.branchName].filter(Boolean).join(' · ')}
                {a.archived ? ' · arşivde' : ''}
              </Typography>
            </Box>
            {a.openCount > 0 && <Chip size="small" color="warning" label={`${a.openCount} eşlenmemiş`} />}
          </Stack>
          <Typography variant="h6" component="p" sx={{ ...NUM, mt: 1, color: a.balance < 0 ? 'error.main' : undefined }}>
            {a.currency === 'TRY' ? fmtMoney(a.balance) : fmtFx(a.balance, a.currency)}
          </Typography>
          {a.currency !== 'TRY' && (
            <Typography variant="body2" color="text.secondary" sx={NUM} data-testid="bakiye-tl">
              {a.balanceTry != null && a.fxRate ? `≈ ${fmtMoney(a.balanceTry)} · kur ${a.fxRate.toLocaleString('tr-TR', { maximumFractionDigits: 6 })}${a.fxRateDate ? ` (${fmtDate(a.fxRateDate)})` : ''}` : 'Kur girilmedi: TL karşılığı hesaplanmıyor'}
            </Typography>
          )}
          <Typography variant="caption" color="text.secondary" component="div" sx={{ ...NUM, overflowWrap: 'anywhere', whiteSpace: 'normal' }}>
            {a.iban ? formatIban(a.iban) : 'IBAN yazılmamış'}
          </Typography>
          <Typography variant="caption" color="text.secondary" component="div">
            {a.lastLineDate ? `Son hareket ${fmtDate(a.lastLineDate)} · ${a.lineCount} satır` : 'Henüz ekstre yüklenmedi'}
          </Typography>
        </CardContent>
      </CardActionArea>
      {a.canManage && (
        <Stack direction="row" spacing={0.5} sx={{ px: 1, pb: 1 }}>
          {!a.archived && (
            <Button size="small" onClick={props.onEdit} aria-label={`${a.name} hesabını düzenle`}>
              Düzenle
            </Button>
          )}
          <Button size="small" color={a.archived ? 'primary' : 'error'} onClick={props.onArchive} aria-label={`${a.name} hesabını ${a.archived ? 'arşivden çıkar' : 'arşivle'}`}>
            {a.archived ? 'Arşivden çıkar' : 'Arşivle'}
          </Button>
        </Stack>
      )}
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Öneri ve eşleme
// ---------------------------------------------------------------------------

export function suggestionBody(s: Suggestion): MatchBody {
  if (s.kind === 'PARTY') return { kind: 'PARTY', partyId: s.partyId!, ...(s.invoiceId ? { invoiceIds: [s.invoiceId] } : {}) };
  if (s.kind === 'EXPENSE') return { kind: 'EXPENSE', expenseId: s.expenseId! };
  return { kind: 'CHEQUE', chequeId: s.chequeId! };
}

function SuggestionRow(props: { line: BankLine; s: Suggestion; canApprove: boolean; busy: boolean; onConfirm(): void }) {
  const { s, line } = props;
  const [open, setOpen] = useState(false);
  const title = suggestionTitle(s, line.amount);
  return (
    <Box>
      <Stack direction="row" spacing={1} alignItems="center" useFlexGap flexWrap="wrap">
        <Tooltip title={s.reasons.join(' · ')} arrow describeChild>
          <Chip
            size="small"
            variant={s.confidence === 'LOW' ? 'outlined' : 'filled'}
            color={CONFIDENCE_COLOR[s.confidence]}
            label={`${title} · ${CONFIDENCE_LABEL[s.confidence]} %${Math.round(s.score)}`}
            onClick={() => setOpen((x) => !x)}
            aria-expanded={open}
            aria-label={`Öneri: ${title}, ${CONFIDENCE_LABEL[s.confidence].toLocaleLowerCase('tr')} güven. Nedenini göster`}
            sx={{ maxWidth: '100%', height: 'auto', '& .MuiChip-label': { whiteSpace: 'normal', py: 0.25 } }}
          />
        </Tooltip>
        {props.canApprove && (
          <Button size="small" variant={s.confidence === 'HIGH' ? 'contained' : 'outlined'} startIcon={<CheckIcon />} disabled={props.busy} onClick={props.onConfirm} aria-label={`Onayla: ${title}`}>
            Onayla
          </Button>
        )}
      </Stack>
      <Collapse in={open}>
        <Box component="ul" sx={{ m: 0, mt: 0.5, pl: 3, color: 'text.secondary', fontSize: 13 }} aria-label="Önerinin nedenleri">
          {s.reasons.map((r) => (
            <li key={r}>{r}</li>
          ))}
          {s.invoiceOpen !== undefined && <li>Faturanın açık tutarı {fmtMoney(s.invoiceOpen)}{s.invoiceDueDate ? `, vade ${fmtDate(s.invoiceDueDate)}` : ''}</li>}
        </Box>
      </Collapse>
    </Box>
  );
}

function ManualMatchDialog(props: { line: BankLine; account: BankAccount; onClose(): void }) {
  const { line, account } = props;
  const incoming = line.amount > 0;
  const [kind, setKind] = useState<MatchKind>('PARTY');
  const [partyId, setPartyId] = useState<string | null>(null);
  const [invoiceIds, setInvoiceIds] = useState<string[]>([]);
  const [remember, setRemember] = useState(!!line.counterpartyIban);
  const [expenseId, setExpenseId] = useState('');
  const [chequeId, setChequeId] = useState('');
  const [note, setNote] = useState('');
  const open = useOpenInvoices(kind === 'PARTY' ? partyId : null, incoming ? 'COLLECTION' : 'PAYMENT');
  const expenses = useExpenses({ from: shiftDay(line.date, -20), to: shiftDay(line.date, 10), branchId: line.branchId });
  const cheques = useCheques({ businessId: account.businessId, direction: incoming ? 'RECEIVED' : 'ISSUED', status: incoming ? 'PORTFOLIO' : 'ISSUED' }, kind === 'CHEQUE');
  const match = useAccountMutation((api, body: MatchBody) => api.post<BankLine>(`/finance/bank-lines/${line.id}/match`, body), TREASURY_INVALIDATE);
  const body: MatchBody | null =
    kind === 'PARTY'
      ? partyId
        ? { kind, partyId, invoiceIds: invoiceIds.length ? invoiceIds : undefined, rememberIban: line.counterpartyIban ? remember : undefined, note: note.trim() || undefined }
        : null
      : kind === 'EXPENSE'
        ? expenseId
          ? { kind, expenseId, note: note.trim() || undefined }
          : null
        : chequeId
          ? { kind, chequeId, note: note.trim() || undefined }
          : null;
  const expenseItems = (expenses.data?.items ?? []).filter(() => !incoming);
  return (
    <Dialog open onClose={props.onClose} maxWidth="sm" fullWidth>
      <DialogTitle>Elle eşle</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 0.5 }}>
          <Paper variant="outlined" sx={{ p: 1.5 }}>
            <Typography variant="body2" sx={{ fontWeight: 600, overflowWrap: 'anywhere' }}>
              {line.description}
            </Typography>
            <Typography variant="caption" color="text.secondary">
              {fmtDate(line.date)} · {incoming ? 'Giriş' : 'Çıkış'} {fmtMoney(Math.abs(line.amount))}
              {line.counterpartyName ? ` · ${line.counterpartyName}` : ''}
            </Typography>
          </Paper>
          <ToggleButtonGroup exclusive size="small" value={kind} onChange={(_, v: MatchKind | null) => v && setKind(v)} aria-label="Eşleme türü" sx={{ flexWrap: 'wrap' }}>
            <ToggleButton value="PARTY">{incoming ? 'Müşteri tahsilatı' : 'Tedarikçi ödemesi'}</ToggleButton>
            {!incoming && <ToggleButton value="EXPENSE">Gider</ToggleButton>}
            <ToggleButton value="CHEQUE">{incoming ? 'Alınan çek' : 'Verilen çek'}</ToggleButton>
          </ToggleButtonGroup>

          {kind === 'PARTY' && (
            <>
              <PartySelect
                businessId={account.businessId}
                role={incoming ? 'CUSTOMER' : 'SUPPLIER'}
                value={partyId}
                onChange={(p) => {
                  setPartyId(p?.id ?? null);
                  setInvoiceIds([]);
                }}
                label={incoming ? 'Müşteri' : 'Tedarikçi'}
                required
              />
              <Typography variant="caption" color="text.secondary">
                Onaylanınca {incoming ? 'müşteriden tahsilat' : 'tedarikçiye ödeme'} belgesi (havale / EFT) yazılır. Fatura seçmezseniz en eski vadeli açık faturaya eşlenir.
              </Typography>
              {partyId && open.isPending && <Loading rows={1} />}
              <ErrorAlert error={open.error} />
              {partyId && open.data && (
                <Box role="group" aria-label="Açık faturalar">
                  {open.data.items.length === 0 ? (
                    <Typography variant="body2" color="text.secondary">
                      Açık fatura yok; tutar cari bakiyesine yazılır.
                    </Typography>
                  ) : (
                    open.data.items.map((inv) => (
                      <FormControlLabel
                        key={inv.id}
                        sx={{ display: 'flex', alignItems: 'flex-start', mr: 0 }}
                        control={
                          <Checkbox
                            size="small"
                            checked={invoiceIds.includes(inv.id)}
                            onChange={(e) => setInvoiceIds((x) => (e.target.checked ? [...x, inv.id] : x.filter((i) => i !== inv.id)))}
                          />
                        }
                        label={
                          <Typography variant="body2" sx={{ pt: 0.75 }}>
                            {inv.documentNo} · açık {fmtMoney(inv.open)}
                            {inv.dueDate ? ` · vade ${fmtDate(inv.dueDate)}` : ''}
                            {inv.overdue ? ' · gecikmiş' : ''}
                          </Typography>
                        }
                      />
                    ))
                  )}
                </Box>
              )}
              {line.counterpartyIban && (
                <FormControlLabel
                  control={<Checkbox checked={remember} onChange={(e) => setRemember(e.target.checked)} />}
                  label={`IBAN'ı hatırla (${formatIban(line.counterpartyIban)})`}
                  sx={{ '& .MuiFormControlLabel-label': { overflowWrap: 'anywhere' } }}
                />
              )}
            </>
          )}

          {kind === 'EXPENSE' && (
            <>
              {expenses.isPending && <Loading rows={1} />}
              <ErrorAlert error={expenses.error} />
              {expenses.data && (
                <TextField select size="small" label="Gider kaydı" value={expenseId} onChange={(e) => setExpenseId(e.target.value)} helperText="İşlem tarihinin 20 gün öncesi ile 10 gün sonrası arasındaki giderler." required>
                  {expenseItems.length === 0 && (
                    <MenuItem value="" disabled>
                      Bu aralıkta gider yok
                    </MenuItem>
                  )}
                  {expenseItems.map((x) => (
                    <MenuItem key={x.id} value={x.id}>
                      {fmtDate(x.businessDate)} · {x.categoryName}
                      {x.supplierName ? ` · ${x.supplierName}` : ''} · {fmtMoney(x.amount)}
                    </MenuItem>
                  ))}
                </TextField>
              )}
            </>
          )}

          {kind === 'CHEQUE' && (
            <>
              {cheques.isPending && <Loading rows={1} />}
              <ErrorAlert error={cheques.error} />
              {cheques.data && (
                <TextField
                  select
                  size="small"
                  label={incoming ? 'Portföydeki çek' : 'Ödenecek çek'}
                  value={chequeId}
                  onChange={(e) => setChequeId(e.target.value)}
                  helperText={incoming ? 'Onaylanınca çek “tahsil edildi” olur.' : 'Onaylanınca çek “ödendi” olur.'}
                  required
                >
                  {cheques.data.items.length === 0 && (
                    <MenuItem value="" disabled>
                      Uygun çek yok
                    </MenuItem>
                  )}
                  {cheques.data.items.map((c) => (
                    <MenuItem key={c.id} value={c.id}>
                      {c.serialNo} · {c.partyName} · {fmtMoney(c.amount)} · vade {fmtDate(c.dueDate)}
                    </MenuItem>
                  ))}
                </TextField>
              )}
            </>
          )}

          <TextField size="small" label="Not (isteğe bağlı)" value={note} onChange={(e) => setNote(e.target.value)} multiline minRows={1} slotProps={{ htmlInput: { maxLength: 300 } }} />
          <ErrorAlert error={match.error} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={props.onClose}>Vazgeç</Button>
        <Button variant="contained" disabled={!body || match.isPending} onClick={() => body && match.mutate(body, { onSuccess: props.onClose })}>
          Eşle
        </Button>
      </DialogActions>
    </Dialog>
  );
}

function IgnoreDialog(props: { line: BankLine; onClose(): void }) {
  const [note, setNote] = useState('');
  const ignore = useAccountMutation((api, n: string) => api.post<BankLine>(`/finance/bank-lines/${props.line.id}/ignore`, { note: n }), TREASURY_INVALIDATE);
  const ok = note.trim().length >= 3;
  return (
    <Dialog open onClose={props.onClose} maxWidth="xs" fullWidth>
      <DialogTitle>Satır yok sayılsın mı?</DialogTitle>
      <DialogContent>
        <Typography variant="body2" sx={{ mb: 2 }}>
          {props.line.description} · {fmtMoney(props.line.amount)}. Yok sayılan satır cariye ya da gidere yazılmaz; virman, kendi hesaplar arası aktarım gibi hareketler için kullanın.
        </Typography>
        <TextField
          size="small"
          label="Not"
          value={note}
          onChange={(e) => setNote(e.target.value)}
          required
          fullWidth
          multiline
          minRows={2}
          autoFocus
          helperText="Zorunlu, en az 3 karakter (ör. Kendi hesaplar arası virman)."
          slotProps={{ htmlInput: { maxLength: 300 } }}
        />
        <ErrorAlert error={ignore.error} />
      </DialogContent>
      <DialogActions>
        <Button onClick={props.onClose}>Vazgeç</Button>
        <Button variant="contained" disabled={!ok || ignore.isPending} onClick={() => ignore.mutate(note.trim(), { onSuccess: props.onClose })}>
          Yok say
        </Button>
      </DialogActions>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Satırdan gider (s-finans)
// ---------------------------------------------------------------------------

/** Eşleşmeyen çıkış satırından gider kaydı açar; açılan gider satırla eşlenmiş sayılır. */
export function LineExpenseDialog(props: { line: BankLine; account: BankAccount; onClose(): void }) {
  const { line, account } = props;
  const cats = useFinanceCategories(account.businessId);
  const { branches } = useLedgerBranches();
  const sameBusiness = branches.filter((b) => b.businessId === account.businessId);
  const [categoryId, setCategoryId] = useState('');
  const [branchId, setBranchId] = useState(account.branchId);
  const [description, setDescription] = useState(line.description.slice(0, 200));
  const [supplierName, setSupplierName] = useState(line.counterpartyName ?? '');
  const create = useAccountMutation(
    (api, body: object) => api.post<BankLine>(`/finance/bank-lines/${line.id}/expense`, body),
    TREASURY_INVALIDATE,
  );
  const fx = account.currency !== 'TRY';
  const items = (cats.data?.items ?? []).filter((c) => !c.archivedAt);
  return (
    <Dialog open onClose={props.onClose} maxWidth="sm" fullWidth>
      <DialogTitle>Satırdan gider kaydı aç</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <Typography variant="body2" color="text.secondary">
            {fmtDate(line.date)} · {fx ? fmtFx(-line.amount, account.currency) : fmtMoney(-line.amount)}
            {fx ? (account.fxRate ? ` · güncel kurla ≈ ${fmtMoney(Math.round(-line.amount * account.fxRate))}` : ' · hesapta kur yok: önce kur girin') : ''}. Gider banka havalesi olarak bu tarihe yazılır ve satır bu giderle eşlenmiş sayılır. Eşlemeyi geri alırsanız gider de silinir.
          </Typography>
          <TextField select size="small" label="Gider kategorisi" value={categoryId} onChange={(e) => setCategoryId(e.target.value)} required fullWidth>
            {items.map((c) => (
              <MenuItem key={c.id} value={c.id}>
                {c.name}
              </MenuItem>
            ))}
          </TextField>
          <TextField select size="small" label="Şube" value={branchId} onChange={(e) => setBranchId(e.target.value)} fullWidth>
            {(sameBusiness.length ? sameBusiness : [{ id: account.branchId, name: account.branchName }]).map((b) => (
              <MenuItem key={b.id} value={b.id}>
                {b.name}
              </MenuItem>
            ))}
          </TextField>
          <TextField size="small" label="Açıklama" value={description} onChange={(e) => setDescription(e.target.value)} fullWidth slotProps={{ htmlInput: { maxLength: 200 } }} />
          <TextField size="small" label="Tedarikçi / alıcı" value={supplierName} onChange={(e) => setSupplierName(e.target.value)} fullWidth slotProps={{ htmlInput: { maxLength: 120 } }} />
          <ErrorAlert error={create.error ?? cats.error} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={props.onClose}>Vazgeç</Button>
        <Button
          variant="contained"
          disabled={!categoryId || create.isPending || (fx && !account.fxRate)}
          onClick={() =>
            create.mutate(
              { categoryId, branchId, description: description.trim() || undefined, supplierName: supplierName.trim() || undefined },
              { onSuccess: props.onClose },
            )
          }
        >
          Gider aç
        </Button>
      </DialogActions>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Satır listesi
// ---------------------------------------------------------------------------

const eligible = (l: BankLine) => l.status === 'OPEN' && l.suggestions[0]?.confidence === 'HIGH';

function LineCard(props: {
  line: BankLine;
  account: BankAccount;
  selected: boolean;
  onToggle(): void;
  confirming: boolean;
  onConfirm(s: Suggestion): void;
  onManual(): void;
  onIgnore(): void;
  onUnmatch(): void;
  onExpense?(): void;
}) {
  const { line, account } = props;
  const canSelect = account.canApprove && eligible(line);
  const canUndo = line.status === 'MATCHED' ? account.canApprove : line.status === 'IGNORED' ? account.canManage || account.canApprove : false;
  return (
    <Paper variant="outlined" component="li" sx={{ listStyle: 'none', p: 1.5 }} aria-label={`${fmtDate(line.date)} ${line.description} ${fmtMoney(line.amount)}`}>
      <Stack direction="row" spacing={1} alignItems="flex-start">
        {account.canApprove && (
          <Checkbox
            size="small"
            checked={props.selected}
            disabled={!canSelect}
            onChange={props.onToggle}
            sx={{ p: 0.5, mt: -0.25 }}
            slotProps={{ input: { 'aria-label': canSelect ? `${line.description} satırını seç` : 'Seçilemez: güçlü öneri yok' } }}
          />
        )}
        <Box sx={{ minWidth: 0, flex: 1 }}>
          <Stack direction="row" justifyContent="space-between" spacing={1}>
            <Box sx={{ minWidth: 0 }}>
              <Typography variant="body2" sx={{ fontWeight: 600, overflowWrap: 'anywhere' }}>
                {line.description}
              </Typography>
              <Typography variant="caption" color="text.secondary" component="div" sx={{ overflowWrap: 'anywhere' }}>
                {fmtDate(line.date)}
                {line.counterpartyName ? ` · ${line.counterpartyName}` : ''}
                {line.counterpartyIban ? ` · ${formatIban(line.counterpartyIban)}` : ''}
                {line.reference ? ` · ${line.reference}` : ''}
              </Typography>
            </Box>
            <Box sx={{ textAlign: 'right', flexShrink: 0 }}>
              <Typography variant="body2" sx={{ ...NUM, fontWeight: 650, color: line.amount < 0 ? 'error.main' : 'success.main' }}>
                {line.amount > 0 ? '+' : ''}
                {account.currency === 'TRY' ? fmtMoney(line.amount) : fmtFx(line.amount, account.currency)}
              </Typography>
              {account.currency !== 'TRY' && line.amountTry != null && (
                <Typography variant="caption" color="text.secondary" component="div" sx={NUM}>
                  ≈ {fmtMoney(line.amountTry)}
                  {line.fxRate ? ` (kur ${line.fxRate.toLocaleString('tr-TR', { maximumFractionDigits: 6 })})` : ''}
                </Typography>
              )}
              {line.balance !== null && (
                <Typography variant="caption" color="text.secondary" sx={NUM}>
                  Bakiye {account.currency === 'TRY' ? fmtMoney(line.balance) : fmtFx(line.balance, account.currency)}
                </Typography>
              )}
            </Box>
          </Stack>

          {line.status === 'OPEN' ? (
            <Stack spacing={0.75} sx={{ mt: 1 }}>
              {line.suggestions.length === 0 && (
                <Typography variant="caption" color="text.secondary">
                  Öneri bulunamadı: elle eşleyin ya da yok sayın.
                </Typography>
              )}
              {line.suggestions.map((s) => (
                <SuggestionRow key={s.key} line={line} s={s} canApprove={account.canApprove} busy={props.confirming} onConfirm={() => props.onConfirm(s)} />
              ))}
              <Stack direction="row" spacing={1}>
                {account.canApprove && (
                  <Button size="small" onClick={props.onManual} aria-label={`${line.description} satırını elle eşle`}>
                    Elle eşle
                  </Button>
                )}
                {account.canManage && line.amount < 0 && props.onExpense && (
                  <Button size="small" onClick={props.onExpense} aria-label={`${line.description} satırından gider aç`}>
                    Gider aç
                  </Button>
                )}
                {account.canManage && (
                  <Button size="small" color="inherit" onClick={props.onIgnore} aria-label={`${line.description} satırını yok say`}>
                    Yok say
                  </Button>
                )}
              </Stack>
            </Stack>
          ) : (
            <Stack direction="row" spacing={1} alignItems="center" useFlexGap flexWrap="wrap" sx={{ mt: 1 }}>
              <StatusBadge status={LINE_STATUS_BADGE[line.status]} label={LINE_STATUS_LABEL[line.status]} />
              {line.match && (
                <Typography variant="caption" color="text.secondary" sx={{ overflowWrap: 'anywhere' }}>
                  {line.match.kind !== 'IGNORED' ? `${MATCH_KIND_LABEL[line.match.kind]}: ` : ''}
                  {matchTitle(line.match)}
                  {line.match.note ? ` · “${line.match.note}”` : ''}
                  {line.match.expenseCreated ? ' · gider bu satırdan açıldı' : ''} · {line.match.byName}, {fmtDateTime(line.match.at)}
                </Typography>
              )}
              {canUndo && (
                <Button size="small" color="warning" onClick={props.onUnmatch} aria-label={`${line.description} eşlemesini geri al`}>
                  Geri al
                </Button>
              )}
            </Stack>
          )}
        </Box>
      </Stack>
    </Paper>
  );
}

function LinesPanel({ account }: { account: BankAccount }) {
  const [status, setStatus] = useState<LineStatus | 'ALL'>('OPEN');
  const [direction, setDirection] = useState<'' | 'IN' | 'OUT'>('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [q, setQ] = useState('');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [rememberAll, setRememberAll] = useState(true);
  const [manual, setManual] = useState<BankLine | null>(null);
  const [expensing, setExpensing] = useState<BankLine | null>(null);
  const [ignoring, setIgnoring] = useState<BankLine | null>(null);
  const [undoing, setUndoing] = useState<BankLine | null>(null);
  const [bulkResult, setBulkResult] = useState<{ confirmed: number; skipped: { lineId: string; reason: string }[] } | null>(null);
  const filter: LineFilter = { bankAccountId: account.id, status, direction, from, to, q: q.trim() };
  const list = useBankLines(filter);
  const confirm = useAccountMutation((api, v: { id: string; body: MatchBody }) => api.post<BankLine>(`/finance/bank-lines/${v.id}/match`, v.body), TREASURY_INVALIDATE);
  const bulk = useAccountMutation(
    (api, body: { lineIds: string[]; rememberIban: boolean }) => api.post<{ confirmed: number; skipped: { lineId: string; reason: string }[] }>('/finance/bank-lines/confirm', body),
    TREASURY_INVALIDATE,
  );
  const unmatch = useAccountMutation((api, v: { id: string; reason: string }) => api.post<BankLine>(`/finance/bank-lines/${v.id}/unmatch`, { reason: v.reason }), TREASURY_INVALIDATE);
  const data = list.data;
  const items = data?.items ?? [];
  const eligibleIds = useMemo(() => items.filter(eligible).map((l) => l.id), [items]);
  const chosen = [...selected].filter((id) => eligibleIds.includes(id));
  const toggle = (id: string) => setSelected((s) => {
    const n = new Set(s);
    if (n.has(id)) n.delete(id);
    else n.add(id);
    return n;
  });
  const lineName = (id: string) => items.find((l) => l.id === id)?.description ?? 'Satır';

  return (
    <>
      <Stack direction="row" spacing={1.5} useFlexGap flexWrap="wrap" sx={{ mb: 2 }} role="group" aria-label="Satır süzgeçleri">
        <TextField select size="small" label="Durum" value={status} onChange={(e) => setStatus(e.target.value as LineStatus | 'ALL')} sx={{ minWidth: 150 }}>
          <MenuItem value="OPEN">Eşlenmedi</MenuItem>
          <MenuItem value="MATCHED">Eşlendi</MenuItem>
          <MenuItem value="IGNORED">Yok sayıldı</MenuItem>
          <MenuItem value="ALL">Hepsi</MenuItem>
        </TextField>
        <TextField select size="small" label="Yön" value={direction} onChange={(e) => setDirection(e.target.value as '' | 'IN' | 'OUT')} sx={{ minWidth: 130 }}>
          <MenuItem value="">Giriş ve çıkış</MenuItem>
          <MenuItem value="IN">Giriş</MenuItem>
          <MenuItem value="OUT">Çıkış</MenuItem>
        </TextField>
        <DayField label="Başlangıç" value={from} onChange={setFrom} max={to || undefined} />
        <DayField label="Bitiş" value={to} onChange={setTo} min={from || undefined} />
        <TextField size="small" label="Ara" placeholder="Açıklama, karşı taraf, IBAN" value={q} onChange={(e) => setQ(e.target.value)} sx={{ minWidth: 200, flex: { xs: '1 1 100%', sm: '0 1 auto' } }} slotProps={{ htmlInput: { maxLength: 80 } }} />
      </Stack>
      {list.isPending && <Loading />}
      <ErrorAlert error={list.error} />
      {data && (
        <>
          <Grid container spacing={1.5} sx={{ mb: 2 }}>
            <Grid size={{ xs: 6, md: 3 }}>
              <StatTile label="Giriş" value={fmtMoney(data.totals.inflow)} note={`${data.totals.count} satır`} />
            </Grid>
            <Grid size={{ xs: 6, md: 3 }}>
              <StatTile label="Çıkış" value={fmtMoney(data.totals.outflow)} />
            </Grid>
            <Grid size={{ xs: 6, md: 3 }}>
              <StatTile label="Eşlenmemiş" value={String(data.totals.open)} />
            </Grid>
            <Grid size={{ xs: 6, md: 3 }}>
              <StatTile label="Eşlenen / yok sayılan" value={`${data.totals.matched} / ${data.totals.ignored}`} />
            </Grid>
          </Grid>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} justifyContent="space-between" alignItems={{ sm: 'center' }} sx={{ mb: 1 }}>
            {account.canApprove && eligibleIds.length > 0 ? (
              <Stack direction="row" spacing={1} alignItems="center" useFlexGap flexWrap="wrap" role="group" aria-label="Toplu onay">
                <Button size="small" onClick={() => setSelected(chosen.length === eligibleIds.length ? new Set() : new Set(eligibleIds))}>
                  {chosen.length === eligibleIds.length ? 'Seçimi kaldır' : `Güçlü önerilerin hepsini seç (${eligibleIds.length})`}
                </Button>
                <FormControlLabel control={<Checkbox size="small" checked={rememberAll} onChange={(e) => setRememberAll(e.target.checked)} />} label="IBAN'ları hatırla" />
                <Button
                  size="small"
                  variant="contained"
                  startIcon={<CheckIcon />}
                  disabled={chosen.length === 0 || bulk.isPending}
                  onClick={() =>
                    bulk.mutate(
                      { lineIds: chosen.slice(0, 200), rememberIban: rememberAll },
                      {
                        onSuccess: (r) => {
                          setBulkResult(r);
                          setSelected(new Set());
                        },
                      },
                    )
                  }
                >
                  Seçilenleri onayla{chosen.length ? ` (${chosen.length})` : ''}
                </Button>
              </Stack>
            ) : (
              <Typography variant="body2" color="text.secondary">
                {data.truncated ? 'Liste çok uzun: en yeni 1000 satır gösteriliyor. Tarih süzgeciyle daraltın.' : 'Yeni tarihli satırlar önce.'}
              </Typography>
            )}
            <ExportButtons path={`/finance/bank-lines/export${financeQs(filter)}`} name={`banka-${account.name}`} disabled={items.length === 0} />
          </Stack>
          {bulkResult && (
            <Alert severity={bulkResult.skipped.length ? 'warning' : 'success'} sx={{ mb: 1 }} onClose={() => setBulkResult(null)}>
              {bulkResult.confirmed} satır onaylandı.
              {bulkResult.skipped.length > 0 && ` ${bulkResult.skipped.length} satır atlandı: ${bulkResult.skipped.slice(0, 3).map((s) => `${lineName(s.lineId)} (${s.reason})`).join('; ')}`}
            </Alert>
          )}
          <ErrorAlert error={bulk.error ?? confirm.error} />
          {items.length === 0 ? (
            <EmptyState
              title={status === 'OPEN' && !q && !from && !to && !direction ? (account.lineCount ? 'Eşlenecek satır kalmadı' : 'Bu hesapta henüz satır yok') : 'Süzgeçlere uyan satır yok'}
              text={
                account.lineCount
                  ? 'Durum süzgecini “Hepsi” yaparak eşlenmiş ve yok sayılmış satırları görebilirsiniz.'
                  : 'Bankanızın internet şubesinden hesap hareketlerini Excel ya da CSV olarak indirip “Ekstre içe aktar” ile yükleyin; satırlar cari, gider ve çeklerle eşlenmek üzere burada listelenir.'
              }
            />
          ) : (
            <Stack component="ul" spacing={1} sx={{ p: 0, m: 0 }} aria-label="Ekstre satırları">
              {items.map((l) => (
                <LineCard
                  key={l.id}
                  line={l}
                  account={account}
                  selected={selected.has(l.id)}
                  onToggle={() => toggle(l.id)}
                  confirming={confirm.isPending}
                  onConfirm={(s) => confirm.mutate({ id: l.id, body: suggestionBody(s) })}
                  onManual={() => setManual(l)}
                  onIgnore={() => setIgnoring(l)}
                  onUnmatch={() => setUndoing(l)}
                  onExpense={() => setExpensing(l)}
                />
              ))}
            </Stack>
          )}
        </>
      )}
      {manual && <ManualMatchDialog line={manual} account={account} onClose={() => setManual(null)} />}
      {ignoring && <IgnoreDialog line={ignoring} onClose={() => setIgnoring(null)} />}
      {expensing && <LineExpenseDialog line={expensing} account={account} onClose={() => setExpensing(null)} />}
      {undoing && (
        <ReasonDialog
          open
          title="Eşleme geri alınsın mı?"
          text={
            undoing.match?.expenseCreated
              ? 'Bu satırdan açılan gider kaydı silinir ve satır yeniden eşlenmemiş olur.'
              : undoing.status === 'MATCHED'
              ? 'Bu eşlemeyle yazılan ödeme ya da tahsilat belgesi iptal edilir, cari bakiyesi eski haline döner ve satır yeniden eşlenmemiş olur.'
              : 'Satır yeniden eşlenmemiş olur.'
          }
          confirmLabel="Geri al"
          danger
          busy={unmatch.isPending}
          error={unmatch.error}
          onConfirm={(reason) => unmatch.mutate({ id: undoing.id, reason }, { onSuccess: () => setUndoing(null) })}
          onClose={() => {
            unmatch.reset();
            setUndoing(null);
          }}
        />
      )}
    </>
  );
}

// ---------------------------------------------------------------------------
// Sayfa
// ---------------------------------------------------------------------------

export function BankAccountsPage() {
  const scope = useLedgerBranches();
  const businessId = scope.businessId;
  const [showArchived, setShowArchived] = useState(false);
  const accounts = useBankAccounts(businessId, showArchived);
  const [pickedId, setPickedId] = useState('');
  const [panel, setPanel] = useState<Panel>('lines');
  const [editing, setEditing] = useState<BankAccount | 'new' | null>(null);
  const [archiving, setArchiving] = useState<BankAccount | null>(null);
  const [importing, setImporting] = useState(false);
  const archive = useAccountMutation((api, a: BankAccount) => api.post<BankAccount>(`/finance/bank-accounts/${a.id}/archive`, { archived: !a.archived }), TREASURY_INVALIDATE);

  const items = accounts.data ?? [];
  const current = items.find((a) => a.id === pickedId) ?? items.find((a) => !a.archived) ?? items[0];
  const manageBranches = scope.branches.filter((b) => b.businessId === businessId && b.canDefine).map((b) => ({ id: b.id, name: b.name }));
  const canAdd = manageBranches.length > 0;
  const canManageBusiness = scope.businesses.find((b) => b.id === businessId)?.canManageDefinitions ?? false;
  const total = items.filter((a) => !a.archived).reduce((s, a) => s + a.balance, 0);
  const openTotal = items.filter((a) => !a.archived).reduce((s, a) => s + a.openCount, 0);

  return (
    <>
      <PageHeader
        title="Banka hesapları"
        subtitle="Ekstreyi yükleyin; her hareket için cari, gider ya da çek önerisini görüp tek tıkla onaylayın."
        action={
          <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap">
            {current?.canManage && !current.archived && (
              <Button variant="outlined" startIcon={<UploadFileIcon />} onClick={() => setImporting(true)}>
                Ekstre içe aktar
              </Button>
            )}
            {canAdd && (
              <Button variant="contained" startIcon={<AddIcon />} onClick={() => setEditing('new')}>
                Hesap ekle
              </Button>
            )}
          </Stack>
        }
      />
      <Stack direction="row" spacing={1.5} useFlexGap flexWrap="wrap" sx={{ mb: 2 }} role="group" aria-label="Süzgeçler">
        <BusinessSelect businesses={scope.businesses} value={businessId} onChange={scope.setBusinessId} />
        <FormControlLabel control={<Checkbox checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} />} label="Arşivdekiler de" />
      </Stack>
      {(scope.scope.isPending || (accounts.isPending && !!businessId)) && <Loading />}
      <ErrorAlert error={scope.scope.error ?? accounts.error} />

      {scope.scope.data && !businessId && <EmptyState title="Erişebildiğiniz işletme yok" text="Banka hesapları işletme düzeyinde tutulur; yetkili kişiden finans izni isteyin." />}

      {accounts.data && items.length === 0 && (
        <EmptyState
          icon={<AccountBalanceIcon />}
          title="Henüz banka hesabı yok"
          text="Vadesiz hesaplarınızı ekleyin, ardından bankadan indirdiğiniz ekstreyi yükleyin. Gelen ve giden paralar cari, gider ve çeklerle eşlenir; bakiye ve nakit akışı kendiliğinden güncellenir."
          action={
            canAdd && (
              <Button variant="contained" startIcon={<AddIcon />} onClick={() => setEditing('new')}>
                Hesap ekle
              </Button>
            )
          }
        />
      )}

      {items.length > 0 && current && (
        <>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
            Toplam bakiye {fmtMoney(total)}
            {openTotal ? ` · ${openTotal} eşlenmemiş satır` : ''}
          </Typography>
          <Grid container spacing={1.5} sx={{ mb: 2 }} role="list" aria-label="Banka hesapları">
            {items.map((a) => (
              <Grid key={a.id} size={{ xs: 12, sm: 6, md: 4 }} role="listitem">
                <AccountCard
                  account={a}
                  selected={a.id === current.id}
                  onSelect={() => setPickedId(a.id)}
                  onEdit={() => setEditing(a)}
                  onArchive={() => setArchiving(a)}
                />
              </Grid>
            ))}
          </Grid>
          <Tabs value={panel} onChange={(_, v: Panel) => setPanel(v)} variant="scrollable" allowScrollButtonsMobile sx={{ mb: 2, borderBottom: 1, borderColor: 'divider' }} aria-label={`${current.name} bölümleri`}>
            <Tab value="lines" label={`Ekstre satırları${current.openCount ? ` (${current.openCount})` : ''}`} />
            <Tab value="imports" label="İçe aktarmalar" />
            <Tab value="ibans" label="Bilinen IBAN'lar" />
          </Tabs>
          {panel === 'lines' && <LinesPanel key={current.id} account={current} />}
          {panel === 'imports' && <ImportsPanel key={current.id} account={current} />}
          {panel === 'ibans' && businessId && <KnownIbansPanel businessId={businessId} canManage={canManageBusiness || current.canManage} />}
        </>
      )}

      {editing && (
        <AccountDialog
          key={editing === 'new' ? 'new' : editing.id}
          account={editing === 'new' ? null : editing}
          branches={editing !== 'new' && !manageBranches.some((b) => b.id === editing.branchId) ? [...manageBranches, { id: editing.branchId, name: editing.branchName }] : manageBranches}
          onClose={() => setEditing(null)}
          onSaved={(a) => setPickedId(a.id)}
        />
      )}
      {importing && current && <ImportWizard account={current} onClose={() => setImporting(false)} />}
      <ConfirmDialog
        open={!!archiving}
        title={archiving?.archived ? 'Hesap arşivden çıkarılsın mı?' : 'Hesap arşivlensin mi?'}
        text={
          archiving
            ? archiving.archived
              ? `${archiving.name} yeniden listede görünür ve ekstre yüklenebilir.`
              : `${archiving.name} listeden ve hazine toplamından çıkar. Satırları ve eşlemeleri silinmez; istediğiniz zaman geri alabilirsiniz.`
            : ''
        }
        confirmLabel={archiving?.archived ? 'Arşivden çıkar' : 'Arşivle'}
        danger={!archiving?.archived}
        busy={archive.isPending}
        error={archive.error}
        onConfirm={() => archiving && archive.mutate(archiving, { onSuccess: () => setArchiving(null) })}
        onClose={() => {
          archive.reset();
          setArchiving(null);
        }}
      />
    </>
  );
}
