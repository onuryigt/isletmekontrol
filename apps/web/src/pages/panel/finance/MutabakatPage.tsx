/**
 * Cari mutabakat: tarih itibarıyla seçilen carilere mutabakat mektubu turları
 * (bakiye anlık görüntüsü, PDF, kopyalanacak e-posta metni, cevap takibi,
 * Excel). Ayrıca bütün carilerde vadesi geçen ödeme sözleri ve itirazlı
 * faturalar. E-posta gönderimi yapılmaz: metin kopyalanır ya da e-posta
 * programında açılır; gönderildi işareti elle konur.
 */
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import DownloadIcon from '@mui/icons-material/Download';
import {
  Alert,
  Box,
  Button,
  Card,
  Checkbox,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  Grid,
  Link,
  MenuItem,
  Radio,
  RadioGroup,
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
import { ResponsiveTable } from '../../../components/ResponsiveTable';
import { useMemo, useState } from 'react';
import { Link as RouterLink, useSearchParams } from 'react-router-dom';

import { ConfirmDialog, EmptyState, ErrorAlert, Loading, PageHeader } from '../../../components/common';
import { StatTile, StatusBadge } from '../../../components/ui';
import { saveBlob } from '../../../lib/download';
import { fmtDate, fmtMoney } from '../../../lib/format';
import { partyPath } from '../../../lib/ledger';
import {
  type DisputeStatus,
  kurusInput,
  LETTER_BADGE,
  type LetterResponse,
  parseKurus,
  type RoundDetail,
  type RoundEmailResult,
  type StatementLetter,
  useDisputeList,
  usePromiseList,
  useRelMutation,
  useRound,
  useRoundPreview,
  useRounds,
} from '../../../lib/partyRelations';
import { useSession } from '../../../lib/session';
import { DayField, ExportButtons } from './common';
import { ResolveDialog } from './disputeDialogs';
import { DisputeTable } from './PartyDisputesTab';
import { PromiseTable } from './PartyPromisesTab';
import type { InvoiceDispute } from '../../../lib/partyRelations';
import { t as translate, tx } from '../../../i18n';

const NUM = { fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' } as const;
const balanceText = (net: number) => (net === 0 ? translate('Bakiye yok') : `${fmtMoney(Math.abs(net))} ${net > 0 ? translate('borç') : translate('alacak')}`);

function NewRoundDialog({ businesses, today, onClose, onCreated }: { businesses: { id: string; name: string }[]; today: string; onClose(): void; onCreated(id: string): void }) {
  const [businessId, setBusinessId] = useState(businesses[0]?.id ?? '');
  const [cutoff, setCutoff] = useState(today);
  const [title, setTitle] = useState('');
  const [note, setNote] = useState('');
  const [mode, setMode] = useState<'ALL' | 'PICK'>('ALL');
  const [picked, setPicked] = useState<string[]>([]);
  const [filter, setFilter] = useState('');
  const preview = useRoundPreview(businessId, cutoff, cutoff <= today);
  const save = useRelMutation((api, body: object) => api.post<RoundDetail>('/finance/statement-rounds', body));
  const withBalance = (preview.data?.items ?? []).filter((i) => i.hasBalance);
  const visible = (preview.data?.items ?? []).filter((i) => !filter.trim() || i.name.toLocaleLowerCase('tr-TR').includes(filter.trim().toLocaleLowerCase('tr-TR')));
  const count = mode === 'ALL' ? withBalance.length : picked.length;
  const submit = () =>
    save.mutate(
      { businessId, cutoffDate: cutoff, title: title.trim() || undefined, note: note.trim() || null, partyIds: mode === 'PICK' ? picked : undefined },
      { onSuccess: (r) => onCreated(r.id) },
    );
  return (
    <Dialog open onClose={save.isPending ? undefined : onClose} fullWidth maxWidth="sm" aria-labelledby="round-title">
      <DialogTitle id="round-title">{translate('Yeni mutabakat turu')}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          {businesses.length > 1 && (
            <TextField select size="small" label={translate('İşletme')} value={businessId} onChange={(e) => { setBusinessId(e.target.value); setPicked([]); }}>
              {businesses.map((b) => (
                <MenuItem key={b.id} value={b.id}>
                  {b.name}
                </MenuItem>
              ))}
            </TextField>
          )}
          <DayField label={translate('Kesim tarihi')} value={cutoff} onChange={setCutoff} max={today} required fullWidth />
          <TextField size="small" label={translate('Tur adı (isteğe bağlı)')} value={title} onChange={(e) => setTitle(e.target.value)} slotProps={{ htmlInput: { maxLength: 120 } }} />
          <TextField size="small" label={translate('Mektuba eklenecek not')} value={note} onChange={(e) => setNote(e.target.value)} multiline minRows={2} slotProps={{ htmlInput: { maxLength: 1000 } }} />
          <RadioGroup value={mode} onChange={(e) => setMode(e.target.value as 'ALL' | 'PICK')} aria-label={translate('Cari seçimi')}>
            <FormControlLabel value="ALL" control={<Radio size="small" />} label={translate('Kesimde bakiyesi olan bütün cariler ({n})', { n: withBalance.length })} />
            <FormControlLabel value="PICK" control={<Radio size="small" />} label={translate('Carileri ben seçeceğim')} />
          </RadioGroup>
          {preview.isPending && <Loading rows={2} />}
          <ErrorAlert error={preview.error} />
          {mode === 'PICK' && preview.data && (
            <>
              <Stack direction="row" spacing={1} alignItems="center">
                <TextField size="small" label={translate('Cari ara')} value={filter} onChange={(e) => setFilter(e.target.value)} sx={{ flex: 1 }} />
                <Button size="small" onClick={() => setPicked(withBalance.map((i) => i.id))}>
                  {translate('Bakiyelileri seç')}
                </Button>
                <Button size="small" onClick={() => setPicked([])}>
                  {translate('Temizle')}
                </Button>
              </Stack>
              <Box role="group" aria-label={translate('Cariler')} sx={{ maxHeight: 260, overflow: 'auto', border: 1, borderColor: 'divider', borderRadius: 1, px: 1 }}>
                {visible.length === 0 && (
                  <Typography variant="body2" color="text.secondary" sx={{ py: 1 }}>
                    {translate('Eşleşen cari yok.')}
                  </Typography>
                )}
                {visible.map((i) => (
                  <FormControlLabel
                    key={i.id}
                    sx={{ display: 'flex', m: 0 }}
                    control={<Checkbox size="small" checked={picked.includes(i.id)} onChange={(e) => setPicked(e.target.checked ? [...picked, i.id] : picked.filter((x) => x !== i.id))} />}
                    label={
                      <Typography variant="body2">
                        {i.name} · {balanceText(i.balance)}
                        {!i.email ? ` · ${translate('e-posta yok')}` : ''}
                      </Typography>
                    }
                  />
                ))}
              </Box>
            </>
          )}
          <ErrorAlert error={save.error} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={save.isPending}>{translate('Vazgeç')}</Button>
        <Button variant="contained" onClick={submit} disabled={!businessId || !cutoff || count === 0 || save.isPending}>
          {translate('{n} mektup oluştur', { n: count })}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

function MailDialog({ letter, canManage, onClose }: { letter: StatementLetter; canManage: boolean; onClose(): void }) {
  const [copied, setCopied] = useState<string | null>(null);
  const sent = useRelMutation((api, body: object) => api.post<StatementLetter>(`/finance/statement-letters/${letter.id}/sent`, body));
  const [to, setTo] = useState(letter.mail.to ?? '');
  const [emailed, setEmailed] = useState<string | null>(null);
  const email = useRelMutation((api, body: { to: string }) => api.post(`/finance/statement-letters/${letter.id}/email`, body));
  const canEmail = canManage && letter.response === 'PENDING';
  const copy = async (label: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(label);
    } catch {
      setCopied(null);
    }
  };
  return (
    <Dialog open onClose={sent.isPending || email.isPending ? undefined : onClose} fullWidth maxWidth="sm" aria-labelledby="mail-title">
      <DialogTitle id="mail-title">{translate('E-posta metni:')}{' '}{letter.partyName}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <Alert severity="info">
            {translate('"Sistemden gönder" mektubu e-postayla yollar (tur ayarı açıksa PDF ekiyle); e-postadaki bağlantıdan cari mektubu PDF olarak indirir ve "Mutabıkız / Mutabık değiliz" cevabını kendi verir, cevap bu tura düşer. İsterseniz metni kopyalayıp kendi e-posta programınızdan da gönderebilirsiniz.')}
          </Alert>
          {!letter.mail.to && <Alert severity="warning">{translate('Cari kartında e-posta adresi yok; alıcıyı yazın.')}</Alert>}
          {!!letter.emailCount && (
            <Typography variant="body2" color="text.secondary">
              {translate('Sistemden {n} kez gönderildi', { n: letter.emailCount })}{letter.emailedTo ? ` (${translate('son: {kime}', { kime: `${letter.emailedTo}${letter.emailedAt ? `, ${fmtDate(letter.emailedAt)}` : ''}` })})` : ''}.{' '}
              {letter.linkOpenedAt ? translate('Cari bağlantıyı {tarih} günü açtı.', { tarih: fmtDate(letter.linkOpenedAt) }) : translate('Cari bağlantıyı henüz açmadı.')}
            </Typography>
          )}
          <TextField size="small" label={translate('Alıcı')} type="email" value={to} onChange={(e) => setTo(e.target.value)} slotProps={{ input: { readOnly: !canEmail } }} />
          <Stack direction="row" spacing={1} alignItems="flex-start">
            <TextField size="small" label={translate('Konu|eposta')} value={letter.mail.subject} fullWidth slotProps={{ input: { readOnly: true } }} />
            <Button size="small" startIcon={<ContentCopyIcon />} onClick={() => void copy(translate('Konu|eposta'), letter.mail.subject)} aria-label={translate('Konuyu kopyala')}>
              {translate('Kopyala')}
            </Button>
          </Stack>
          <TextField size="small" label={translate('Gövde')} value={letter.mail.body} fullWidth multiline minRows={8} slotProps={{ input: { readOnly: true } }} />
          <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap">
            <Button size="small" startIcon={<ContentCopyIcon />} onClick={() => void copy(translate('Gövde'), letter.mail.body)}>
              {translate('Gövdeyi kopyala')}
            </Button>
            <Button size="small" component="a" href={letter.mail.mailto}>
              {translate('E-posta programında aç')}
            </Button>
          </Stack>
          {copied && (
            <Typography variant="body2" color="success.main" role="status">
              {translate('{ne} panoya kopyalandı.', { ne: copied })}
            </Typography>
          )}
          {emailed && (
            <Alert severity="success" role="status">
              {emailed}
            </Alert>
          )}
          <ErrorAlert error={sent.error ?? email.error} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={sent.isPending || email.isPending}>{translate('Kapat')}</Button>
        {canEmail && (
          <Button
            variant="outlined"
            disabled={email.isPending || !to.trim()}
            onClick={() => email.mutate({ to: to.trim() }, { onSuccess: () => setEmailed(translate('Mektup {trim} adresine gönderildi.', { trim: to.trim() })) })}
          >
            {email.isPending ? translate('Gönderiliyor…') : letter.emailCount ? translate('Yeniden gönder') : translate('Sistemden gönder')}
          </Button>
        )}
        {canManage && (
          <Button variant="contained" disabled={sent.isPending} onClick={() => sent.mutate({ sent: !letter.sentAt }, { onSuccess: onClose })}>
            {letter.sentAt ? translate('Gönderildi işaretini kaldır') : translate('Gönderildi olarak işaretle')}
          </Button>
        )}
      </DialogActions>
    </Dialog>
  );
}

function ResponseDialog({ letter, onClose }: { letter: StatementLetter; onClose(): void }) {
  const [response, setResponse] = useState<LetterResponse>(letter.response === 'PENDING' ? 'AGREED' : letter.response);
  const [amount, setAmount] = useState(letter.reportedBalance !== null ? kurusInput(Math.abs(letter.reportedBalance)) : '');
  const [dir, setDir] = useState<'DEBIT' | 'CREDIT'>(letter.reportedBalance !== null && letter.reportedBalance < 0 ? 'CREDIT' : letter.balance < 0 ? 'CREDIT' : 'DEBIT');
  const [note, setNote] = useState(letter.responseNote ?? '');
  const [error, setError] = useState<string | null>(null);
  const save = useRelMutation((api, body: object) => api.post<StatementLetter>(`/finance/statement-letters/${letter.id}/response`, body));
  const submit = () => {
    let reportedBalance: number | null = null;
    if (response === 'DISAGREED') {
      const k = parseKurus(amount);
      if (k === null || k < 0) return setError(translate('Karşı tarafın bildirdiği bakiyeyi girin.'));
      reportedBalance = dir === 'DEBIT' ? k : -k;
    }
    setError(null);
    save.mutate({ response, reportedBalance, note: note.trim() || null }, { onSuccess: onClose });
  };
  return (
    <Dialog open onClose={save.isPending ? undefined : onClose} fullWidth maxWidth="xs" aria-labelledby="resp-title">
      <DialogTitle id="resp-title">{translate('Cevap:')}{' '}{letter.partyName}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <Typography variant="body2">{translate('Bizim kayıtlarımız:')}{' '}{balanceText(letter.balance)}</Typography>
          <TextField select size="small" label={translate('Cevap')} value={response} onChange={(e) => setResponse(e.target.value as LetterResponse)}>
            <MenuItem value="AGREED">{translate('Mutabık')}</MenuItem>
            <MenuItem value="DISAGREED">{translate('Mutabık değil')}</MenuItem>
            <MenuItem value="NO_RESPONSE">{translate('Cevapsız')}</MenuItem>
            <MenuItem value="PENDING">{translate('Cevap bekleniyor')}</MenuItem>
          </TextField>
          {response === 'DISAGREED' && (
            <Stack direction="row" spacing={1}>
              <TextField size="small" label={translate('Bildirdikleri bakiye (TL)')} value={amount} onChange={(e) => setAmount(e.target.value)} required sx={{ flex: 1 }} slotProps={{ htmlInput: { inputMode: 'decimal' } }} />
              <TextField select size="small" label={translate('Yön')} value={dir} onChange={(e) => setDir(e.target.value as 'DEBIT' | 'CREDIT')} sx={{ minWidth: 150 }}>
                <MenuItem value="DEBIT">{translate('Cari bize borçlu')}</MenuItem>
                <MenuItem value="CREDIT">{translate('Biz cariye borçluyuz')}</MenuItem>
              </TextField>
            </Stack>
          )}
          <TextField size="small" label={translate('Not (farkın nedeni vb.)')} value={note} onChange={(e) => setNote(e.target.value)} multiline minRows={2} slotProps={{ htmlInput: { maxLength: 1000 } }} />
          {error && <Alert severity="warning">{error}</Alert>}
          <ErrorAlert error={save.error} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={save.isPending}>{translate('Vazgeç')}</Button>
        <Button variant="contained" onClick={submit} disabled={save.isPending}>
          {translate('Kaydet')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

function PdfButton({ letter }: { letter: StatementLetter }) {
  const { api } = useSession();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      const f = await api.download(`/finance/statement-letters/${letter.id}/pdf`, 'mutabakat.pdf');
      saveBlob(f.blob, f.filename);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <Button size="small" startIcon={<DownloadIcon />} disabled={busy} onClick={() => void run()} aria-label={translate('{partyName} mutabakat mektubu PDF', { partyName: letter.partyName })}>
        {translate('PDF')}
      </Button>
      {error ? <ErrorAlert error={error} /> : null}
    </>
  );
}

function RoundView({ id, onBack }: { id: string; onBack(): void }) {
  const q = useRound(id);
  const [mail, setMail] = useState<StatementLetter | null>(null);
  const [answer, setAnswer] = useState<StatementLetter | null>(null);
  const [closing, setClosing] = useState(false);
  const [filter, setFilter] = useState<LetterResponse | 'ALL'>('ALL');
  const close = useRelMutation((api) => api.post(`/finance/statement-rounds/${id}/close`, {}));
  const bulk = useRelMutation((api) => api.post<RoundEmailResult>(`/finance/statement-rounds/${id}/email`, {}));
  const mailSettings = useRelMutation((api, body: { attachPdf: boolean }) => api.post(`/finance/statement-rounds/${id}/email-settings`, body));
  const [bulkResult, setBulkResult] = useState<RoundEmailResult | null>(null);
  const r = q.data;
  const letters = (r?.letters ?? []).filter((l) => filter === 'ALL' || l.response === filter);
  return (
    <Box>
      <Link component="button" type="button" onClick={onBack} underline="hover" variant="body2" sx={{ mb: 1 }}>
        {translate('← Turlar')}
      </Link>
      {q.isPending && <Loading />}
      <ErrorAlert error={q.error} onRetry={() => void q.refetch()} />
      {r && (
        <>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'center' }} sx={{ mb: 2 }}>
            <Box sx={{ flex: 1 }}>
              <Typography component="h2" sx={{ fontSize: 18, fontWeight: 600 }}>
                {r.title}
              </Typography>
              <Typography variant="body2" color="text.secondary">
                {r.businessName} · {translate('kesim {tarih}', { tarih: fmtDate(r.cutoffDate) })} · {r.statusLabel} · {r.createdByName}
              </Typography>
            </Box>
            <ExportButtons path={`/finance/statement-rounds/${r.id}/export`} name={`mutabakat-${r.cutoffDate}`} disabled={r.letters.length === 0} />
            {r.canManage && r.status === 'OPEN' && r.emailAttachPdf !== undefined && (
              <FormControlLabel
                data-tour="muh-mutabakat-pdf-eki"
                control={<Switch checked={r.emailAttachPdf} disabled={mailSettings.isPending} onChange={(e) => mailSettings.mutate({ attachPdf: e.target.checked })} />}
                label={translate('E-postaya PDF ekle')}
              />
            )}
            {r.canManage && r.status === 'OPEN' && (
              <Button variant="outlined" disabled={bulk.isPending} onClick={() => bulk.mutate(undefined, { onSuccess: (res) => setBulkResult(res) })}>
                {bulk.isPending ? translate('Gönderiliyor…') : translate('Tümüne e-posta gönder')}
              </Button>
            )}
            {r.canManage && r.status === 'OPEN' && (
              <Button variant="outlined" onClick={() => setClosing(true)}>
                {translate('Turu kapat|mutabakat')}
              </Button>
            )}
          </Stack>
          <Grid container spacing={2} sx={{ mb: 2 }}>
            <Grid size={{ xs: 6, md: 3 }}>
              <StatTile label={translate('Mektup')} value={String(r.summary.letters)} note={translate('{sent} gönderildi', { sent: r.summary.sent })} />
            </Grid>
            <Grid size={{ xs: 6, md: 3 }}>
              <StatTile label={translate('Cevap')} value={`${r.summary.answered} / ${r.summary.letters}`} note={translate('{pending} bekliyor · {noResponse} cevapsız', { pending: r.summary.pending, noResponse: r.summary.noResponse })} />
            </Grid>
            <Grid size={{ xs: 6, md: 3 }}>
              <StatTile label={translate('Mutabık')} value={String(r.summary.agreed)} note={translate('{disagreed} mutabık değil', { disagreed: r.summary.disagreed })} />
            </Grid>
            <Grid size={{ xs: 6, md: 3 }}>
              <StatTile label={translate('Bildirilen farklar')} value={fmtMoney(r.summary.differenceTotal)} note={translate('{n} caride fark', { n: r.summary.differenceCount })} />
            </Grid>
          </Grid>
          {r.note && (
            <Alert severity="info" sx={{ mb: 2 }}>
              {translate('Mektup notu:')}{' '}{r.note}
            </Alert>
          )}
          <TextField select size="small" label={translate('Cevaba göre')} value={filter} onChange={(e) => setFilter(e.target.value as LetterResponse | 'ALL')} sx={{ mb: 2, minWidth: 200 }}>
            <MenuItem value="ALL">{translate('Hepsi')}</MenuItem>
            <MenuItem value="PENDING">{translate('Cevap bekleniyor')}</MenuItem>
            <MenuItem value="AGREED">{translate('Mutabık')}</MenuItem>
            <MenuItem value="DISAGREED">{translate('Mutabık değil')}</MenuItem>
            <MenuItem value="NO_RESPONSE">{translate('Cevapsız')}</MenuItem>
          </TextField>
          {letters.length === 0 ? (
            <EmptyState title={translate('Mektup yok')} text={translate('Bu süzgece uyan mektup yok.')} />
          ) : (
            <ResponsiveTable
              label={translate('Mutabakat mektupları')}
              rows={letters}
              rowKey={(l) => l.id}
              card={(l) => ({
                label: l.partyName,
                title: (
                  <Link component={RouterLink} to={partyPath(l.partyId)} underline="hover">
                    {l.partyName}
                  </Link>
                ),
                subtitle: `${l.reference}${l.sentAt ? translate(' · gönderildi {tarih}', { tarih: fmtDate(l.sentAt.slice(0, 10)) }) : translate(' · gönderilmedi')}`,
                amount: balanceText(l.balance),
                amountLabel: translate('Kesimdeki bakiye'),
                badge: <StatusBadge status={LETTER_BADGE[l.response]} label={l.responseLabel} />,
                fields: [l.responseNote ? { label: translate('Not'), value: l.responseNote } : null, l.difference !== null ? { label: translate('Fark'), value: fmtMoney(l.difference) } : null],
                actions: (
                  <>
                    <PdfButton letter={l} />
                    <Button size="small" onClick={() => setMail(l)} aria-label={translate('{partyName} e-posta metni', { partyName: l.partyName })}>
                      {translate('E-posta')}
                    </Button>
                    {r.canManage && (
                      <Button size="small" onClick={() => setAnswer(l)} aria-label={translate('{partyName} cevabını gir', { partyName: l.partyName })}>
                        {translate('Cevap')}
                      </Button>
                    )}
                  </>
                ),
              })}
            >
            <TableContainer component={Card}>
              <Table size="small" aria-label={translate('Mutabakat mektupları')}>
                <TableHead>
                  <TableRow>
                    <TableCell>{translate('Cari')}</TableCell>
                    <TableCell align="right">{translate('Kesimdeki bakiye')}</TableCell>
                    <TableCell>{translate('Cevap')}</TableCell>
                    <TableCell align="right" sx={{ display: { xs: 'none', sm: 'table-cell' } }}>
                      {translate('Fark')}
                    </TableCell>
                    <TableCell />
                  </TableRow>
                </TableHead>
                <TableBody>
                  {letters.map((l) => (
                    <TableRow key={l.id} hover>
                      <TableCell>
                        <Link component={RouterLink} to={partyPath(l.partyId)} underline="hover">
                          {l.partyName}
                        </Link>
                        <Typography variant="caption" color="text.secondary" component="div">
                          {l.reference}
                          {l.sentAt ? translate(' · gönderildi {tarih}', { tarih: fmtDate(l.sentAt.slice(0, 10)) }) : translate(' · gönderilmedi')}
                        </Typography>
                      </TableCell>
                      <TableCell align="right" sx={NUM}>
                        {balanceText(l.balance)}
                      </TableCell>
                      <TableCell>
                        <StatusBadge status={LETTER_BADGE[l.response]} label={l.responseLabel} />
                        {l.responseNote && (
                          <Typography variant="caption" color="text.secondary" component="div" sx={{ maxWidth: 220 }}>
                            {l.responseNote}
                          </Typography>
                        )}
                      </TableCell>
                      <TableCell align="right" sx={{ ...NUM, display: { xs: 'none', sm: 'table-cell' } }}>
                        {l.difference !== null ? fmtMoney(l.difference) : '–'}
                      </TableCell>
                      <TableCell align="right">
                        <Stack direction="row" spacing={0.5} justifyContent="flex-end" useFlexGap flexWrap="wrap">
                          <PdfButton letter={l} />
                          <Button size="small" onClick={() => setMail(l)} aria-label={translate('{partyName} e-posta metni', { partyName: l.partyName })}>
                            {translate('E-posta')}
                          </Button>
                          {r.canManage && (
                            <Button size="small" onClick={() => setAnswer(l)} aria-label={translate('{partyName} cevabını gir', { partyName: l.partyName })}>
                              {translate('Cevap')}
                            </Button>
                          )}
                        </Stack>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
            </ResponsiveTable>
          )}
          {mail && <MailDialog letter={mail} canManage={r.canManage} onClose={() => setMail(null)} />}
          {answer && <ResponseDialog letter={answer} onClose={() => setAnswer(null)} />}
          {bulkResult && (
            <Dialog open onClose={() => setBulkResult(null)} fullWidth maxWidth="sm" aria-labelledby="bulk-mail-title">
              <DialogTitle id="bulk-mail-title">{translate('Toplu e-posta')}</DialogTitle>
              <DialogContent>
                <Stack spacing={1.5} sx={{ mt: 1 }}>
                  <Alert severity={bulkResult.sent.length ? 'success' : 'info'}>{translate('{n} mektup gönderildi.', { n: bulkResult.sent.length })}</Alert>
                  {bulkResult.skipped.length > 0 && (
                    <Table size="small" aria-label={translate('Gönderilmeyen mektuplar')}>
                      <TableHead>
                        <TableRow>
                          <TableCell>{translate('Cari')}</TableCell>
                          <TableCell>{translate('Neden gönderilmedi')}</TableCell>
                        </TableRow>
                      </TableHead>
                      <TableBody>
                        {bulkResult.skipped.map((s) => (
                          <TableRow key={s.partyName}>
                            <TableCell>{s.partyName}</TableCell>
                            <TableCell>{s.reason}</TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  )}
                </Stack>
              </DialogContent>
              <DialogActions>
                <Button onClick={() => setBulkResult(null)}>{translate('Kapat')}</Button>
              </DialogActions>
            </Dialog>
          )}
          <ErrorAlert error={bulk.error ?? mailSettings.error} />
          <ConfirmDialog
            open={closing}
            title={translate('Turu kapat|mutabakat')}
            text={translate('Cevap gelmeyen {pending} mektup "cevapsız" olarak işaretlenir. Sonradan gelen cevaplar yine girilebilir.', { pending: r.summary.pending })}
            confirmLabel={translate('Kapat')}
            busy={close.isPending}
            error={close.error}
            onConfirm={() => close.mutate(undefined, { onSuccess: () => setClosing(false) })}
            onClose={() => setClosing(false)}
          />
        </>
      )}
    </Box>
  );
}

function Rounds({ onOpen }: { onOpen(id: string): void }) {
  const q = useRounds();
  const [creating, setCreating] = useState(false);
  const creatable = (q.data?.businesses ?? []).filter((b) => b.canCreate);
  const partial = (q.data?.businesses ?? []).some((b) => !b.fullScope);
  return (
    <Box>
      <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 2 }}>
        <Typography variant="body2" color="text.secondary" sx={{ flex: 1 }}>
          {translate('Bir tur, kesim tarihindeki bakiyeleri dondurur; her cari için PDF mektup ve e-posta metni hazırlanır, cevaplar burada izlenir.')}
        </Typography>
        {creatable.length > 0 && (
          <Button variant="contained" onClick={() => setCreating(true)} data-tour="h-mutabakat-yeni">
            {translate('Yeni tur')}
          </Button>
        )}
      </Stack>
      {partial && (
        <Alert severity="info" sx={{ mb: 2 }}>
          {translate('Mutabakat bakiyesi işletmenin bütün şubelerinden hesaplanır; yalnız bazı şubelerini gördüğünüz işletmede tur başlatamazsınız.')}
        </Alert>
      )}
      {q.isPending && <Loading />}
      <ErrorAlert error={q.error} onRetry={() => void q.refetch()} />
      {q.data && q.data.items.length === 0 && <EmptyState title={translate('Mutabakat turu yok')} text={translate('İlk turu başlatarak carilerinize mutabakat mektubu hazırlayın.')} />}
      {q.data && q.data.items.length > 0 && (
        <ResponsiveTable
          label={translate('Mutabakat turları')}
          rows={q.data.items}
          rowKey={(r) => r.id}
          card={(r) => ({
            label: r.title,
            title: r.title,
            subtitle: `${r.businessName} · ${translate('kesim {tarih}', { tarih: fmtDate(r.cutoffDate) })}`,
            amount: translate('{n} mektup', { n: r.summary.letters }),
            badge: <StatusBadge status={r.status === 'OPEN' ? 'info' : 'locked'} label={r.statusLabel} />,
            fields: [
              { label: translate('Cevap'), value: translate('{n} ({mutabik} mutabık)', { n: r.summary.answered, mutabik: r.summary.agreed }) },
              { label: translate('Fark'), value: fmtMoney(r.summary.differenceTotal) },
            ],
            onOpen: () => onOpen(r.id),
          })}
        >
        <TableContainer component={Card}>
          <Table size="small" aria-label={translate('Mutabakat turları')}>
            <TableHead>
              <TableRow>
                <TableCell>{translate('Tur')}</TableCell>
                <TableCell>{translate('Kesim')}</TableCell>
                <TableCell align="right">{translate('Mektup')}</TableCell>
                <TableCell align="right" sx={{ display: { xs: 'none', sm: 'table-cell' } }}>
                  {translate('Cevap')}
                </TableCell>
                <TableCell align="right" sx={{ display: { xs: 'none', sm: 'table-cell' } }}>
                  {translate('Fark')}
                </TableCell>
                <TableCell>{translate('Durum')}</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {q.data.items.map((r) => (
                <TableRow key={r.id} hover>
                  <TableCell>
                    <Link component="button" type="button" onClick={() => onOpen(r.id)} underline="hover" sx={{ textAlign: 'left' }}>
                      {r.title}
                    </Link>
                    <Typography variant="caption" color="text.secondary" component="div">
                      {r.businessName}
                    </Typography>
                  </TableCell>
                  <TableCell sx={{ whiteSpace: 'nowrap' }}>{fmtDate(r.cutoffDate)}</TableCell>
                  <TableCell align="right" sx={NUM}>
                    {r.summary.letters}
                  </TableCell>
                  <TableCell align="right" sx={{ ...NUM, display: { xs: 'none', sm: 'table-cell' } }}>
                    {r.summary.answered} ({translate('{n} mutabık', { n: r.summary.agreed })})
                  </TableCell>
                  <TableCell align="right" sx={{ ...NUM, display: { xs: 'none', sm: 'table-cell' } }}>
                    {fmtMoney(r.summary.differenceTotal)}
                  </TableCell>
                  <TableCell>
                    <StatusBadge status={r.status === 'OPEN' ? 'info' : 'locked'} label={r.statusLabel} />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
        </ResponsiveTable>
      )}
      {creating && q.data && (
        <NewRoundDialog
          businesses={creatable}
          today={q.data.today}
          onClose={() => setCreating(false)}
          onCreated={(id) => {
            setCreating(false);
            onOpen(id);
          }}
        />
      )}
    </Box>
  );
}

function OverduePromises() {
  const [state, setState] = useState<'OVERDUE' | 'OPEN' | 'ALL'>('OVERDUE');
  const q = usePromiseList(state);
  return (
    <Box>
      <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 2 }}>
        <TextField select size="small" label={translate('Sözler')} value={state} onChange={(e) => setState(e.target.value as typeof state)} sx={{ minWidth: 220 }}>
          <MenuItem value="OVERDUE">{translate('Günü geçmiş, tutulmamış')}</MenuItem>
          <MenuItem value="OPEN">{translate('Açık (bekleyen ve geciken)')}</MenuItem>
          <MenuItem value="ALL">{translate('Hepsi')}</MenuItem>
        </TextField>
        {q.data && (
          <Typography variant="body2" color="text.secondary">
            {translate('{n} söz · eksik {tutar}', { n: q.data.totals.count, tutar: fmtMoney(q.data.totals.missing) })}
          </Typography>
        )}
      </Stack>
      {q.isPending && <Loading />}
      <ErrorAlert error={q.error} onRetry={() => void q.refetch()} />
      {q.data && q.data.items.length === 0 && <EmptyState title={translate('Söz yok')} text={state === 'OVERDUE' ? translate('Günü geçip tutulmayan ödeme sözü yok.') : translate('Kayıtlı ödeme sözü yok.')} />}
      {q.data && q.data.items.length > 0 && <PromiseTable items={q.data.items} showParty />}
    </Box>
  );
}

function DisputedInvoices() {
  const [status, setStatus] = useState<DisputeStatus | 'ALL'>('OPEN');
  const q = useDisputeList(status);
  const [resolving, setResolving] = useState<InvoiceDispute | null>(null);
  return (
    <Box>
      <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 2 }}>
        <TextField select size="small" label={translate('İtirazlar')} value={status} onChange={(e) => setStatus(e.target.value as typeof status)} sx={{ minWidth: 200 }}>
          <MenuItem value="OPEN">{translate('Açık')}</MenuItem>
          <MenuItem value="ACCEPTED">{translate('Kabul edilen')}</MenuItem>
          <MenuItem value="REJECTED">{translate('Reddedilen')}</MenuItem>
          <MenuItem value="ALL">{translate('Hepsi')}</MenuItem>
        </TextField>
        {q.data && (
          <Typography variant="body2" color="text.secondary">
            {translate('{n} itiraz', { n: q.data.totals.count })} · {fmtMoney(q.data.totals.amount)}
          </Typography>
        )}
      </Stack>
      {q.isPending && <Loading />}
      <ErrorAlert error={q.error} onRetry={() => void q.refetch()} />
      {q.data && q.data.items.length === 0 && <EmptyState title={translate('İtiraz yok')} text={translate('Bu durumda itirazlı fatura yok.')} />}
      {q.data && q.data.items.length > 0 && <DisputeTable items={q.data.items} showParty canResolve onResolve={setResolving} />}
      {resolving && <ResolveDialog dispute={resolving} onClose={() => setResolving(null)} />}
    </Box>
  );
}

const TABS = [
  { value: 'turlar', label: tx('Mutabakat turları') },
  { value: 'sozler', label: tx('Ödeme sözleri') },
  { value: 'itirazlar', label: tx('İtirazlı faturalar') },
];

export function MutabakatPage() {
  const [params, setParams] = useSearchParams();
  const tab = TABS.some((t) => t.value === params.get('sekme')) ? (params.get('sekme') as string) : 'turlar';
  const roundId = params.get('tur');
  const set = useMemo(
    () => (patch: Record<string, string | null>) => {
      const next = new URLSearchParams(params);
      for (const [k, v] of Object.entries(patch)) {
        if (v) next.set(k, v);
        else next.delete(k);
      }
      setParams(next, { replace: true });
    },
    [params, setParams],
  );
  return (
    <>
      <PageHeader title={translate('Cari mutabakat')} subtitle={translate('Mutabakat mektupları ve cevapları, vadesi geçen ödeme sözleri, itirazlı faturalar.')} />
      <Tabs value={tab} onChange={(_, v: string) => set({ sekme: v === 'turlar' ? null : v, tur: null })} variant="scrollable" sx={{ mb: 2 }} aria-label={translate('Cari mutabakat bölümleri')}>
        {TABS.map((t) => (
          <Tab key={t.value} value={t.value} label={translate(t.label)} />
        ))}
      </Tabs>
      {tab === 'turlar' && (roundId ? <RoundView id={roundId} onBack={() => set({ tur: null })} /> : <Rounds onOpen={(id) => set({ tur: id })} />)}
      {tab === 'sozler' && <OverduePromises />}
      {tab === 'itirazlar' && <DisputedInvoices />}
    </>
  );
}
