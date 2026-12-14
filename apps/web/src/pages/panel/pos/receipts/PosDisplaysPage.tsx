import { Alert, Box, Button, TextField } from '@mui/material';
import { useState } from 'react';
import { ErrorAlert } from '../../../../components/common';
import { usePosMenu } from '../../../../lib/posPanel';
import { useSortable } from '../Sortable';
import { Check, Count, KitchenPanel, Pick, Row, Section, date, names, useRead, useSave, type BranchProps } from '../KitchenPanel';

interface Terminal { terminalId: string; name: string; branchId: string; sourceTerminalId: string | null; lastSeenAt: string | null }
interface Slide { id: string; kind: string; branchId: string; title: string; durationSec: number; startsAt: string; endsAt: string; archived: boolean; expired: boolean; product?: { name: string } }
export function PosDisplaysPage() {
  return <KitchenPanel title="Müşteri ekranı ve slaytlar">{p => <Displays {...p} />}</KitchenPanel>;
}
function Displays({ branchId, businessId }: BranchProps) {
  const [archive, setArchive] = useState(false);
  const q = useRead<{ displays: Terminal[]; sources: Terminal[] }>('customer-displays?businessId=' + businessId);
  const slides = useRead<{ slides: Slide[] }>('slides?businessId=' + businessId + '&archived=' + archive);
  const menu = usePosMenu(businessId);
  const save = useSave();
  const [title, name] = useState('');
  const [menuItemId, pick] = useState('');
  const [durationSec, duration] = useState(5);
  const [from, start] = useState('');
  const [to, end] = useState('');
  const [file, upload] = useState<File>();
  const [local, scope] = useState(true);
  const order = useSortable({ items: slides.data?.slides ?? [], getId: s => s.id, getLabel: s => s.title || s.product?.name || 'Slayt', onReorder: ids => save.run(a => a.put('/pos/slides/order', { businessId, ids })) });
  const displays = q.data?.displays.filter(t => t.branchId === branchId);
  return <>
    <ErrorAlert error={q.error || slides.error || menu.error} />{save.feedback}
    <Section title="Satış terminaline bağla">
      {!displays?.length && <Alert severity="info">Terminaller sayfasında müşteri ekranı rolü verin. Eşleme kodunu arka ekranda girin ve burada kaynak kasayı seçin.</Alert>}
      {displays?.map(d => <Row key={d.terminalId}><strong>{d.name}</strong>
        <Pick label="Kaynak kasa" empty="Bağlı değil" value={d.sourceTerminalId} options={Object.fromEntries(q.data!.sources.filter(t => t.branchId === branchId).map(t => [t.terminalId, t.name]))}
          onChange={v => void save.run(a => a.put('/pos/customer-displays', { terminalId: d.terminalId, sourceTerminalId: v || null }))} />
        Son bağlantı {date(d.lastSeenAt)}
      </Row>)}
    </Section>
    <Button href="/panel/satis-ekrani/paket/menu#kiosk">Kiosk slaytlarını yönet</Button>
    <Section title="Yeni slayt">
      <Row>
        <TextField label="Başlık" size="small" value={title} onChange={e => name(e.target.value)} />
        <Count label="Süre (sn)" value={durationSec} onChange={duration} />
        <Check label="Yalnız bu şube" value={local} onChange={scope} />
      </Row>
      <Row>
        <TextField type="datetime-local" size="small" slotProps={{ inputLabel: { shrink: true } }} label="Başlangıç" value={from} onChange={e => start(e.target.value)} />
        <TextField type="datetime-local" size="small" slotProps={{ inputLabel: { shrink: true } }} label="Bitiş" value={to} onChange={e => end(e.target.value)} />
      </Row>
      <Row>
        <Pick label="Ürün kartı" value={menuItemId} empty="Dosya yükle" options={names(menu.data?.items)} onChange={pick} />
        {!menuItemId && <label>Görsel (2 MB) veya video (25 MB) <input type="file" accept="image/*,video/mp4,video/webm" onChange={e => upload(e.target.files?.[0])} /></label>}
        {!menuItemId && !file && <Alert severity="info">Slayt için dosya veya ürün kartı seçin.</Alert>}
        <Button variant="contained" disabled={save.busy || (!menuItemId && !file)} onClick={() => save.run(async a => {
          const fields = { businessId, title, ...(local ? { branchId } : {}), ...(from ? { startsAt: new Date(from).toISOString() } : {}), ...(to ? { endsAt: new Date(to).toISOString() } : {}) };
          if (menuItemId) await a.post('/pos/slides', { ...fields, durationSec, menuItemId });
          else if (file) {
            const form = new FormData(); form.append('file', file);
            await a.upload('/pos/slides/upload?' + new URLSearchParams({ ...fields, durationSec: String(durationSec) }), form);
          }
        })}>Slayt ekle</Button>
      </Row>
    </Section>
    <Section title="İşletme slaytları">
      <Check label="Arşivi göster" value={archive} onChange={setArchive} />
      {order.live}
      {!order.ordered.length && 'Henüz slayt yok.'}
      {order.ordered.map(s => <Box key={s.id} {...order.rowProps(s)}><Row>
        {order.handle(s)}{s.title || s.product?.name || s.kind} · {s.durationSec} sn · {s.branchId === branchId ? 'Bu şube' : s.branchId ? 'Diğer şube' : 'Tüm şubeler'}
        {s.expired ? 'Süresi doldu' : date(s.startsAt) + ' / ' + date(s.endsAt)}
        <Button onClick={() => save.run(a => a.patch('/pos/slides/' + s.id, { archived: !s.archived }))}>{s.archived ? 'Geri al' : 'Arşivle'}</Button>
        <Button color="error" onClick={() => { if (window.confirm('Slayt silinsin mi?')) void save.run(a => a.delete('/pos/slides/' + s.id)); }}>Sil</Button>
      </Row></Box>)}
    </Section>
  </>;
}
