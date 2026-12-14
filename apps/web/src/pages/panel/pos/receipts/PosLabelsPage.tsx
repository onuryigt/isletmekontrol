import { Button, TextField } from '@mui/material';
import { useState } from 'react';
import { ErrorAlert } from '../../../../components/common';
import { usePosMenu } from '../../../../lib/posPanel';
import { Check, Count, KitchenPanel, Pick, Row, Section, names, useRead, useSave, type BranchProps, type Printer } from '../KitchenPanel';

export function PosLabelsPage() {
  return <KitchenPanel title="Ürün etiketleri">{p => <Labels {...p} />}</KitchenPanel>;
}
function Labels({ branchId, businessId }: BranchProps) {
  const menu = usePosMenu(businessId);
  const printers = useRead<Printer[]>('printers?branchId=' + branchId);
  const changed = useRead<{ items: { menuItemId: string }[]; size: string }>('labels/changed?branchId=' + branchId);
  const [size, width] = useState('');
  const [printerId, pick] = useState('');
  const [counts, set] = useState<Record<string, number>>({});
  const [search, filter] = useState('');
  const [fields, edit] = useState<Record<string, boolean>>({ name: true, price: true, unitPrice: true, barcode: true });
  const items = Object.entries(counts).filter(([, n]) => n > 0).map(([menuItemId, copies]) => ({ menuItemId, copies }));
  const save = useSave();
  const body = { items, branchId, size: size || changed.data?.size, fields };
  return <Section title="Barkod ve fiyat etiketleri">
    <ErrorAlert error={menu.error || changed.error || printers.error} />{save.feedback}
    <Row>
      <Pick label="Ölçü" options={{ A4: 'A4 · 3 × 8', '60x40': '60 × 40 mm' }} value={body.size ?? 'A4'} onChange={width} />
      {Object.entries({ name: 'Ad', price: 'KDV dahil fiyat', unitPrice: 'Birim fiyat', barcode: 'Barkod' }).map(([k, label]) => <Check key={k} label={label} value={fields[k]} onChange={v => edit({ ...fields, [k]: v })} />)}
      <Button disabled={!items.length || save.busy} onClick={() => save.run(async a => {
        const { blob, filename } = await a.download('/pos/labels/pdf', 'etiketler.pdf', { postBody: body });
        const link = document.createElement('a');
        link.href = URL.createObjectURL(blob); link.download = filename; link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 5000);
      }, 'PDF hazır.')}>PDF indir</Button>
    </Row>
    <Row>
      <Pick label="Etiket yazıcısı" options={names(printers.data?.filter(p => p.deviceType === 'LABEL'))} value={printerId} onChange={pick} />
      <Button disabled={!items.length || !printerId || save.busy} onClick={() => save.run(a => a.post('/pos/labels/print', { branchId, items, printerId, clientRequestId: crypto.randomUUID() }), 'Etiketler kuyruğa alındı.')}>Etkin şablonla yazdır</Button>
    </Row>
    <Row><TextField size="small" label="Ürün ara" value={search} onChange={e => filter(e.target.value)} />
      <Button onClick={() => { set(Object.fromEntries((changed.data?.items ?? []).map(i => [i.menuItemId, 1]))); filter(''); }}>Fiyatı değişenleri seç ({changed.data?.items.length ?? 0})</Button>
      <Button onClick={() => set({})}>Seçimi temizle ({items.length})</Button>
    </Row>
    {menu.data?.items.filter(i => !i.archived && i.name.toLocaleLowerCase('tr').includes(search.toLocaleLowerCase('tr'))).map(i => <Row key={i.id}>
      <Check label={i.name} value={!!counts[i.id]} onChange={on => set({ ...counts, [i.id]: on ? 1 : 0 })} />{i.barcode}
      {!!counts[i.id] && <Count label="Adet" max={100} value={counts[i.id]} onChange={n => set({ ...counts, [i.id]: n })} />}
    </Row>)}
  </Section>;
}
