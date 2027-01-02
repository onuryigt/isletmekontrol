import { Alert, Button, Box, Checkbox, Dialog, DialogContent, DialogTitle, FormControlLabel, Stack, Typography } from '@mui/material';
import { useEffect, useRef, useState } from 'react';
import { ErrorAlert } from '../../../../components/common';
import { KitchenPanel, Pick, Row, Section, date, names, useRead, useSave, type BranchProps, type Printer } from '../KitchenPanel';
import { t, tx } from '../../../../i18n';
import { translatedOptions } from '../richText';

const statuses: Record<string, string> = { PENDING: tx('Bekliyor'), DISPATCHED: tx('Baskı onayı bekleniyor'), PRINTED: tx('Basıldı'), FAILED: tx('Hata'), CANCELLED: tx('İptal|durum') };
const filters = { ...statuses, DELIVERY_UNKNOWN: tx('Teslim belirsiz') };
const actions = { retry: tx('Yeniden dene'), reroute: tx('Aktar'), cancel: tx('İptal et') };
const success = { retry: tx('İş yeniden kuyruğa alındı. Baskı onayını bekleyin.'), reroute: tx('İş aktarıldı. Baskı onayını bekleyin.'), cancel: tx('Kuyruk işi iptal edildi.') };

interface Job {
  revision: string;
  copies: number; reprint?: boolean; id: string; kind: string; status: string; printerId: string;
  printerName: string; attempts: number; maxAttempts: number; errorCode: string | null;
  error: string | null; nextAttemptAt: string | null; createdAt: string; originalPrinterName: string | null;
}
interface Detail extends Job {
  content: string;
  history?: { status: string; at: string; code?: string; note?: string; attempt: number }[];
}
type Action = keyof typeof actions;

function sameAttempt(a: Job, b?: Job) {
  return !!b && !!a.revision?.trim() && a.id === b.id && a.revision === b.revision && a.attempts === b.attempts && a.status === b.status &&
    a.errorCode === b.errorCode && a.nextAttemptAt === b.nextAttemptAt && a.printerId === b.printerId;
}

export function PosPrintQueuePage() {
  return <KitchenPanel title={t('Yazdırma kuyruğu')}>{p => <Queue {...p} />}</KitchenPanel>;
}

