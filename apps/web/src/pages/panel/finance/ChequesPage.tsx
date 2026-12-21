/**
 * Çek ve senet portföyü: alınan / verilen sekmeleri, özet kutucukları,
 * durum süzgeci, vade takvimi (vadesi geçmiş, bu hafta, bu ay, sonra),
 * kayıt penceresi, ayrıntı (geçmiş, cari etkisi, oluşan belge) ve
 * sunucunun izin verdiği durum geçişleri. Cariyi etkiler: INVOICE_APPROVE.
 */
import AddIcon from '@mui/icons-material/Add';
import {
  Alert,
  Box,
  Button,
  Card,
  CardActionArea,
  CardContent,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Grid,
  MenuItem,
  Stack,
  Tab,
  Tabs,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from '@mui/material';
import { useState } from 'react';
import { Link as RouterLink, useSearchParams } from 'react-router-dom';

import { EmptyState, ErrorAlert, Loading, PageHeader } from '../../../components/common';
import { StatTile, StatusBadge } from '../../../components/ui';
import { type FinanceDocument, financeQs, kurusOf } from '../../../lib/finance';
import { fmtDate, fmtDateTime, fmtMoney } from '../../../lib/format';
import { invoicePath, partyPath } from '../../../lib/ledger';
import { useAccountMutation } from '../../../lib/queries';
import {
  type Cheque,
  type ChequeDetail,
  type ChequeDirection,
  type ChequeStatus,
  CHEQUE_STATUS_BADGE,
  CHEQUE_STATUS_LABEL,
  CHEQUE_STATUSES_OF,
  chequeIsOpen,
  daysText,
  DUE_BUCKET_LABEL,
  groupByDue,
  type Instrument,
  INSTRUMENT_LABEL,
  TREASURY_INVALIDATE,
  useBankAccounts,
  useCheque,
  useCheques,
} from '../../../lib/treasury';
import { DayField, Documents, ExportButtons, MoneyField, todayKey } from './common';
import { BusinessSelect, NUM, PartySelect, useLedgerBranches } from './ledgerCommon';

type View = 'calendar' | 'list';

// ---------------------------------------------------------------------------
// Kayıt penceresi
// ---------------------------------------------------------------------------

function ChequeFormDialog(props: { direction: ChequeDirection; businessId: string; branches: { id: string; name: string }[]; onClose(): void; onSaved(c: ChequeDetail): void }) {
  const received = props.direction === 'RECEIVED';
  const [instrument, setInstrument] = useState<Instrument>('CHEQUE');
  const [branchId, setBranchId] = useState(props.branches[0]?.id ?? '');
  const [partyId, setPartyId] = useState<string | null>(null);
  const [serialNo, setSerialNo] = useState('');
  const [bankName, setBankName] = useState('');
  const [drawerName, setDrawerName] = useState('');
  const [amount, setAmount] = useState('');
  const [issueDate, setIssueDate] = useState(todayKey());
  const [dueDate, setDueDate] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const save = useAccountMutation((api, body: object) => api.post<ChequeDetail>('/finance/cheques', body), TREASURY_INVALIDATE);
  const submit = () => {
    const kurus = kurusOf(amount);
    if (!branchId) return setError('Şube seçin.');
    if (!partyId) return setError(received ? 'Çeki veren müşteriyi seçin.' : 'Çekin verildiği tedarikçiyi seçin.');
    if (!serialNo.trim()) return setError('Seri numarasını yazın.');
    if (!kurus) return setError('Tutarı TL olarak yazın.');
    if (!dueDate) return setError('Vade tarihini seçin.');
    if (dueDate < issueDate) return setError('Vade, düzenleme tarihinden önce olamaz.');
    setError(null);
    save.mutate(
      {
        branchId,
        direction: props.direction,
        instrument,
        partyId,
        serialNo: serialNo.trim(),
        bankName: instrument === 'CHEQUE' ? bankName.trim() || undefined : undefined,
        drawerName: drawerName.trim() || undefined,
        amount: kurus,
        issueDate,
        dueDate,
        note: note.trim() || undefined,
      },
      {
        onSuccess: (c) => {
          props.onSaved(c);
          props.onClose();
        },
      },
    );
  };
  return (
    <Dialog open onClose={props.onClose} maxWidth="sm" fullWidth>
      <DialogTitle>{received ? 'Alınan çek / senet kaydı' : 'Verilen çek / senet kaydı'}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <ToggleButtonGroup exclusive size="small" value={instrument} onChange={(_, v: Instrument | null) => v && setInstrument(v)} aria-label="Belge türü">
            <ToggleButton value="CHEQUE">Çek</ToggleButton>
            <ToggleButton value="NOTE">Senet</ToggleButton>
          </ToggleButtonGroup>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <PartySelect businessId={props.businessId} role={received ? 'CUSTOMER' : 'SUPPLIER'} value={partyId} onChange={(p) => setPartyId(p?.id ?? null)} label={received ? 'Müşteri (veren)' : 'Tedarikçi (alan)'} required />
            <TextField select size="small" label="Şube" value={branchId} onChange={(e) => setBranchId(e.target.value)} required fullWidth>
              {props.branches.map((b) => (
                <MenuItem key={b.id} value={b.id}>
                  {b.name}
                </MenuItem>
              ))}
            </TextField>
          </Stack>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <TextField size="small" label="Seri no" value={serialNo} onChange={(e) => setSerialNo(e.target.value)} required fullWidth slotProps={{ htmlInput: { maxLength: 40 } }} />
            <MoneyField label="Tutar" value={amount} onChange={setAmount} required fullWidth />
          </Stack>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            {instrument === 'CHEQUE' && <TextField size="small" label="Banka" value={bankName} onChange={(e) => setBankName(e.target.value)} fullWidth slotProps={{ htmlInput: { maxLength: 80 } }} />}
            <TextField
              size="small"
              label={instrument === 'CHEQUE' ? 'Keşideci' : 'Borçlu'}
              value={drawerName}
              onChange={(e) => setDrawerName(e.target.value)}
              fullWidth
              helperText={received ? 'Cariden farklıysa (ciro edilmiş çek).' : undefined}
              slotProps={{ htmlInput: { maxLength: 120 } }}
            />
          </Stack>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <DayField label="Düzenleme tarihi" value={issueDate} onChange={setIssueDate} required fullWidth />
            <DayField label="Vade" value={dueDate} onChange={setDueDate} min={issueDate} required fullWidth />
          </Stack>
          <TextField size="small" label="Not" value={note} onChange={(e) => setNote(e.target.value)} multiline minRows={2} slotProps={{ htmlInput: { maxLength: 300 } }} />
          <Alert severity="info">
            {received
              ? 'Kaydedince müşteriden çekle tahsilat yazılır ve müşterinin borcu düşer. Çek portföye girer.'
              : 'Kaydedince tedarikçiye çekle ödeme yazılır ve borcunuz düşer. Çek vadesinde ödenecekler arasında izlenir.'}
          </Alert>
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
// Geçiş penceresi
// ---------------------------------------------------------------------------

function TransitionDialog(props: { cheque: ChequeDetail; step: ChequeDetail['next'][number]; onClose(): void }) {
  const { cheque, step } = props;
  const needsParty = step.needs.includes('party');
  const needsReason = step.needs.includes('reason');
  const needsBank = step.needs.includes('bankAccount');
  const [partyId, setPartyId] = useState<string | null>(null);
  const [bankAccountId, setBankAccountId] = useState('');
  const [date, setDate] = useState(todayKey());
  const [note, setNote] = useState('');
  const banks = useBankAccounts(cheque.businessId, false, needsBank);
  const go = useAccountMutation((api, body: object) => api.post<ChequeDetail>(`/finance/cheques/${cheque.id}/transition`, body), TREASURY_INVALIDATE);
  const reasonOk = !needsReason || note.trim().length >= 3;
  const ok = (!needsParty || !!partyId) && reasonOk;
  return (
    <Dialog open onClose={props.onClose} maxWidth="xs" fullWidth>
      <DialogTitle>{step.label}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <Typography variant="body2">
            {INSTRUMENT_LABEL[cheque.instrument]} {cheque.serialNo} · {fmtMoney(cheque.amount)} · {CHEQUE_STATUS_LABEL[cheque.status]} → {CHEQUE_STATUS_LABEL[step.to]}
          </Typography>
          {needsParty && <PartySelect businessId={cheque.businessId} role="SUPPLIER" value={partyId} onChange={(p) => setPartyId(p?.id ?? null)} label="Ciro edilen tedarikçi" required />}
          {needsBank && (
            <TextField
              select
              size="small"
              label="Banka hesabı (isteğe bağlı)"
              value={bankAccountId}
              onChange={(e) => setBankAccountId(e.target.value)}
              helperText="Seçerseniz para hangi hesaba girdi / çıktı kaydedilir."
            >
              <MenuItem value="">Seçilmedi</MenuItem>
              {(banks.data ?? []).map((b) => (
                <MenuItem key={b.id} value={b.id}>
                  {b.name}
                </MenuItem>
              ))}
            </TextField>
          )}
          <DayField label="İşlem tarihi" value={date} onChange={setDate} max={todayKey()} />
          <TextField
            size="small"
            label={needsReason ? 'Gerekçe' : 'Not (isteğe bağlı)'}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            required={needsReason}
            multiline
            minRows={2}
            error={needsReason && note.length > 0 && !reasonOk}
            helperText={needsReason ? 'Zorunlu, en az 3 karakter. Gerekçe kayıt altına alınır.' : undefined}
            slotProps={{ htmlInput: { maxLength: 300 } }}
          />
          {(step.to === 'BOUNCED' || step.to === 'RETURNED') && (
            <Alert severity="warning">Bu çekle yazılan tahsilat / ödeme belgeleri iptal edilir; cari bakiyesi çek alınmadan / verilmeden önceki haline döner.</Alert>
          )}
          <ErrorAlert error={go.error} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={props.onClose}>Vazgeç</Button>
        <Button
          variant="contained"
          color={step.to === 'BOUNCED' || step.to === 'RETURNED' ? 'error' : 'primary'}
          disabled={!ok || go.isPending}
          onClick={() =>
            go.mutate(
              { to: step.to, partyId: partyId ?? undefined, bankAccountId: bankAccountId || undefined, date, note: note.trim() || undefined },
              { onSuccess: props.onClose },
            )
          }
        >
          {step.label}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Ayrıntı penceresi
// ---------------------------------------------------------------------------

function ChequeDetailDialog({ id, onClose }: { id: string; onClose(): void }) {
  const detail = useCheque(id);
  const [step, setStep] = useState<ChequeDetail['next'][number] | null>(null);
  const c = detail.data;
  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth aria-labelledby="cheque-title">
      <DialogTitle id="cheque-title">{c ? `${INSTRUMENT_LABEL[c.instrument]} ${c.serialNo}` : 'Çek ayrıntısı'}</DialogTitle>
      <DialogContent>
        {detail.isPending && <Loading rows={2} />}
        <ErrorAlert error={detail.error} />
        {c && (
          <Stack spacing={2}>
            <Stack direction="row" spacing={1} alignItems="center" useFlexGap flexWrap="wrap">
              <StatusBadge status={CHEQUE_STATUS_BADGE[c.status]} label={c.statusLabel || CHEQUE_STATUS_LABEL[c.status]} />
              <Typography variant="h6" component="p" sx={NUM}>
                {fmtMoney(c.amount)}
              </Typography>
              {chequeIsOpen(c) && (
                <Typography variant="body2" color={c.daysToDue < 0 ? 'error.main' : 'text.secondary'}>
                  {daysText(c.daysToDue)}
                </Typography>
              )}
            </Stack>
            <Box component="dl" sx={{ m: 0, display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '140px 1fr' }, rowGap: 0.5, columnGap: 2, '& dt': { color: 'text.secondary', fontSize: 13 }, '& dd': { m: 0, mb: { xs: 1, sm: 0 } } }}>
              <dt>{c.direction === 'RECEIVED' ? 'Müşteri' : 'Tedarikçi'}</dt>
              <dd>
                <RouterLink to={partyPath(c.partyId)}>{c.partyName}</RouterLink>
              </dd>
              {c.bankName && (
                <>
                  <dt>Banka</dt>
                  <dd>{c.bankName}</dd>
                </>
              )}
              {c.drawerName && (
                <>
                  <dt>{c.instrument === 'CHEQUE' ? 'Keşideci' : 'Borçlu'}</dt>
                  <dd>{c.drawerName}</dd>
                </>
              )}
              <dt>Düzenleme / vade</dt>
              <dd>
                {fmtDate(c.issueDate)} / {fmtDate(c.dueDate)}
              </dd>
              <dt>Şube</dt>
              <dd>{c.branchName}</dd>
              {c.endorsedToName && (
                <>
                  <dt>Ciro edilen</dt>
                  <dd>{c.endorsedToId ? <RouterLink to={partyPath(c.endorsedToId)}>{c.endorsedToName}</RouterLink> : c.endorsedToName}</dd>
                </>
              )}
              {c.bankAccountName && (
                <>
                  <dt>Banka hesabı</dt>
                  <dd>{c.bankAccountName}</dd>
                </>
              )}
              {c.note && (
                <>
                  <dt>Not</dt>
                  <dd>{c.note}</dd>
                </>
              )}
            </Box>
            {c.canApprove && c.next.length > 0 && (
              <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" role="group" aria-label="Durum değiştir">
                {c.next.map((n) => (
                  <Button key={n.to} size="small" variant="outlined" color={n.to === 'BOUNCED' || n.to === 'RETURNED' ? 'error' : 'primary'} onClick={() => setStep(n)}>
                    {n.label}
                  </Button>
                ))}
              </Stack>
            )}
            {(c.canAttach || (c.documents?.length ?? 0) > 0) && (
              <Box>
                <Typography variant="subtitle2" sx={{ mb: 1 }}>
                  Çek / senet görüntüsü
                </Typography>
                <Documents ownerType="CHEQUE" ownerId={c.id} documents={(c.documents ?? []) as FinanceDocument[]} canManage={!!c.canAttach} invalidate={['treasury-cheque', 'treasury-cheques']} />
                <Typography variant="caption" color="text.secondary" component="div" sx={{ mt: 0.5 }}>
                  Ön ve arka yüzün fotoğrafını ya da taramasını ekleyin (PNG, JPEG, WEBP ya da PDF; en çok 3).
                </Typography>
              </Box>
            )}
            <Box>
              <Typography variant="subtitle2" sx={{ mb: 1 }}>
                Geçmiş
              </Typography>
              <Box component="ol" sx={{ m: 0, pl: 0, listStyle: 'none' }} aria-label="Çek geçmişi">
                {c.history.map((h, i) => (
                  <Box component="li" key={i} sx={{ position: 'relative', pl: 2.5, pb: 1.5, borderLeft: 2, borderColor: 'divider', ml: 0.75, '&:last-child': { borderColor: 'transparent' } }}>
                    <Box sx={{ position: 'absolute', left: -7, top: 3, width: 12, height: 12, borderRadius: '50%', bgcolor: 'primary.main' }} aria-hidden />
                    <Typography variant="body2" sx={{ fontWeight: 600 }}>
                      {h.label}
                    </Typography>
                    <Typography variant="caption" color="text.secondary" component="div">
                      {fmtDateTime(h.at)} · {h.actorName}
                    </Typography>
                    {h.effect && (
                      <Typography variant="caption" component="div">
                        Cari etkisi: {h.effect}
                      </Typography>
                    )}
                    {h.documentNo && (
                      <Typography variant="caption" component="div">
                        Belge: {h.documentId ? <RouterLink to={invoicePath(h.documentId)}>{h.documentNo}</RouterLink> : h.documentNo}
                      </Typography>
                    )}
                    {h.note && (
                      <Typography variant="caption" color="text.secondary" component="div">
                        “{h.note}”
                      </Typography>
                    )}
                  </Box>
                ))}
              </Box>
            </Box>
          </Stack>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Kapat</Button>
      </DialogActions>
      {c && step && <TransitionDialog key={step.to} cheque={c} step={step} onClose={() => setStep(null)} />}
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Liste
// ---------------------------------------------------------------------------

function ChequeCard({ c, onOpen }: { c: Cheque; onOpen(): void }) {
  return (
    <Card variant="outlined" component="li" sx={{ listStyle: 'none' }}>
      <CardActionArea onClick={onOpen} aria-label={`${INSTRUMENT_LABEL[c.instrument]} ${c.serialNo}, ${c.partyName}, ${fmtMoney(c.amount)}: ayrıntı`}>
        <CardContent sx={{ py: 1.25, '&:last-child': { pb: 1.25 } }}>
          <Stack direction="row" justifyContent="space-between" spacing={1}>
            <Box sx={{ minWidth: 0 }}>
              <Typography variant="body2" sx={{ fontWeight: 600, overflowWrap: 'anywhere' }}>
                {c.partyName}
              </Typography>
              <Typography variant="caption" color="text.secondary" component="div" sx={{ overflowWrap: 'anywhere' }}>
                {INSTRUMENT_LABEL[c.instrument]} {c.serialNo}
                {c.bankName ? ` · ${c.bankName}` : ''}
                {c.endorsedToName ? ` · ciro: ${c.endorsedToName}` : ''}
              </Typography>
            </Box>
            <Box sx={{ textAlign: 'right', flexShrink: 0 }}>
              <Typography variant="body2" sx={{ ...NUM, fontWeight: 650 }}>
                {fmtMoney(c.amount)}
              </Typography>
              <Typography variant="caption" color={chequeIsOpen(c) && c.daysToDue < 0 ? 'error.main' : 'text.secondary'} sx={NUM}>
                Vade {fmtDate(c.dueDate)}
              </Typography>
            </Box>
          </Stack>
          <Stack direction="row" spacing={1} alignItems="center" sx={{ mt: 0.5 }}>
            <StatusBadge status={CHEQUE_STATUS_BADGE[c.status]} label={c.statusLabel || CHEQUE_STATUS_LABEL[c.status]} />
            {(c.imageCount ?? 0) > 0 && (
              <Typography variant="caption" color="text.secondary" aria-label={`${c.imageCount} görüntü ekli`}>
                {c.imageCount} görüntü
              </Typography>
            )}
            {chequeIsOpen(c) && (
              <Typography variant="caption" color={c.daysToDue < 0 ? 'error.main' : 'text.secondary'}>
                {daysText(c.daysToDue)}
              </Typography>
            )}
          </Stack>
        </CardContent>
      </CardActionArea>
    </Card>
  );
}

export function ChequesPage() {
  const scope = useLedgerBranches();
  const businessId = scope.businessId;
  const [direction, setDirection] = useState<ChequeDirection>('RECEIVED');
  const [status, setStatus] = useState<ChequeStatus | ''>('');
  const [q, setQ] = useState('');
  const [view, setView] = useState<View>('calendar');
  const [creating, setCreating] = useState(false);
  // Hazine ekranındaki bağlantı (`?id=`) ayrıntıyı doğrudan açar.
  const [params] = useSearchParams();
  const [openId, setOpenId] = useState<string | null>(() => params.get('id'));
  const filter = { businessId, direction, status, q: q.trim() };
  const list = useCheques(filter);
  const data = list.data;
  const approveBranches = scope.branches.filter((b) => b.businessId === businessId && b.canApprove).map((b) => ({ id: b.id, name: b.name }));
  const t = data?.totals;
  const items = data?.items ?? [];
  const groups = groupByDue(items);

  return (
    <>
      <PageHeader
        title="Çek ve senet"
        subtitle="Aldığınız ve verdiğiniz çek ve senetler: vade takvimi, ciro, tahsil, karşılıksız ve iade; her adım cari bakiyesine işlenir."
        action={
          approveBranches.length > 0 &&
          businessId && (
            <Button variant="contained" startIcon={<AddIcon />} onClick={() => setCreating(true)}>
              {direction === 'RECEIVED' ? 'Alınan çek / senet' : 'Verilen çek / senet'}
            </Button>
          )
        }
      />
      <Tabs value={direction} onChange={(_, v: ChequeDirection) => { setDirection(v); setStatus(''); }} sx={{ mb: 2, borderBottom: 1, borderColor: 'divider' }} aria-label="Çek yönü">
        <Tab value="RECEIVED" label="Alınan" />
        <Tab value="ISSUED" label="Verilen" />
      </Tabs>
      <Stack direction="row" spacing={1.5} useFlexGap flexWrap="wrap" sx={{ mb: 2 }} role="group" aria-label="Süzgeçler">
        <BusinessSelect businesses={scope.businesses} value={businessId} onChange={scope.setBusinessId} />
        <TextField select size="small" label="Durum" value={status} onChange={(e) => setStatus(e.target.value as ChequeStatus | '')} sx={{ minWidth: 160 }}>
          <MenuItem value="">Bütün durumlar</MenuItem>
          {CHEQUE_STATUSES_OF[direction].map((s) => (
            <MenuItem key={s} value={s}>
              {CHEQUE_STATUS_LABEL[s]}
            </MenuItem>
          ))}
        </TextField>
        <TextField size="small" label="Ara" placeholder="Seri no, cari, banka" value={q} onChange={(e) => setQ(e.target.value)} sx={{ minWidth: 200 }} slotProps={{ htmlInput: { maxLength: 80 } }} />
        <ToggleButtonGroup exclusive size="small" value={view} onChange={(_, v: View | null) => v && setView(v)} aria-label="Görünüm">
          <ToggleButton value="calendar">Vade takvimi</ToggleButton>
          <ToggleButton value="list">Liste</ToggleButton>
        </ToggleButtonGroup>
      </Stack>
      {(scope.scope.isPending || (list.isPending && !!businessId)) && <Loading />}
      <ErrorAlert error={scope.scope.error ?? list.error} />

      {t && (
        <Grid container spacing={1.5} sx={{ mb: 2 }}>
          <Grid size={{ xs: 6, md: 'grow' }}>
            <StatTile label="Portföyde" value={fmtMoney(t.receivedPortfolio)} note={`${t.receivedPortfolioCount} adet`} />
          </Grid>
          <Grid size={{ xs: 6, md: 'grow' }}>
            <StatTile label="Ciro edilen" value={fmtMoney(t.endorsed)} />
          </Grid>
          <Grid size={{ xs: 6, md: 'grow' }}>
            <StatTile label="Ödenecek" value={fmtMoney(t.issuedOutstanding)} note={`${t.issuedOutstandingCount} adet`} />
          </Grid>
          <Grid size={{ xs: 6, md: 'grow' }}>
            <StatTile label="Vadesi geçen" value={String(t.overdueCount)} trend={t.overdueCount ? 'bad' : 'neutral'} note={t.overdueCount ? 'adet, işlem bekliyor' : 'adet'} />
          </Grid>
          <Grid size={{ xs: 12, md: 'grow' }}>
            <StatTile label="Bu hafta vadeli" value={fmtMoney(t.dueThisWeek)} />
          </Grid>
        </Grid>
      )}

      {data && (
        <>
          <Stack direction="row" justifyContent="flex-end" sx={{ mb: 1 }}>
            <ExportButtons path={`/finance/cheques/export${financeQs(filter)}`} name={direction === 'RECEIVED' ? 'alinan-cekler' : 'verilen-cekler'} disabled={items.length === 0} />
          </Stack>
          {items.length === 0 ? (
            <EmptyState
              title={status || q ? 'Süzgeçlere uyan çek yok' : direction === 'RECEIVED' ? 'Portföyde çek ya da senet yok' : 'Verilmiş çek ya da senet yok'}
              text={
                direction === 'RECEIVED'
                  ? 'Müşteriden çek ya da senet aldığınızda kaydedin: müşterinin borcundan düşer, vadesi geldiğinde tahsil, ciro ya da karşılıksız olarak işaretlersiniz.'
                  : 'Tedarikçiye çek ya da senet verdiğinizde kaydedin: borcunuzdan düşer, vadesinde ödenecekler arasında ve nakit akışında görünür.'
              }
              action={
                approveBranches.length > 0 && (
                  <Button variant="contained" onClick={() => setCreating(true)}>
                    Kayıt ekle
                  </Button>
                )
              }
            />
          ) : view === 'calendar' ? (
            <Stack spacing={2}>
              {groups.map((g) => (
                <Box key={g.bucket} component="section" aria-label={DUE_BUCKET_LABEL[g.bucket]}>
                  <Stack direction="row" spacing={1} alignItems="baseline" sx={{ mb: 1 }}>
                    <Typography variant="subtitle1" component="h2" sx={{ fontWeight: 650, color: g.bucket === 'OVERDUE' ? 'error.main' : undefined }}>
                      {DUE_BUCKET_LABEL[g.bucket]}
                    </Typography>
                    <Typography variant="body2" color="text.secondary" sx={NUM}>
                      {g.items.length} adet · {fmtMoney(g.items.reduce((s, c) => s + c.amount, 0))}
                    </Typography>
                  </Stack>
                  <Stack component="ul" spacing={1} sx={{ p: 0, m: 0 }}>
                    {g.items.map((c) => (
                      <ChequeCard key={c.id} c={c} onOpen={() => setOpenId(c.id)} />
                    ))}
                  </Stack>
                </Box>
              ))}
            </Stack>
          ) : (
            <Stack component="ul" spacing={1} sx={{ p: 0, m: 0 }} aria-label="Çekler">
              {items.map((c) => (
                <ChequeCard key={c.id} c={c} onOpen={() => setOpenId(c.id)} />
              ))}
            </Stack>
          )}
        </>
      )}
      {creating && businessId && <ChequeFormDialog direction={direction} businessId={businessId} branches={approveBranches} onClose={() => setCreating(false)} onSaved={(c) => setOpenId(c.id)} />}
      {openId && <ChequeDetailDialog id={openId} onClose={() => setOpenId(null)} />}
    </>
  );
}
