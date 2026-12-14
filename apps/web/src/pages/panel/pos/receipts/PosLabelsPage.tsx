import { Alert, Button, TextField } from '@mui/material';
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
  const [pasted, paste] = useState('');
  const [result, report] = useState('');
  const codes = pasted.trim().split(/[\s,;|]+/).filter(Boolean);
  const products = menu.data?.items.filter(i => !i.archived) ?? [];
  const matches = products.filter(i => [i.name, i.barcode, ...(i.barcodes ?? [])].some(v => v?.toLocaleLowerCase('tr').includes(search.trim().toLocaleLowerCase('tr'))));
  function match() {
    const byCode = new Map<string, Set<string>>();
    for (const item of products) for (const code of [item.barcode, ...(item.barcodes ?? [])]) {
      if (!code) continue;
      const ids = byCode.get(code) ?? new Set<string>();
      ids.add(item.id);
      byCode.set(code, ids);
    }
    const next = { ...counts };
    const issues = new Set<string>();
    let added = 0;
    let distinct = Object.values(counts).filter(n => n > 0).length;
    let total = Object.values(counts).reduce((n, v) => n + v, 0);
    for (const code of codes) {
      const ids = byCode.get(code);
      if (!ids || ids.size !== 1) { issues.add(code + (ids ? ' (çakışıyor)' : ' (bulunamadı)')); continue; }
      const [id] = ids;
      if (next[id] >= 100 || total >= 1000 || (!next[id] && distinct >= 500)) { issues.add(code + ' (sınır aşıldı)'); continue; }
      if (!next[id]) distinct++;
      next[id] = (next[id] ?? 0) + 1;
      added++; total++;
    }
    set(next);
    report([added + ' etiket eklendi.', ...issues].join(' · '));
    paste('');
  }
  const [fields, edit] = useState<Record<string, boolean>>({ name: true, price: true, unitPrice: true, barcode: true });
  const items = Object.entries(counts).filter(([, n]) => n > 0).map(([menuItemId, copies]) => ({ menuItemId, copies }));
  const totalCopies = items.reduce((n, i) => n + i.copies, 0);
  const tooMany = items.length > 500 || totalCopies > 1000;
  const save = useSave();
  const body = { items, branchId, size: size || changed.data?.size, fields };
  return <Section title="Barkod ve fiyat etiketleri">
    <ErrorAlert error={menu.error || changed.error || printers.error} />{save.feedback}
    <Row>
      <Pick label="Ölçü" options={{ A4: 'A4 · 3 × 8', '60x40': '60 × 40 mm' }} value={body.size ?? 'A4'} onChange={width} />
      {Object.entries({ name: 'Ad', price: 'KDV dahil fiyat', unitPrice: 'Birim fiyat', barcode: 'Barkod' }).map(([k, label]) => <Check key={k} label={label} value={fields[k]} onChange={v => edit({ ...fields, [k]: v })} />)}
      <Button disabled={tooMany || !items.length || save.busy} onClick={() => save.run(async a => {
        const { blob, filename } = await a.download('/pos/labels/pdf', 'etiketler.pdf', { postBody: body });
        const link = document.createElement('a');
        link.href = URL.createObjectURL(blob); link.download = filename; link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 5000);
      }, 'PDF hazır.')}>PDF indir</Button>
    </Row>
    <Row>
      <Pick label="Etiket yazıcısı" options={names(printers.data?.filter(p => p.deviceType === 'LABEL'))} value={printerId} onChange={pick} />
      <Button disabled={tooMany || !items.length || !printerId || save.busy} onClick={() => save.run(a => a.post('/pos/labels/print', { branchId, items, printerId, clientRequestId: crypto.randomUUID() }), 'Etiketler kuyruğa alındı.')}>Etkin şablonla yazdır</Button>
    </Row>
    <TextField label="Barkod listesi yapıştır" multiline minRows={2} value={pasted} onChange={e => { paste(e.target.value); report(''); }}
      helperText="Satır, boşluk, virgül, noktalı virgül veya | ile ayırın. Tekrarlar adede eklenir." />
    <Row><Button disabled={!codes.length || !menu.data} onClick={match}>Eşleştir</Button>
      <span>{codes.length} barkod algılandı</span>
      <strong>{items.length ? items.length + ' ürün · ' + totalCopies + ' etiket' : 'Henüz ürün seçilmedi.'}</strong>
    </Row>
    {tooMany && <Alert severity="warning">Bir seferde en fazla 500 ürün ve 1000 etiket seçin.</Alert>}
    {result && <Alert severity="info">{result}</Alert>}
    <Row><TextField size="small" label="Ürün ara" value={search} onChange={e => filter(e.target.value)} />
      <Button onClick={() => { set(Object.fromEntries((changed.data?.items ?? []).map(i => [i.menuItemId, 1]))); filter(''); }}>Fiyatı değişenleri seç ({changed.data?.items.length ?? 0})</Button>
      <Button onClick={() => set({})}>Seçimi temizle ({items.length})</Button>
    </Row>
    {menu.data && !matches.length && <Alert severity="info">Ürün bulunamadı.</Alert>}
    {matches.map(i => <Row key={i.id}>
      <Check label={i.name} value={!!counts[i.id]} onChange={on => set({ ...counts, [i.id]: on ? 1 : 0 })} />{i.barcode}
      {!!counts[i.id] && <Count label="Adet" max={100} value={counts[i.id]} onChange={n => set({ ...counts, [i.id]: n })} />}
    </Row>)}
  </Section>;
}
