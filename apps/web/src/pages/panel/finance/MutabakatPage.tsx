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
import { DisputeTable, ResolveDialog } from './PartyDisputesTab';
import { PromiseTable } from './PartyPromisesTab';
import type { InvoiceDispute } from '../../../lib/partyRelations';

const NUM = { fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' } as const;
const balanceText = (net: number) => (net === 0 ? 'Bakiye yok' : `${fmtMoney(Math.abs(net))} ${net > 0 ? 'borç' : 'alacak'}`);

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
    <Dialog open onClose={onClose} fullWidth maxWidth="sm" aria-labelledby="round-title">
      <DialogTitle id="round-title">Yeni mutabakat turu</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          {businesses.length > 1 && (
            <TextField select size="small" label="İşletme" value={businessId} onChange={(e) => { setBusinessId(e.target.value); setPicked([]); }}>
              {businesses.map((b) => (
                <MenuItem key={b.id} value={b.id}>
                  {b.name}
                </MenuItem>
              ))}
            </TextField>
          )}
          <DayField label="Kesim tarihi" value={cutoff} onChange={setCutoff} max={today} required fullWidth />
          <TextField size="small" label="Tur adı (isteğe bağlı)" value={title} onChange={(e) => setTitle(e.target.value)} slotProps={{ htmlInput: { maxLength: 120 } }} />
          <TextField size="small" label="Mektuba eklenecek not" value={note} onChange={(e) => setNote(e.target.value)} multiline minRows={2} slotProps={{ htmlInput: { maxLength: 1000 } }} />
          <RadioGroup value={mode} onChange={(e) => setMode(e.target.value as 'ALL' | 'PICK')} aria-label="Cari seçimi">
            <FormControlLabel value="ALL" control={<Radio size="small" />} label={`Kesimde bakiyesi olan bütün cariler (${withBalance.length})`} />
            <FormControlLabel value="PICK" control={<Radio size="small" />} label="Carileri ben seçeceğim" />
          </RadioGroup>
          {preview.isPending && <Loading rows={2} />}
          <ErrorAlert error={preview.error} />
          {mode === 'PICK' && preview.data && (
            <>
              <Stack direction="row" spacing={1} alignItems="center">
                <TextField size="small" label="Cari ara" value={filter} onChange={(e) => setFilter(e.target.value)} sx={{ flex: 1 }} />
                <Button size="small" onClick={() => setPicked(withBalance.map((i) => i.id))}>
                  Bakiyelileri seç
                </Button>
                <Button size="small" onClick={() => setPicked([])}>
                  Temizle
                </Button>
              </Stack>
              <Box role="group" aria-label="Cariler" sx={{ maxHeight: 260, overflow: 'auto', border: 1, borderColor: 'divider', borderRadius: 1, px: 1 }}>
                {visible.length === 0 && (
                  <Typography variant="body2" color="text.secondary" sx={{ py: 1 }}>
                    Eşleşen cari yok.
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
                        {!i.email ? ' · e-posta yok' : ''}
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
        <Button onClick={onClose}>Vazgeç</Button>
        <Button variant="contained" onClick={submit} disabled={!businessId || !cutoff || count === 0 || save.isPending}>
          {count} mektup oluştur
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
    <Dialog open onClose={onClose} fullWidth maxWidth="sm" aria-labelledby="mail-title">
      <DialogTitle id="mail-title">E-posta metni: {letter.partyName}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <Alert severity="info">
            "Sistemden gönder" mektubu e-postayla yollar (tur ayarı açıksa PDF ekiyle); e-postadaki bağlantıdan cari mektubu PDF olarak indirir ve "Mutabıkız / Mutabık değiliz" cevabını kendi verir, cevap bu tura düşer. İsterseniz metni kopyalayıp kendi e-posta programınızdan da gönderebilirsiniz.
          </Alert>
          {!letter.mail.to && <Alert severity="warning">Cari kartında e-posta adresi yok; alıcıyı yazın.</Alert>}
          {!!letter.emailCount && (
            <Typography variant="body2" color="text.secondary">
              Sistemden {letter.emailCount} kez gönderildi{letter.emailedTo ? ` (son: ${letter.emailedTo}${letter.emailedAt ? `, ${fmtDate(letter.emailedAt)}` : ''})` : ''}.{' '}
              {letter.linkOpenedAt ? `Cari bağlantıyı ${fmtDate(letter.linkOpenedAt)} günü açtı.` : 'Cari bağlantıyı henüz açmadı.'}
            </Typography>
          )}
          <TextField size="small" label="Alıcı" type="email" value={to} onChange={(e) => setTo(e.target.value)} slotProps={{ input: { readOnly: !canEmail } }} />
          <Stack direction="row" spacing={1} alignItems="flex-start">
            <TextField size="small" label="Konu" value={letter.mail.subject} fullWidth slotProps={{ input: { readOnly: true } }} />
            <Button size="small" startIcon={<ContentCopyIcon />} onClick={() => void copy('Konu', letter.mail.subject)} aria-label="Konuyu kopyala">
              Kopyala
            </Button>
          </Stack>
          <TextField size="small" label="Gövde" value={letter.mail.body} fullWidth multiline minRows={8} slotProps={{ input: { readOnly: true } }} />
          <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap">
            <Button size="small" startIcon={<ContentCopyIcon />} onClick={() => void copy('Gövde', letter.mail.body)}>
              Gövdeyi kopyala
            </Button>
            <Button size="small" component="a" href={letter.mail.mailto}>
              E-posta programında aç
            </Button>
          </Stack>
          {copied && (
            <Typography variant="body2" color="success.main" role="status">
              {copied} panoya kopyalandı.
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
        <Button onClick={onClose}>Kapat</Button>
        {canEmail && (
          <Button
            variant="outlined"
            disabled={email.isPending || !to.trim()}
            onClick={() => email.mutate({ to: to.trim() }, { onSuccess: () => setEmailed(`Mektup ${to.trim()} adresine gönderildi.`) })}
          >
            {email.isPending ? 'Gönderiliyor…' : letter.emailCount ? 'Yeniden gönder' : 'Sistemden gönder'}
          </Button>
        )}
        {canManage && (
          <Button variant="contained" disabled={sent.isPending} onClick={() => sent.mutate({ sent: !letter.sentAt }, { onSuccess: onClose })}>
            {letter.sentAt ? 'Gönderildi işaretini kaldır' : 'Gönderildi olarak işaretle'}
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
      if (k === null || k < 0) return setError('Karşı tarafın bildirdiği bakiyeyi girin.');
      reportedBalance = dir === 'DEBIT' ? k : -k;
    }
    setError(null);
    save.mutate({ response, reportedBalance, note: note.trim() || null }, { onSuccess: onClose });
  };
  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="xs" aria-labelledby="resp-title">
      <DialogTitle id="resp-title">Cevap: {letter.partyName}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <Typography variant="body2">Bizim kayıtlarımız: {balanceText(letter.balance)}</Typography>
          <TextField select size="small" label="Cevap" value={response} onChange={(e) => setResponse(e.target.value as LetterResponse)}>
            <MenuItem value="AGREED">Mutabık</MenuItem>
            <MenuItem value="DISAGREED">Mutabık değil</MenuItem>
            <MenuItem value="NO_RESPONSE">Cevapsız</MenuItem>
            <MenuItem value="PENDING">Cevap bekleniyor</MenuItem>
          </TextField>
          {response === 'DISAGREED' && (
            <Stack direction="row" spacing={1}>
              <TextField size="small" label="Bildirdikleri bakiye (TL)" value={amount} onChange={(e) => setAmount(e.target.value)} required sx={{ flex: 1 }} slotProps={{ htmlInput: { inputMode: 'decimal' } }} />
              <TextField select size="small" label="Yön" value={dir} onChange={(e) => setDir(e.target.value as 'DEBIT' | 'CREDIT')} sx={{ minWidth: 150 }}>
                <MenuItem value="DEBIT">Cari bize borçlu</MenuItem>
                <MenuItem value="CREDIT">Biz cariye borçluyuz</MenuItem>
              </TextField>
            </Stack>
          )}
          <TextField size="small" label="Not (farkın nedeni vb.)" value={note} onChange={(e) => setNote(e.target.value)} multiline minRows={2} slotProps={{ htmlInput: { maxLength: 1000 } }} />
          {error && <Alert severity="warning">{error}</Alert>}
          <ErrorAlert error={save.error} />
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
      <Button size="small" startIcon={<DownloadIcon />} disabled={busy} onClick={() => void run()} aria-label={`${letter.partyName} mutabakat mektubu PDF`}>
        PDF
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
        ← Turlar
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
                {r.businessName} · kesim {fmtDate(r.cutoffDate)} · {r.statusLabel} · {r.createdByName}
              </Typography>
            </Box>
            <ExportButtons path={`/finance/statement-rounds/${r.id}/export`} name={`mutabakat-${r.cutoffDate}`} disabled={r.letters.length === 0} />
            {r.canManage && r.status === 'OPEN' && r.emailAttachPdf !== undefined && (
              <FormControlLabel
                data-tour="muh-mutabakat-pdf-eki"
                control={<Switch checked={r.emailAttachPdf} disabled={mailSettings.isPending} onChange={(e) => mailSettings.mutate({ attachPdf: e.target.checked })} />}
                label="E-postaya PDF ekle"
              />
            )}
            {r.canManage && r.status === 'OPEN' && (
              <Button variant="outlined" disabled={bulk.isPending} onClick={() => bulk.mutate(undefined, { onSuccess: (res) => setBulkResult(res) })}>
                {bulk.isPending ? 'Gönderiliyor…' : 'Tümüne e-posta gönder'}
              </Button>
            )}
            {r.canManage && r.status === 'OPEN' && (
              <Button variant="outlined" onClick={() => setClosing(true)}>
                Turu kapat
              </Button>
            )}
          </Stack>
          <Grid container spacing={2} sx={{ mb: 2 }}>
            <Grid size={{ xs: 6, md: 3 }}>
              <StatTile label="Mektup" value={String(r.summary.letters)} note={`${r.summary.sent} gönderildi`} />
            </Grid>
            <Grid size={{ xs: 6, md: 3 }}>
              <StatTile label="Cevap" value={`${r.summary.answered} / ${r.summary.letters}`} note={`${r.summary.pending} bekliyor · ${r.summary.noResponse} cevapsız`} />
            </Grid>
            <Grid size={{ xs: 6, md: 3 }}>
              <StatTile label="Mutabık" value={String(r.summary.agreed)} note={`${r.summary.disagreed} mutabık değil`} />
            </Grid>
            <Grid size={{ xs: 6, md: 3 }}>
              <StatTile label="Bildirilen farklar" value={fmtMoney(r.summary.differenceTotal)} note={`${r.summary.differenceCount} caride fark`} />
            </Grid>
          </Grid>
          {r.note && (
            <Alert severity="info" sx={{ mb: 2 }}>
              Mektup notu: {r.note}
            </Alert>
          )}
          <TextField select size="small" label="Cevaba göre" value={filter} onChange={(e) => setFilter(e.target.value as LetterResponse | 'ALL')} sx={{ mb: 2, minWidth: 200 }}>
            <MenuItem value="ALL">Hepsi</MenuItem>
            <MenuItem value="PENDING">Cevap bekleniyor</MenuItem>
            <MenuItem value="AGREED">Mutabık</MenuItem>
            <MenuItem value="DISAGREED">Mutabık değil</MenuItem>
            <MenuItem value="NO_RESPONSE">Cevapsız</MenuItem>
          </TextField>
          {letters.length === 0 ? (
            <EmptyState title="Mektup yok" text="Bu süzgece uyan mektup yok." />
          ) : (
            <ResponsiveTable
              label="Mutabakat mektupları"
              rows={letters}
              rowKey={(l) => l.id}
              card={(l) => ({
                label: l.partyName,
                title: (
                  <Link component={RouterLink} to={partyPath(l.partyId)} underline="hover">
                    {l.partyName}
                  </Link>
                ),
                subtitle: `${l.reference}${l.sentAt ? ` · gönderildi ${fmtDate(l.sentAt.slice(0, 10))}` : ' · gönderilmedi'}`,
                amount: balanceText(l.balance),
                amountLabel: 'Kesimdeki bakiye',
                badge: <StatusBadge status={LETTER_BADGE[l.response]} label={l.responseLabel} />,
                fields: [l.responseNote ? { label: 'Not', value: l.responseNote } : null, l.difference !== null ? { label: 'Fark', value: fmtMoney(l.difference) } : null],
                actions: (
                  <>
                    <PdfButton letter={l} />
                    <Button size="small" onClick={() => setMail(l)} aria-label={`${l.partyName} e-posta metni`}>
                      E-posta
                    </Button>
                    {r.canManage && (
                      <Button size="small" onClick={() => setAnswer(l)} aria-label={`${l.partyName} cevabını gir`}>
                        Cevap
                      </Button>
                    )}
                  </>
                ),
              })}
            >
            <TableContainer component={Card}>
              <Table size="small" aria-label="Mutabakat mektupları">
                <TableHead>
                  <TableRow>
                    <TableCell>Cari</TableCell>
                    <TableCell align="right">Kesimdeki bakiye</TableCell>
                    <TableCell>Cevap</TableCell>
                    <TableCell align="right" sx={{ display: { xs: 'none', sm: 'table-cell' } }}>
                      Fark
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
                          {l.sentAt ? ` · gönderildi ${fmtDate(l.sentAt.slice(0, 10))}` : ' · gönderilmedi'}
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
                          <Button size="small" onClick={() => setMail(l)} aria-label={`${l.partyName} e-posta metni`}>
                            E-posta
                          </Button>
                          {r.canManage && (
                            <Button size="small" onClick={() => setAnswer(l)} aria-label={`${l.partyName} cevabını gir`}>
                              Cevap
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
              <DialogTitle id="bulk-mail-title">Toplu e-posta</DialogTitle>
              <DialogContent>
                <Stack spacing={1.5} sx={{ mt: 1 }}>
                  <Alert severity={bulkResult.sent.length ? 'success' : 'info'}>{bulkResult.sent.length} mektup gönderildi.</Alert>
                  {bulkResult.skipped.length > 0 && (
                    <Table size="small" aria-label="Gönderilmeyen mektuplar">
                      <TableHead>
                        <TableRow>
                          <TableCell>Cari</TableCell>
                          <TableCell>Neden gönderilmedi</TableCell>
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
                <Button onClick={() => setBulkResult(null)}>Kapat</Button>
              </DialogActions>
            </Dialog>
          )}
          <ErrorAlert error={bulk.error ?? mailSettings.error} />
          <ConfirmDialog
            open={closing}
            title="Turu kapat"
            text={`Cevap gelmeyen ${r.summary.pending} mektup "cevapsız" olarak işaretlenir. Sonradan gelen cevaplar yine girilebilir.`}
            confirmLabel="Kapat"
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
          Bir tur, kesim tarihindeki bakiyeleri dondurur; her cari için PDF mektup ve e-posta metni hazırlanır, cevaplar burada izlenir.
        </Typography>
        {creatable.length > 0 && (
          <Button variant="contained" onClick={() => setCreating(true)} data-tour="h-mutabakat-yeni">
            Yeni tur
          </Button>
        )}
      </Stack>
      {partial && (
        <Alert severity="info" sx={{ mb: 2 }}>
          Mutabakat bakiyesi işletmenin bütün şubelerinden hesaplanır; yalnız bazı şubelerini gördüğünüz işletmede tur başlatamazsınız.
        </Alert>
      )}
      {q.isPending && <Loading />}
      <ErrorAlert error={q.error} onRetry={() => void q.refetch()} />
      {q.data && q.data.items.length === 0 && <EmptyState title="Mutabakat turu yok" text="İlk turu başlatarak carilerinize mutabakat mektubu hazırlayın." />}
      {q.data && q.data.items.length > 0 && (
        <ResponsiveTable
          label="Mutabakat turları"
          rows={q.data.items}
          rowKey={(r) => r.id}
          card={(r) => ({
            label: r.title,
            title: r.title,
            subtitle: `${r.businessName} · kesim ${fmtDate(r.cutoffDate)}`,
            amount: `${r.summary.letters} mektup`,
            badge: <StatusBadge status={r.status === 'OPEN' ? 'info' : 'locked'} label={r.statusLabel} />,
            fields: [
              { label: 'Cevap', value: `${r.summary.answered} (${r.summary.agreed} mutabık)` },
              { label: 'Fark', value: fmtMoney(r.summary.differenceTotal) },
            ],
            onOpen: () => onOpen(r.id),
          })}
        >
        <TableContainer component={Card}>
          <Table size="small" aria-label="Mutabakat turları">
            <TableHead>
              <TableRow>
                <TableCell>Tur</TableCell>
                <TableCell>Kesim</TableCell>
                <TableCell align="right">Mektup</TableCell>
                <TableCell align="right" sx={{ display: { xs: 'none', sm: 'table-cell' } }}>
                  Cevap
                </TableCell>
                <TableCell align="right" sx={{ display: { xs: 'none', sm: 'table-cell' } }}>
                  Fark
                </TableCell>
                <TableCell>Durum</TableCell>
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
                    {r.summary.answered} ({r.summary.agreed} mutabık)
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
        <TextField select size="small" label="Sözler" value={state} onChange={(e) => setState(e.target.value as typeof state)} sx={{ minWidth: 220 }}>
          <MenuItem value="OVERDUE">Günü geçmiş, tutulmamış</MenuItem>
          <MenuItem value="OPEN">Açık (bekleyen ve geciken)</MenuItem>
          <MenuItem value="ALL">Hepsi</MenuItem>
        </TextField>
        {q.data && (
          <Typography variant="body2" color="text.secondary">
            {q.data.totals.count} söz · eksik {fmtMoney(q.data.totals.missing)}
          </Typography>
        )}
      </Stack>
      {q.isPending && <Loading />}
      <ErrorAlert error={q.error} onRetry={() => void q.refetch()} />
      {q.data && q.data.items.length === 0 && <EmptyState title="Söz yok" text={state === 'OVERDUE' ? 'Günü geçip tutulmayan ödeme sözü yok.' : 'Kayıtlı ödeme sözü yok.'} />}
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
        <TextField select size="small" label="İtirazlar" value={status} onChange={(e) => setStatus(e.target.value as typeof status)} sx={{ minWidth: 200 }}>
          <MenuItem value="OPEN">Açık</MenuItem>
          <MenuItem value="ACCEPTED">Kabul edilen</MenuItem>
          <MenuItem value="REJECTED">Reddedilen</MenuItem>
          <MenuItem value="ALL">Hepsi</MenuItem>
        </TextField>
        {q.data && (
          <Typography variant="body2" color="text.secondary">
            {q.data.totals.count} itiraz · {fmtMoney(q.data.totals.amount)}
          </Typography>
        )}
      </Stack>
      {q.isPending && <Loading />}
      <ErrorAlert error={q.error} onRetry={() => void q.refetch()} />
      {q.data && q.data.items.length === 0 && <EmptyState title="İtiraz yok" text="Bu durumda itirazlı fatura yok." />}
      {q.data && q.data.items.length > 0 && <DisputeTable items={q.data.items} showParty canResolve onResolve={setResolving} />}
      {resolving && <ResolveDialog dispute={resolving} onClose={() => setResolving(null)} />}
    </Box>
  );
}

const TABS = [
  { value: 'turlar', label: 'Mutabakat turları' },
  { value: 'sozler', label: 'Ödeme sözleri' },
  { value: 'itirazlar', label: 'İtirazlı faturalar' },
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
      <PageHeader title="Cari mutabakat" subtitle="Mutabakat mektupları ve cevapları, vadesi geçen ödeme sözleri, itirazlı faturalar." />
      <Tabs value={tab} onChange={(_, v: string) => set({ sekme: v === 'turlar' ? null : v, tur: null })} variant="scrollable" sx={{ mb: 2 }} aria-label="Cari mutabakat bölümleri">
        {TABS.map((t) => (
          <Tab key={t.value} value={t.value} label={t.label} />
        ))}
      </Tabs>
      {tab === 'turlar' && (roundId ? <RoundView id={roundId} onBack={() => set({ tur: null })} /> : <Rounds onOpen={(id) => set({ tur: id })} />)}
      {tab === 'sozler' && <OverduePromises />}
      {tab === 'itirazlar' && <DisputedInvoices />}
    </>
  );
}
