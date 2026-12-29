import { ticketStateLabel } from './reportTicketState';
import { Alert, Box, Button, Checkbox, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, MenuItem, Stack, TextField, Typography } from '@mui/material';
import { useEffect, useRef, useState } from 'react';
import { ApiError } from '../../../api/client';
import { errorText } from '../../../components/common';
import { clearPrint, startPrint, type ReportJob } from './pendingReportPrint';
import { newOpId, type PosApi } from '../posApi';
import { useLanguage } from '../terminalLanguage';
import { CategoryPicker } from './ReportLists';
import type { Choice } from './types';
import type { ProductList, ReportQuery, ReportSection, Selection } from './ReportLists.types';

export type PendingPrint = { job: ReportJob; message?: string };
export type Printing = {
  people: Choice[]; terminals: Choice[]; areas?: Choice[]; printers?: Choice[];
  api: PosApi; query: ReportQuery; dirty: boolean; denied(e: unknown): void;
  pending?: PendingPrint; remember(value: PendingPrint | undefined): void; printKey?: string;
};
type Props = Printing & {
  products: ProductList;
  couriers: boolean;
  active: ReportSection;
  selection: Selection;
  change(value: Selection): void;
  search: string;
};
type Status = {
  clientRequestId: string;
  status: 'PENDING' | 'DISPATCHED' | 'PRINTED' | 'FAILED' | 'CANCELLED';
  noBridge?: boolean;
  printerName?: string;
  error?: string | null;
  errorCode?: string | null;
  jobId?: string;
  jobs?: { id?: string; status?: string; retrying?: boolean; errorCode?: string | null; printerName?: string }[];
};
const statuses = ['PENDING', 'DISPATCHED', 'PRINTED', 'FAILED', 'CANCELLED'];
// X raporu tek yazıcı işi oluşturur. Eski yanıtlar iş ayrıntısı içermeyebilir.
function matchesReport(s: Status, requestId: string, jobId?: string) {
  if (s?.clientRequestId !== requestId || !statuses.includes(s.status)) return false;
  if (jobId && s.jobId && s.jobId !== jobId) return false;
  if (s.jobs === undefined) return true;
  if (!Array.isArray(s.jobs) || s.jobs.length !== 1 || !s.jobs[0]) return false;
  const job = s.jobs[0];
  const expected = jobId ?? s.jobId;
  return (!expected || job.id === expected) && job.status === s.status;
}
const unknown = (s: Status) => s.errorCode === 'DELIVERY_UNKNOWN' || s.jobs?.some(j => j.errorCode === 'DELIVERY_UNKNOWN');
// İlk rapor yanıtı yalnız durum döndürür. FAILED, otomatik tekrar da olabilir.
const retrying = (s: Status) => s.status === 'FAILED' && s.jobs?.some(j => j.retrying);
const bareFailure = (s: Status) => s.status === 'FAILED' && !s.error && !s.errorCode && !s.jobs?.length;
const ended = (s: Status) => s.status === 'PRINTED' || s.status === 'CANCELLED' ||
  (s.status === 'FAILED' && (unknown(s) || (!retrying(s) && !bareFailure(s))));

