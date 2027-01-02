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
import { BranchTextField } from '../../../components/BranchTextField';
import { useState } from 'react';
import { Link as RouterLink, useSearchParams } from 'react-router-dom';

import { EmptyState, ErrorAlert, Loading, PageHeader } from '../../../components/common';
import { FilterRow, KEEP_VISIBLE, StatTile, StatusBadge } from '../../../components/ui';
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
import { t as translate } from '../../../i18n';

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
    if (!branchId) return setError(translate('Şube seçin.'));
    if (!partyId) return setError(received ? translate('Çeki veren müşteriyi seçin.') : translate('Çekin verildiği tedarikçiyi seçin.'));
    if (!serialNo.trim()) return setError(translate('Seri numarasını yazın.'));
    if (!kurus) return setError(translate('Tutarı TL olarak yazın.'));
    if (!dueDate) return setError(translate('Vade tarihini seçin.'));
    if (dueDate < issueDate) return setError(translate('Vade, düzenleme tarihinden önce olamaz.'));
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
    <Dialog open onClose={save.isPending ? undefined : props.onClose} maxWidth="sm" fullWidth>
      <DialogTitle>{received ? translate('Alınan çek / senet kaydı') : translate('Verilen çek / senet kaydı')}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <ToggleButtonGroup exclusive size="small" value={instrument} onChange={(_, v: Instrument | null) => v && setInstrument(v)} aria-label={translate('Belge türü')}>
            <ToggleButton value="CHEQUE">{translate('Çek')}</ToggleButton>
            <ToggleButton value="NOTE">{translate('Senet')}</ToggleButton>
          </ToggleButtonGroup>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <PartySelect businessId={props.businessId} role={received ? 'CUSTOMER' : 'SUPPLIER'} value={partyId} onChange={(p) => setPartyId(p?.id ?? null)} label={received ? translate('Müşteri (veren)') : translate('Tedarikçi (alan)')} required />
            <BranchTextField branches={props.branches} size="small" label={translate('Şube')} value={branchId} onChange={(e) => setBranchId(e.target.value)} required fullWidth />
          </Stack>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <TextField size="small" label={translate('Seri no')} value={serialNo} onChange={(e) => setSerialNo(e.target.value)} required fullWidth slotProps={{ htmlInput: { maxLength: 40 } }} />
            <MoneyField label={translate('Tutar')} value={amount} onChange={setAmount} required fullWidth />
          </Stack>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            {instrument === 'CHEQUE' && <TextField size="small" label={translate('Banka')} value={bankName} onChange={(e) => setBankName(e.target.value)} fullWidth slotProps={{ htmlInput: { maxLength: 80 } }} />}
            <TextField
              size="small"
              label={instrument === 'CHEQUE' ? translate('Keşideci') : translate('Borçlu')}
              value={drawerName}
              onChange={(e) => setDrawerName(e.target.value)}
              fullWidth
              helperText={received ? translate('Cariden farklıysa (ciro edilmiş çek).') : undefined}
              slotProps={{ htmlInput: { maxLength: 120 } }}
            />
          </Stack>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <DayField label={translate('Düzenleme tarihi')} value={issueDate} onChange={setIssueDate} required fullWidth />
            <DayField label={translate('Vade')} value={dueDate} onChange={setDueDate} min={issueDate} required fullWidth />
          </Stack>
          <TextField size="small" label={translate('Not')} value={note} onChange={(e) => setNote(e.target.value)} multiline minRows={2} slotProps={{ htmlInput: { maxLength: 300 } }} />
          <Alert severity="info">
            {received
              ? translate('Kaydedince müşteriden çekle tahsilat yazılır ve müşterinin borcu düşer. Çek portföye girer.')
              : translate('Kaydedince tedarikçiye çekle ödeme yazılır ve borcunuz düşer. Çek vadesinde ödenecekler arasında izlenir.')}
          </Alert>
          {error && <Alert severity="error">{error}</Alert>}
          <ErrorAlert error={save.error} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={props.onClose} disabled={save.isPending}>{translate('Vazgeç')}</Button>
        <Button variant="contained" onClick={submit} disabled={save.isPending}>
          {translate('Kaydet')}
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
    <Dialog open onClose={go.isPending ? undefined : props.onClose} maxWidth="xs" fullWidth>
      <DialogTitle>{step.label}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <Typography variant="body2">
            {translate(INSTRUMENT_LABEL[cheque.instrument])} {cheque.serialNo} · {fmtMoney(cheque.amount)} · {translate(CHEQUE_STATUS_LABEL[cheque.status])} → {translate(CHEQUE_STATUS_LABEL[step.to])}
          </Typography>
          {needsParty && <PartySelect businessId={cheque.businessId} role="SUPPLIER" value={partyId} onChange={(p) => setPartyId(p?.id ?? null)} label={translate('Ciro edilen tedarikçi')} required />}
          {needsBank && (
            <TextField
              select
              size="small"
              label={translate('Banka hesabı (isteğe bağlı)')}
              value={bankAccountId}
              onChange={(e) => setBankAccountId(e.target.value)}
              helperText={translate('Seçerseniz para hangi hesaba girdi / çıktı kaydedilir.')}
            >
              <MenuItem value="">{translate('Seçilmedi')}</MenuItem>
              {(banks.data ?? []).map((b) => (
                <MenuItem key={b.id} value={b.id}>
                  {b.name}
                </MenuItem>
              ))}
            </TextField>
          )}
          <DayField label={translate('İşlem tarihi')} value={date} onChange={setDate} max={todayKey()} />
          <TextField
            size="small"
            label={needsReason ? translate('Gerekçe') : translate('Not (isteğe bağlı)')}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            required={needsReason}
            multiline
            minRows={2}
            error={needsReason && note.length > 0 && !reasonOk}
            helperText={needsReason ? translate('Zorunlu, en az 3 karakter. Gerekçe kayıt altına alınır.') : undefined}
            slotProps={{ htmlInput: { maxLength: 300 } }}
          />
          {(step.to === 'BOUNCED' || step.to === 'RETURNED') && (
            <Alert severity="warning">{translate('Bu çekle yazılan tahsilat / ödeme belgeleri iptal edilir; cari bakiyesi çek alınmadan / verilmeden önceki haline döner.')}</Alert>
          )}
          <ErrorAlert error={go.error} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={props.onClose} disabled={go.isPending}>{translate('Vazgeç')}</Button>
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
      <DialogTitle id="cheque-title">{c ? `${translate(INSTRUMENT_LABEL[c.instrument])} ${c.serialNo}` : translate('Çek ayrıntısı')}</DialogTitle>
      <DialogContent>
        {detail.isPending && <Loading rows={2} />}
        <ErrorAlert error={detail.error} />
        {c && (
          <Stack spacing={2}>
            <Stack direction="row" spacing={1} alignItems="center" useFlexGap flexWrap="wrap">
              <StatusBadge status={CHEQUE_STATUS_BADGE[c.status]} label={c.statusLabel || translate(CHEQUE_STATUS_LABEL[c.status])} />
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
              <dt>{c.direction === 'RECEIVED' ? translate('Müşteri') : translate('Tedarikçi')}</dt>
              <dd>
                <RouterLink to={partyPath(c.partyId)}>{c.partyName}</RouterLink>
              </dd>
              {c.bankName && (
                <>
                  <dt>{translate('Banka')}</dt>
                  <dd>{c.bankName}</dd>
                </>
              )}
              {c.drawerName && (
                <>
                  <dt>{c.instrument === 'CHEQUE' ? translate('Keşideci') : translate('Borçlu')}</dt>
                  <dd>{c.drawerName}</dd>
                </>
              )}
              <dt>{translate('Düzenleme / vade')}</dt>
              <dd>
                {fmtDate(c.issueDate)} / {fmtDate(c.dueDate)}
              </dd>
              <dt>{translate('Şube')}</dt>
              <dd>{c.branchName}</dd>
              {c.endorsedToName && (
                <>
                  <dt>{translate('Ciro edilen')}</dt>
                  <dd>{c.endorsedToId ? <RouterLink to={partyPath(c.endorsedToId)}>{c.endorsedToName}</RouterLink> : c.endorsedToName}</dd>
                </>
              )}
              {c.bankAccountName && (
                <>
                  <dt>{translate('Banka hesabı')}</dt>
                  <dd>{c.bankAccountName}</dd>
                </>
              )}
              {c.note && (
                <>
                  <dt>{translate('Not')}</dt>
                  <dd>{c.note}</dd>
                </>
              )}
            </Box>
            {c.canApprove && c.next.length > 0 && (
              <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" role="group" aria-label={translate('Durum değiştir')}>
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
                  {translate('Çek / senet görüntüsü')}
                </Typography>
                <Documents ownerType="CHEQUE" ownerId={c.id} documents={(c.documents ?? []) as FinanceDocument[]} canManage={!!c.canAttach} invalidate={['treasury-cheque', 'treasury-cheques']} />
                <Typography variant="caption" color="text.secondary" component="div" sx={{ mt: 0.5 }}>
                  {translate('Ön ve arka yüzün fotoğrafını ya da taramasını ekleyin (PNG, JPEG, WEBP ya da PDF; en çok 3).')}
                </Typography>
              </Box>
            )}
            <Box>
              <Typography variant="subtitle2" sx={{ mb: 1 }}>
                {translate('Geçmiş')}
              </Typography>
              <Box component="ol" sx={{ m: 0, pl: 0, listStyle: 'none' }} aria-label={translate('Çek geçmişi')}>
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
                        {translate('Cari etkisi:')}{' '}{h.effect}
                      </Typography>
                    )}
                    {h.documentNo && (
                      <Typography variant="caption" component="div">
                        {translate('Belge:')}{' '}{h.documentId ? <RouterLink to={invoicePath(h.documentId)}>{h.documentNo}</RouterLink> : h.documentNo}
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
        <Button onClick={onClose}>{translate('Kapat')}</Button>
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
      <CardActionArea onClick={onOpen} aria-label={translate('{tur} {serialNo}, {partyName}, {tutar}: ayrıntı', { tur: translate(INSTRUMENT_LABEL[c.instrument]), serialNo: c.serialNo, partyName: c.partyName, tutar: fmtMoney(c.amount) })}>
        <CardContent sx={{ py: 1.25, '&:last-child': { pb: 1.25 } }}>
          <Stack direction="row" justifyContent="space-between" spacing={1}>
            <Box sx={{ minWidth: 0 }}>
              <Typography variant="body2" sx={{ fontWeight: 600, overflowWrap: 'anywhere' }}>
                {c.partyName}
              </Typography>
              <Typography variant="caption" color="text.secondary" component="div" sx={{ overflowWrap: 'anywhere' }}>
                {translate(INSTRUMENT_LABEL[c.instrument])} {c.serialNo}
                {c.bankName ? ` · ${c.bankName}` : ''}
                {c.endorsedToName ? ` · ${translate('ciro: {kime}', { kime: c.endorsedToName })}` : ''}
              </Typography>
            </Box>
            <Box sx={{ textAlign: 'right', flexShrink: 0 }}>
              <Typography variant="body2" sx={{ ...NUM, fontWeight: 650 }}>
                {fmtMoney(c.amount)}
              </Typography>
              <Typography variant="caption" color={chequeIsOpen(c) && c.daysToDue < 0 ? 'error.main' : 'text.secondary'} sx={NUM}>
                {translate('Vade')}{' '}{fmtDate(c.dueDate)}
              </Typography>
            </Box>
          </Stack>
          <Stack direction="row" spacing={1} alignItems="center" sx={{ mt: 0.5 }}>
            <StatusBadge status={CHEQUE_STATUS_BADGE[c.status]} label={c.statusLabel || translate(CHEQUE_STATUS_LABEL[c.status])} />
            {(c.imageCount ?? 0) > 0 && (
              <Typography variant="caption" color="text.secondary" aria-label={translate('{n} görüntü ekli', { n: c.imageCount ?? 0 })}>
                {translate('{n} görüntü', { n: c.imageCount ?? 0 })}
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
        title={translate('Çek ve senet')}
        subtitle={translate('Aldığınız ve verdiğiniz çek ve senetler: vade takvimi, ciro, tahsil, karşılıksız ve iade; her adım cari bakiyesine işlenir.')}
        action={
          approveBranches.length > 0 &&
          businessId && (
            <Button variant="contained" startIcon={<AddIcon />} onClick={() => setCreating(true)}>
              {direction === 'RECEIVED' ? translate('Alınan çek / senet') : translate('Verilen çek / senet')}
            </Button>
          )
        }
      />
      <Tabs value={direction} onChange={(_, v: ChequeDirection) => { setDirection(v); setStatus(''); }} sx={{ mb: 2, borderBottom: 1, borderColor: 'divider' }} aria-label={translate('Çek yönü')}>
        <Tab value="RECEIVED" label={translate('Alınan')} />
        <Tab value="ISSUED" label={translate('Verilen')} />
      </Tabs>
      <FilterRow direction="row" spacing={1.5} useFlexGap flexWrap="wrap" sx={{ mb: 2 }} role="group" aria-label={translate('Süzgeçler')}>
        <BusinessSelect businesses={scope.businesses} value={businessId} onChange={scope.setBusinessId} />
        <TextField select size="small" label={translate('Durum')} value={status} onChange={(e) => setStatus(e.target.value as ChequeStatus | '')} sx={{ minWidth: 160 }}>
          <MenuItem value="">{translate('Bütün durumlar')}</MenuItem>
          {CHEQUE_STATUSES_OF[direction].map((s) => (
            <MenuItem key={s} value={s}>
              {translate(CHEQUE_STATUS_LABEL[s])}
            </MenuItem>
          ))}
        </TextField>
        <TextField {...KEEP_VISIBLE} size="small" label={translate('Ara')} placeholder={translate('Seri no, cari, banka')} value={q} onChange={(e) => setQ(e.target.value)} sx={{ minWidth: 200 }} slotProps={{ htmlInput: { maxLength: 80 } }} />
        <ToggleButtonGroup exclusive size="small" value={view} onChange={(_, v: View | null) => v && setView(v)} aria-label={translate('Görünüm|liste')}>
          <ToggleButton value="calendar">{translate('Vade takvimi')}</ToggleButton>
          <ToggleButton value="list">{translate('Liste')}</ToggleButton>
        </ToggleButtonGroup>
      </FilterRow>
      {(scope.scope.isPending || (list.isPending && !!businessId)) && <Loading />}
      <ErrorAlert error={scope.scope.error ?? list.error} />

      {t && (
        <Grid container spacing={1.5} sx={{ mb: 2 }} data-tour="h-cek-ozet">
          <Grid size={{ xs: 6, md: 4, lg: 'grow' }}>
            <StatTile label={translate('Portföyde')} value={fmtMoney(t.receivedPortfolio)} note={translate('{n} adet', { n: t.receivedPortfolioCount })} />
          </Grid>
          <Grid size={{ xs: 6, md: 4, lg: 'grow' }}>
            <StatTile label={translate('Ciro edilen')} value={fmtMoney(t.endorsed)} />
          </Grid>
          <Grid size={{ xs: 6, md: 4, lg: 'grow' }}>
            <StatTile label={translate('Ödenecek')} value={fmtMoney(t.issuedOutstanding)} note={translate('{n} adet', { n: t.issuedOutstandingCount })} />
          </Grid>
          <Grid size={{ xs: 6, md: 4, lg: 'grow' }}>
            <StatTile label={translate('Vadesi geçen')} value={String(t.overdueCount)} trend={t.overdueCount ? 'bad' : 'neutral'} note={t.overdueCount ? translate('adet, işlem bekliyor') : translate('adet')} />
          </Grid>
          <Grid size={{ xs: 12, md: 8, lg: 'grow' }}>
            <StatTile label={translate('Bu hafta vadeli')} value={fmtMoney(t.dueThisWeek)} />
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
              title={status || q ? translate('Süzgeçlere uyan çek yok') : direction === 'RECEIVED' ? translate('Portföyde çek ya da senet yok') : translate('Verilmiş çek ya da senet yok')}
              text={
                direction === 'RECEIVED'
                  ? translate('Müşteriden çek ya da senet aldığınızda kaydedin: müşterinin borcundan düşer, vadesi geldiğinde tahsil, ciro ya da karşılıksız olarak işaretlersiniz.')
                  : translate('Tedarikçiye çek ya da senet verdiğinizde kaydedin: borcunuzdan düşer, vadesinde ödenecekler arasında ve nakit akışında görünür.')
              }
              action={
                approveBranches.length > 0 && (
                  <Button variant="contained" onClick={() => setCreating(true)}>
                    {translate('Kayıt ekle')}
                  </Button>
                )
              }
            />
          ) : view === 'calendar' ? (
            <Stack spacing={2}>
              {groups.map((g) => (
                <Box key={g.bucket} component="section" aria-label={translate(DUE_BUCKET_LABEL[g.bucket])}>
                  <Stack direction="row" spacing={1} alignItems="baseline" sx={{ mb: 1 }}>
                    <Typography variant="subtitle1" component="h2" sx={{ fontWeight: 650, color: g.bucket === 'OVERDUE' ? 'error.main' : undefined }}>
                      {translate(DUE_BUCKET_LABEL[g.bucket])}
                    </Typography>
                    <Typography variant="body2" color="text.secondary" sx={NUM}>
                      {translate('{n} adet', { n: g.items.length })} · {fmtMoney(g.items.reduce((s, c) => s + c.amount, 0))}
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
            <Stack component="ul" spacing={1} sx={{ p: 0, m: 0 }} aria-label={translate('Çekler')}>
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
