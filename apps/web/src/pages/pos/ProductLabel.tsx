import { useLayoutEffect, useRef, useState } from 'react';
import { Alert, Box, Button, Typography } from '@mui/material';
import PrintOutlinedIcon from '@mui/icons-material/PrintOutlined';
import { ApiError } from '../../api/client';
import { newOpId, type PosApi } from './posApi';
import { RegisterTextField } from './RegisterTextField';
import { useLanguage } from './terminalLanguage';

type Job = { id: string; status: string; errorCode?: string; retrying?: boolean };
type Result = 'queued' | 'sent' | 'done' | 'failed' | 'cancelled' | 'unknown' | 'printer' | 'item' | 'retrying';

export function labelResult(jobs: Job[], copies: number): Result {
  // Sunucu her dokuz kopyada ayrı baskı işi açar. Kısmi sonuçla tüm grubu yeniden bastırma.
  if (!Array.isArray(jobs) || jobs.length !== Math.ceil(copies / 9) ||
      jobs.some(j => !j || typeof j.id !== 'string' || !j.id.trim() || j.errorCode === 'DELIVERY_UNKNOWN') ||
      new Set(jobs.map(j => j.id)).size !== jobs.length) return 'unknown';
  if (jobs.some(j => j.retrying)) return 'retrying';
  if (jobs.every(j => j.status === 'CANCELLED')) return 'cancelled';
  if (jobs.every(j => j.status === 'FAILED')) return 'failed';
  if (jobs.some(j => j.errorCode || !['PRINTED', 'PENDING', 'DISPATCHED'].includes(j.status))) return 'unknown';
  if (jobs.some(j => j.status === 'PENDING')) return 'queued';
  return jobs.some(j => j.status === 'DISPATCHED') ? 'sent' : 'done';
}

// Pencere kapanabilir, fakat aynı adisyonda ürün başına tek bekleyen baskı vardır.
type LabelJob = { copies: number; result: Promise<Result> };
export type LabelRequests = Map<string, LabelJob>;

export function ProductLabel({ api, menuItemId, onFatal, requests }: {
  requests?: LabelRequests;
  api: PosApi; menuItemId: string; onFatal(error: unknown): boolean;
}) {
  const { t: tr } = useLanguage();
  const [ready, setReady] = useState(false);
  const [count, setCount] = useState('1');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result>();
  const session = useRef<{ printing: boolean } | null>(null);

  function observe(scope: { printing: boolean }, job: LabelJob) {
    scope.printing = true;
    setBusy(true);
    setCount(String(job.copies));
    void job.result.then(value => {
      if (session.current !== scope) return;
      scope.printing = false;
      setResult(value);
      if (requests?.get(menuItemId) === job) requests.delete(menuItemId);
    });
  }

  useLayoutEffect(() => {
    setBusy(false); setReady(false); setResult(undefined); setCount('1');
    const scope = { printing: false };
    session.current = scope;
    const invalidate = () => { session.current = null; };
    const offline = () => {
      invalidate();
      if (scope.printing) setResult('unknown');
      else setReady(false);
    };
    window.addEventListener('offline', offline);
    const pending = requests?.get(menuItemId);
    if (pending) observe(scope, pending);
    else if (navigator.onLine && api.kitchenGet) {
      api.kitchenGet<{ labelPrinterId?: string }>('print/status').then(s => {
        if (session.current === scope) setReady(typeof s?.labelPrinterId === 'string' && !!s.labelPrinterId.trim());
      }).catch(() => { /* Eski sürümde etiket işlemi görünmez. */ });
    }
    return () => { invalidate(); window.removeEventListener('offline', offline); };
  }, [api, menuItemId, requests]);

  const valid = /^(?:[1-9]\d?|100)$/.test(count);
  function print() {
    const scope = session.current;
    if (!scope || scope.printing || !navigator.onLine || !valid) return;
    const copies = Number(count);
    const job = requests?.get(menuItemId) ?? { copies, result: send(scope, copies) };
    requests?.set(menuItemId, job);
    observe(scope, job);
  }

  async function send(scope: { printing: boolean }, copies: number): Promise<Result> {
    const body = { clientRequestId: newOpId(), menuItemId, copies };
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const response = await api.kitchenPost<{ jobs: Job[] }>('print/labels', body);
        return labelResult(response?.jobs, copies);
      } catch (error) {
        if (session.current !== scope || onFatal(error)) return 'unknown';
        const lost = error instanceof TypeError || error instanceof SyntaxError ||
          (error instanceof ApiError && (error.status === 0 || error.status === 408 || error.status >= 500));
        if (!attempt && lost && navigator.onLine) continue;
        if (!attempt && error instanceof ApiError && error.status === 400) {
          if (error.code === 'POS_LABEL_PRINTER_REQUIRED') return 'printer';
          if (error.code === 'POS_LABEL_ITEM') return 'item';
        }
        return 'unknown';
      }
    }
    return 'unknown';
  }

  if (result) {
    const messages = {
      queued: tr('İş kuyruğa alındı.', 'Job queued.'),
      sent: tr('Yazıcıya gönderildi.', 'Sent to printer.'),
      done: tr('Baskı tamamlandı.', 'Printing completed.'),
      unknown: tr('Teslim belirsiz. Çıktıyı kontrol edin.', 'Delivery uncertain. Check the printout.'),
      retrying: tr('Yeniden baskı otomatik denenecek. Tekrar göndermeyin.', 'Printing will retry automatically. Do not send again.'),
      cancelled: tr('Baskı iptal edildi.', 'Printing cancelled.'),
      failed: tr('Baskı başarısız. Yazıcıyı kontrol edin.', 'Printing failed. Check the printer.'),
      printer: tr('Yazıcılar sayfasından etiket yazıcısı seçin.', 'Select a label printer in Printers.'),
      item: tr('Ürün artık menüde yok.', 'Item no longer on menu.'),
    };
    return <Alert sx={{ mt: 2 }} severity={result === 'done' ? 'success' : ['queued', 'sent'].includes(result) ? 'info' : 'warning'}>{messages[result]}</Alert>;
  }
  if (!ready && !busy) return null;
  return <Box sx={{ mt: 2, borderTop: 1, borderColor: 'divider', pt: 1.5 }}>
    <Typography variant="body2" color="text.secondary">{tr('Etikette şubenin güncel ürün fiyatı kullanılır.', 'Labels use the current branch price.')}</Typography>
    <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1, mt: 1.5 }}>
      <RegisterTextField label={tr('Adet', 'Quantity') + ' (1–100)'} mode="numeric" disabled={busy}
        value={count} onValue={setCount} error={!valid} sx={{ width: 126 }} />
      <Button variant="outlined" startIcon={<PrintOutlinedIcon />} sx={{ flexGrow: 1, minHeight: 48 }}
        disabled={busy || !valid} aria-busy={busy} onClick={print}>{busy ? tr('Gönderiliyor', 'Sending') : tr('Etiket bas', 'Print labels')}</Button>
    </Box>
  </Box>;
}