export function ReportPrint({ api, query, people, terminals, areas = [], printers = [], dirty, denied, active, products, couriers, selection, change, search, pending, remember, printKey }: Props) {
  const { language, t } = useLanguage();
  const [open, setOpen] = useState(false);
  const [sections, setSections] = useState<ReportSection[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);
  const [printerId, setPrinterId] = useState('');
  const retry = pending?.job;
  const nameOf = (rows: Choice[], id: string) => rows.find(row => row.id === id)?.name || t('Bilinmiyor', 'Unknown');
  const [result, setResult] = useState<Status>();
  const onDenied = useRef(denied);
  onDenied.current = denied;
  const requestId = result?.clientRequestId;
  const jobId = result?.jobId;
  const done = !!result && ended(result);

  // Yoklama tek sıra ilerler. Geç gelen bir cevap başka bir işin durumunu
  // değiştiremez. Kuyruk yanıtını hiçbir zaman baskı onayı sayma.
  useEffect(() => {
    if (!requestId || done) return;
    let live = true;
    let attempts = 0;
    let timer: number;
    const check = async () => {
      if (!live) return;
      attempts++;
      try {
        const current = await api.drawer.get<Status>('/print/requests/' + encodeURIComponent(requestId));
        if (!live) return;
        if (matchesReport(current, requestId, jobId)) {
          setResult(previous => previous?.clientRequestId === requestId
            ? { ...current, jobId: jobId ?? current.jobId, printerName: current.jobs?.[0]?.printerName || current.printerName || previous.printerName }
            : previous);
          if (ended(current)) return;
        }
      } catch (e) {
        if (!live) return;
        if (e instanceof ApiError && [401, 403].includes(e.status)) {
          onDenied.current(e);
          return;
        }
      }
      if (attempts < 5) timer = window.setTimeout(check, 2000);
    };
    timer = window.setTimeout(check, 2000);
    return () => { live = false; window.clearTimeout(timer); };
  }, [api, requestId, jobId, done]);

  // Pencere kapanınca rapordaki seçimler değişebilir. Belirsiz bir baskıyı
  // yeniden denerken gösterilen ve doğrulanan seçimler, ilk isteğe aittir.
  const ticketState = (retry ?? query).ticketState;
  const shown = retry ?? selection;
  const shownSections = retry?.sections ?? sections;
  const includeProducts = shownSections.includes('PRODUCTS');
  const invalid = includeProducts && (shown.categories.length > 50 || shown.categories.some(name => name.length > 200));
  const send = async () => {
    if (sending.current || !shownSections.length || invalid) return;
    sending.current = true;
    setBusy(true);
    setError('');
    setResult(undefined);
    const job = retry ?? {
      ...query, ...(printerId ? { printerId } : {}), clientRequestId: newOpId(), sections, language,
      categories: includeProducts ? selection.categories : [], options: includeProducts && selection.options,
    };
    startPrint(printKey, job);
    try {
      const reply = await api.drawer.post<Status>('/reports/x/print', job);
      if (!matchesReport(reply, job.clientRequestId)) throw new Error();
      setResult(reply);
      clearPrint(printKey, job.clientRequestId);
      remember(undefined);
      setOpen(false);
    } catch (e) {
      if (!(e instanceof ApiError) || !e.status || e.status >= 500 || e.status === 408 || e.status === 429) {
        // Sunucu ilk isteği almış olabilir. Aynı numara ve gövdeyle tekrar dene.
        const message = e instanceof ApiError && e.status === 429 ? errorText(e)
          : t('Baskı sonucu alınamadı. Aynı istekle yeniden deneyin.', 'Print result unknown. Retry the same request.');
        remember({ job, message });
      } else {
        clearPrint(printKey, job.clientRequestId);
        remember(undefined);
        setError(errorText(e));
        denied(e);
      }
    } finally {
      sending.current = false;
      setBusy(false);
    }
  };

  const choices: [ReportSection, string][] = [
    ['SUMMARY', t('Özet', 'Summary')], ['PRODUCTS', t('Ürün listesi', 'Product list')],
    ['COURIERS', t('Kurye özeti', 'Courier summary')],
  ];
  const close = () => { if (!sending.current) setOpen(false); };
  const failed = result && (result.status === 'FAILED' || result.status === 'CANCELLED');
  return <Box sx={{ displayPrint: 'none' }}>
    <Button variant="outlined" sx={{ minHeight: 44 }} disabled={busy} onClick={() => {
      if (!retry) { setPrinterId(printers.length === 1 ? printers[0].id : ''); setSections([active]); setError(''); }
      setOpen(true);
    }}>{t('Yazdır', 'Print')}</Button>
    {result && <Alert role={failed ? 'alert' : 'status'} severity={failed ? 'error' : result.status === 'PRINTED' ? 'success' : 'info'} sx={{ mt: 1 }}>
      {result.status === 'CANCELLED' ? t('Baskı iptal edildi.', 'Printing cancelled.') :
        unknown(result) || bareFailure(result) ? t('Teslim belirsiz. Çıktıyı kontrol edin.', 'Delivery uncertain. Check the printout.') :
        retrying(result) ? t('Yeniden baskı otomatik denenecek. Tekrar göndermeyin.', 'Printing will retry automatically. Do not send again.') :
        failed ? result.error || t('Rapor yazdırılamadı.', 'Report printing failed.') :
        result.status === 'PRINTED' ? t('Rapor yazdırıldı.', 'Report printed.') :
        result.noBridge ? t('Yazıcı bağlantısı yok. Fiş bağlantı gelince basılacak.', 'Printer offline. The receipt will print when reconnected.') :
        result.status === 'DISPATCHED' && !result.printerName ? t('Yazıcıya gönderildi.', 'Sent to printer.') :
        result.status === 'DISPATCHED' && result.printerName ? t('Rapor {printer} yazıcısına gönderildi.', 'Report sent to {printer}.').replace('{printer}', () => result.printerName!) :
        t('X raporu yazdırma kuyruğunda.', 'X report queued.')}
    </Alert>}
    <Dialog open={open} fullWidth maxWidth="sm" onClose={close} aria-labelledby="x-print-title">
      <DialogTitle id="x-print-title">{t('Raporu yazdır', 'Print report')}</DialogTitle>
      <DialogContent dividers>
        <Stack spacing={1.5}>
          {error && <Alert severity="error">{error}</Alert>}
          {pending && !busy && <Alert severity="warning">{pending.message ??
            t('Baskı sonucu alınamadı. Aynı istekle yeniden deneyin.', 'Print result unknown. Retry the same request.')}</Alert>}
          {ticketState && <Typography fontWeight={700}>{ticketStateLabel(ticketState, t)}</Typography>}
          {retry && <Typography variant="body2" sx={{ overflowWrap: 'anywhere' }}>
            {[retry.scope === 'shift' ? t('Vardiyam', 'My shift') : t('Şube', 'Branch'),
              retry.from?.replace('T', ' '), retry.to?.replace('T', ' '), ...retry.categories].filter(Boolean).join(' · ')}
          </Typography>}
          {retry && (retry.memberId || retry.terminalId || retry.areaId || retry.printerId) && <Stack spacing={0.5} sx={{ overflowWrap: 'anywhere' }}>
            {retry.memberId && <Typography variant="body2">{t('Personel', 'Staff')} · <bdi>{nameOf(people, retry.memberId)}</bdi></Typography>}
            {retry.terminalId && <Typography variant="body2">{t('Terminal', 'Terminal')} · <bdi>{nameOf(terminals, retry.terminalId)}</bdi></Typography>}
            {retry.areaId && <Typography variant="body2">{t('Salon', 'Area')} · <bdi>{nameOf(areas, retry.areaId)}</bdi></Typography>}
            {retry.printerId && <Typography variant="body2">{t('Yazıcı', 'Printer')} · <bdi>{nameOf(printers, retry.printerId)}</bdi></Typography>}
          </Stack>}
          {!retry && printers.length === 1 && <Typography variant="body2">{t('Yazıcı', 'Printer')} · <bdi>{printers[0].name}</bdi></Typography>}
          {!retry && printers.length > 1 && <TextField select label={t('Yazıcı', 'Printer')} disabled={busy}
            value={printerId} onChange={e => setPrinterId(e.target.value)}>
            <MenuItem value="">{t('Varsayılan', 'Default')}</MenuItem>
            {printers.map(p => <MenuItem key={p.id} value={p.id}>{p.name}</MenuItem>)}
          </TextField>}
          {dirty && !retry && <Alert severity="info" role="status">{t('Fiş, ekrandaki son sonuca göre basılır.', 'The receipt uses the last displayed results.')}</Alert>}
          <Typography variant="body2">{t('Tutarlar yazdırma anında yeniden hesaplanır.', 'Amounts are recalculated at print time.')}</Typography>
          <Box component="fieldset" disabled={busy || !!retry} sx={{ border: 0, p: 0, m: 0, minWidth: 0 }}>
            <Stack>
              {choices.map(([key, name]) => (key !== 'COURIERS' || couriers || retry?.sections.includes(key)) &&
                <FormControlLabel key={key} label={name} control={<Checkbox checked={shownSections.includes(key)}
                  onChange={e => setSections(e.target.checked ? [...sections, key] : sections.filter(k => k !== key))}/>}/>)}
            </Stack>
            {includeProducts && <Stack spacing={1} sx={{ mt: 1 }}>
              <CategoryPicker data={products} selected={shown.categories} t={t}
                onChange={categories => change({ ...selection, categories })}/>
              {invalid && <Alert severity="warning">{t('En fazla 50 kategori seçin. Kategori adı en fazla 200 karakter olabilir.', 'Select up to 50 categories with names of up to 200 characters.')}</Alert>}
              <FormControlLabel label={t('Seçenekleri yazdır', 'Print options')} control={
                <Checkbox checked={shown.options} onChange={e => change({ ...selection, options: e.target.checked })}/>}/>
              {search.trim() && <Typography variant="body2">{t('Ürün araması fişi daraltmaz. Fiş için kategori seçin.', 'Search does not filter the receipt. Choose categories for printing.')}</Typography>}
            </Stack>}
          </Box>
          {['ru', 'pl', 'ro', 'sr'].includes(retry?.language ?? language) && (includeProducts || shownSections.includes('COURIERS')) &&
            <Typography variant="body2">{t('Fiş başlıkları İngilizce basılır.', 'Receipt headings print in English.')}</Typography>}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button disabled={busy} onClick={() => {
          if (retry) clearPrint(printKey, retry.clientRequestId);
          remember(undefined);
          close();
        }}>{t('Vazgeç', 'Cancel')}</Button>
        <Button variant="contained" disabled={busy || !shownSections.length || invalid} onClick={send}>
          {retry ? t('Yeniden dene', 'Retry') : t('Yazdır', 'Print')}
        </Button>
      </DialogActions>
    </Dialog>
  </Box>;
}
