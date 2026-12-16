import { Button, Box } from '@mui/material';
import { useState } from 'react';
import { ErrorAlert } from '../../../../components/common';
import { KitchenPanel, Pick, Row, Section, date, names, useRead, useSave, type BranchProps, type Printer } from '../KitchenPanel';

const statuses: Record<string, string> = { PENDING: 'Bekliyor', DISPATCHED: 'Gönderildi', PRINTED: 'Basıldı', FAILED: 'Hata', CANCELLED: 'İptal' };
const filters = { ...statuses, DELIVERY_UNKNOWN: 'Teslim belirsiz' };
interface Job { copies: number; reprint?: boolean; id: string; kind: string; status: string; printerId: string; printerName: string; attempts: number; maxAttempts: number; errorCode: string; error: string; nextAttemptAt: string; createdAt: string; originalPrinterName: string }
export function PosPrintQueuePage() {
  return <KitchenPanel title="Yazdırma kuyruğu">{p => <Queue {...p} />}</KitchenPanel>;
}
function Queue({ branchId }: BranchProps) {
  const [status, filter] = useState('');
  const [printerId, pick] = useState('');
  const [id, select] = useState('');
  const [target, move] = useState('');
  const save = useSave();
  const printers = useRead<Printer[]>('printers?branchId=' + branchId);
  const options = names(printers.data?.filter(p => p.kind === 'PRINTER'));
  const params = new URLSearchParams({ branchId });
  if (status === 'DELIVERY_UNKNOWN') {
    params.set('status', 'FAILED');
    params.set('errorCode', status);
  } else if (status) params.set('status', status);
  if (printerId) params.set('printerId', printerId);
  const q = useRead<{ items: Job[] }>('print-jobs?' + params, 4000);
  const detail = useRead<{ content: string; history?: { status: string; at: string; code?: string; note?: string; attempt: number }[] }>(id ? 'print-jobs/' + id : '', 4000);
  return <Section title="Son işler">
    <Row><Pick label="Durum" value={status} empty="Tümü" onChange={filter} options={filters} />
      <Pick label="Yazıcı" value={printerId} empty="Tümü" onChange={pick} options={options} /></Row>
    <ErrorAlert error={q.error || detail.error || printers.error} />{save.feedback}
    {!q.data?.items.length && 'Bu seçimde iş yok.'}
    {q.data?.items.map(j => <Box key={j.id} sx={{ pt: 1, borderTop: 1, borderColor: 'divider' }}>
      <Row><strong>{j.status === 'FAILED' && j.errorCode === 'DELIVERY_UNKNOWN' ? 'Teslim belirsiz' : j.status === 'PRINTED' && j.reprint ? 'Yeniden basıldı' : statuses[j.status]}</strong> {j.copies} kopya · {date(j.createdAt)} · {j.kind} · {j.printerName} · Deneme {j.attempts}/{j.maxAttempts}
        {j.originalPrinterName && 'İlk yazıcı ' + j.originalPrinterName}
        {j.errorCode} {j.error} {j.nextAttemptAt && 'Sonraki deneme ' + date(j.nextAttemptAt)}
        <Button onClick={() => { select(j.id === id ? '' : j.id); move(''); }}>Fişi göster</Button>
      </Row>
      {id === j.id && <>
        <Box component="pre" sx={{ overflow: 'auto' }}>{detail.data?.content}</Box>
        {!!detail.data?.history?.length && <details>
          <summary>Deneme geçmişi</summary>
          {detail.data.history.map((h, i) => <div key={i}>{date(h.at)} · {h.attempt}. deneme · {statuses[h.status] ?? h.status} {h.code} {h.note}</div>)}
        </details>}
        {!['PRINTED', 'CANCELLED'].includes(j.status) && <Row>
          {j.errorCode === 'DELIVERY_UNKNOWN' ? <strong role="alert">Otomatik tekrar durdu. Yazıcıyı ve köprü kuyruğunu kontrol edin.</strong> : j.status !== 'DISPATCHED' && <>
          {j.status === 'FAILED' && <Button disabled={save.busy} onClick={() => save.run(a => a.post('/pos/print-jobs/' + id + '/retry'), 'İş yeniden kuyruğa alındı.')}>Yeniden dene</Button>}
          <Pick label="Başka yazıcı" value={target} onChange={move} options={options} />
          <Button disabled={!target || target === j.printerId || save.busy} onClick={() => save.run(a => a.post('/pos/print-jobs/' + id + '/reroute', { printerId: target }))}>Aktar</Button></>}
          <Button color="error" onClick={() => { if (window.confirm('Bu iş iptal edilsin mi?')) void save.run(a => a.post('/pos/print-jobs/' + id + '/cancel')); }}>İptal et</Button>
        </Row>}
      </>}
    </Box>)}
  </Section>;
}