function Queue({ branchId }: BranchProps) {
  const [status, filter] = useState('');
  const [printerId, pick] = useState('');
  const [id, select] = useState('');
  const [target, move] = useState('');
  const [review, setReview] = useState<{ action: Action; job: Job; destination: string } | null>(null);
  const [verified, setVerified] = useState(false);
  const [warning, setWarning] = useState('');
  const lock = useRef(false);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const save = useSave();
  const printers = useRead<Printer[]>('printers?branchId=' + branchId);
  const options = names(printers.data?.filter(p => p.kind === 'PRINTER' && !p.archivedAt));
  const params = new URLSearchParams({ branchId });
  if (status === 'DELIVERY_UNKNOWN') {
    params.set('status', 'FAILED');
    params.set('errorCode', status);
  } else if (status) params.set('status', status);
  if (printerId) params.set('printerId', printerId);
  const q = useRead<{ items: Job[] }>('print-jobs?' + params, 4000);
  const detail = useRead<Detail>(id ? 'print-jobs/' + id : '', 4000);
  const current = q.data?.items.find(j => j.id === id);
  const ready = !!current && !q.error && !detail.error && !q.isPaused && !detail.isPaused && sameAttempt(current, detail.data);
  const valid = ready && review && sameAttempt(review.job, current) &&
    (review.action !== 'reroute' || (!!options[review.destination] && !printers.isPaused && !printers.error));

  function openJob(next: string) {
    select(next);
    move('');
  }

  function ask(job: Job, action: Action) {
    if (!ready || save.busy || lock.current) return;
    setVerified(false);
    setReview({ job, action, destination: target });
  }

  async function submit() {
    if (!review || !valid || !verified || save.busy || lock.current) return;
    lock.current = true;
    const { job, action, destination } = review;
    setWarning('');
    setReview(null);
    const path = '/pos/print-jobs/' + job.id;
    let sent = false;
    try {
      const result = await save.run(async api => {
        // The bridge can acknowledge a job between two polling cycles.
        const latest = await api.get<Job>(path);
        if (!mounted.current || !sameAttempt(job, latest)) throw new Error(t('Baskı durumu değişti.'));
        sent = true;
        if (action === 'reroute') await api.post(path + '/reroute', { printerId: destination, expectedRevision: job.revision });
        else await api.post(path + '/' + action, { expectedRevision: job.revision });
        return 'accepted';
      }, t(success[action]));
      if (!mounted.current) return;
      if (result !== 'accepted') {
        setWarning(sent
          ? t('İşlem sonucu doğrulanamadı. Tekrar göndermeden önce yazıcı çıktısını, köprü kuyruğunu ve deneme geçmişini kontrol edin.')
          : t('Güncel deneme doğrulanamadı. Komut gönderilmedi. Fişi yeniden açıp son durumu kontrol edin.'));
        void q.refetch();
      }
      openJob('');
    } finally {
      lock.current = false;
    }
  }

  return <Section title={t('Son işler')} tour="g-yazdirma-kuyrugu-isler">
    <Row><Pick label={t('Durum')} value={status} empty={t('Tümü')} onChange={v => { filter(v); openJob(''); }} options={translatedOptions(filters, t)} />
      <Pick label={t('Yazıcı')} value={printerId} empty={t('Tümü')} onChange={v => { pick(v); openJob(''); }} options={options} /></Row>
    <ErrorAlert error={q.error || detail.error || printers.error} />{save.feedback}
    {warning && <Alert severity="warning" onClose={() => setWarning('')}>{warning}</Alert>}
    {q.isPaused || detail.isPaused ? <Alert severity="warning">{t('Bağlantı bekleniyor. Baskı durumunu kasadan kontrol edin.')}</Alert>
      : q.isPending ? <Typography role="status">{t('Kuyruk okunuyor…')}</Typography>
      : !q.error && !q.data?.items.length && t('Bu seçimde iş yok.')}
    {q.data?.items.map(j => {
      const unknown = j.status === 'FAILED' && j.errorCode === 'DELIVERY_UNKNOWN';
      const automatic = j.status === 'FAILED' && !!j.nextAttemptAt;
      const active = j.status === 'FAILED' || j.status === 'PENDING' || j.status === 'DISPATCHED';
      return <Box key={j.id} sx={{ pt: 1, borderTop: 1, borderColor: 'divider', '& button': { minHeight: 44 } }}>
        <Row><strong>{unknown ? t('Teslim belirsiz') : automatic ? t('Otomatik tekrar bekleniyor') : j.status === 'PRINTED' && j.reprint ? t('Yeniden basıldı') : statuses[j.status] ? t(statuses[j.status]) : j.status}</strong>
          {t('{n} kopya', { n: j.copies })} · {date(j.createdAt)} · {j.kind === 'KITCHEN' ? t('Mutfak fişi') : j.kind} · {j.printerName} · {t('Deneme {deneme}/{sinir}', { deneme: j.attempts, sinir: j.maxAttempts })}
          {j.originalPrinterName && t('İlk yazıcı {yazici}', { yazici: j.originalPrinterName })}
          {j.errorCode !== 'DELIVERY_UNKNOWN' && (j.error || j.errorCode)} {j.nextAttemptAt && t('Sonraki deneme {tarih}', { tarih: date(j.nextAttemptAt) })}
          <Button aria-expanded={id === j.id} disabled={save.busy} onClick={() => openJob(j.id === id ? '' : j.id)}>{id === j.id ? t('Fişi gizle') : t('Fişi göster')}</Button>
        </Row>
        {unknown && <Alert severity="warning">
          {t('Otomatik tekrar durdu. Fiş basılmış olabilir. Yazıcı çıktısını ve köprü kuyruğunu kontrol edin.')}
          {j.kind === 'KITCHEN' && t(' Mutfağa siparişin ulaşıp ulaşmadığını sorun. Aynı siparişi tekrar göndermeyin.')}
        </Alert>}
        {id === j.id && <>
          <Box component="pre" sx={{ overflow: 'auto' }}>{detail.data?.content}</Box>
          {!!detail.data?.history?.length && <details>
            <summary>{t('Deneme geçmişi')}</summary>
            {detail.data.history.map((h, i) => <div key={i}>{date(h.at)} · {t('{n}. deneme', { n: h.attempt })} · {statuses[h.status] ? t(statuses[h.status]) : h.status} {h.code} {h.note}</div>)}
          </details>}
          {active && <Row>
            {!ready && <Typography role="status">{t('Liste ve fiş durumu doğrulanana kadar işlem yapılamaz.')}</Typography>}
            {!unknown && !automatic && j.status !== 'DISPATCHED' && <>
              {j.status === 'FAILED' && <Button disabled={!ready || save.busy} onClick={() => ask(j, 'retry')}>{t('Yeniden dene')}</Button>}
              <Pick label={t('Başka yazıcı')} value={target} onChange={move} options={options} empty={t('Seçin')} />
              <Button disabled={!ready || !options[target] || !!printers.error || printers.isPaused || target === j.printerId || save.busy} onClick={() => ask(j, 'reroute')}>{t('Aktar')}</Button>
            </>}
            <Button disabled={!ready || save.busy} color="error" onClick={() => ask(j, 'cancel')}>{t('İptal et')}</Button>
          </Row>}
        </>}
      </Box>;
    })}
    {review && <Dialog open fullWidth maxWidth="xs" onClose={save.busy ? undefined : () => setReview(null)} aria-labelledby="print-action-title">
      <DialogTitle id="print-action-title">{t(actions[review.action])} · {review.job.printerName}</DialogTitle>
      <DialogContent>
        <Stack spacing={1.5}>
          <Typography>{date(review.job.createdAt)} · {t('{n} kopya', { n: review.job.copies })}
            {review.action === 'reroute' && ' → ' + options[review.destination]}</Typography>
          {!valid ? <Alert severity="warning">{t('İş değişti veya durumu doğrulanamadı. Fişi yeniden kontrol edin.')}</Alert> : <>
            <Typography>{review.action === 'cancel'
              ? t('Yalnız kuyruktaki iş iptal edilir. Yazıcıya ulaşmış bir fiş yine de basılabilir. Sipariş iptal edilmez.')
              : t('Önce yazıcı sorununu giderin. Aynı fişi iki kez basmamak için çıktıyı ve köprü kuyruğunu kontrol edin.')}</Typography>
            <FormControlLabel control={<Checkbox checked={verified} onChange={e => setVerified(e.target.checked)} />}
              label={review.action === 'cancel' ? t('Baskı durumunu kontrol ettim.') : review.job.kind === 'KITCHEN'
                ? t('Mutfakla doğruladım. Fiş basılmadı ve köprüde beklemiyor.') : t('Fiş basılmadı ve köprüde beklemiyor.')} />
          </>}
          <Row>
            <Button sx={{ minHeight: 48 }} onClick={() => setReview(null)} disabled={save.busy}>{t('Vazgeç')}</Button>
            <Button sx={{ minHeight: 48 }} variant="contained" color={review.action === 'cancel' ? 'error' : 'primary'}
              disabled={!valid || !verified || save.busy} onClick={() => void submit()}>{review.action === 'cancel' ? t('İptali onayla') : review.action === 'retry' ? t('Yeniden kuyruğa al') : t('Aktarımı onayla')}</Button>
          </Row>
        </Stack>
      </DialogContent>
    </Dialog>}
  </Section>;
}
