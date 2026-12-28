import { barcodeIndex, labelDefaults, matchBarcodes } from '../catalogBarcodes';
import { Alert, Button, TextField, Typography } from '@mui/material';
import { useMemo, useState } from 'react';
import { ErrorAlert } from '../../../../components/common';
import { usePosMenu } from '../../../../lib/posPanel';
import { Check, Count, KitchenPanel, Pick, Row, Section, names, useRead, useSave, type BranchProps, type Printer } from '../KitchenPanel';
import { t } from '../../../../i18n';

export function PosLabelsPage() {
  return <KitchenPanel title={t('Barkod etiketleri')}>{p => <Labels key={p.branchId} {...p} />}</KitchenPanel>;
}
function Labels({ branchId, businessId }: BranchProps) {
  const menu = usePosMenu(businessId);
  const printers = useRead<Printer[]>('printers?branchId=' + branchId);
  const changed = useRead<{ items: { menuItemId: string }[]; size: string }>('labels/changed?branchId=' + branchId);
  const [size, width] = useState('');
  const [printerId, pick] = useState('');
  const [counts, set] = useState<Record<string, number>>({});
  const [input, setInput] = useState('');
  const [paste, showPaste] = useState(false);
  const index = useMemo<ReturnType<typeof barcodeIndex>>(() => menu.data ? barcodeIndex(menu.data) : new Map(), [menu.data]);
  const matches = useMemo(() => matchBarcodes(index, input), [index, input]);
  const copies = Object.values(matches.counts);
  const overItemLimit = copies.some(n => n > 100);
  const overListLimit = copies.length > 500 || copies.reduce((n, v) => n + v, 0) > 1000;
  const defaults = menu.data ? labelDefaults(menu.data) : [];
  const [search, filter] = useState('');
  const [result, report] = useState('');
  const [fields, edit] = useState<Record<string, boolean>>({ name: true, price: true, unitPrice: true, barcode: true });
  const items = Object.entries(counts).filter(([, n]) => n > 0).map(([menuItemId, copies]) => ({ menuItemId, copies }));
  const totalCopies = items.reduce((n, i) => n + i.copies, 0);
  const tooMany = items.length > 500 || totalCopies > 1000;
  const query = search.trim().toLocaleLowerCase('tr');
  const results = menu.data?.items.filter(i => !i.archived && [i.name, i.barcode, ...(i.barcodes ?? [])]
    .some(v => v?.toLocaleLowerCase('tr').includes(query)));

  function addToSelection() {
    const next = { ...counts };
    const issues = new Set<string>();
    let added = 0;
    let distinct = items.length;
    // Sınıra ulaşıldığında yapıştırma sırasını koru.
    for (const code of input.split(/[\s,;|]+/).filter(Boolean)) {
      const owners = index.get(code) ?? [];
      if (owners.length > 1) { issues.add(code + t(' (çakışıyor)')); continue; }
      const id = owners[0]?.item?.id;
      if (!id) { issues.add(code + t(' (bulunamadı)')); continue; }
      if (next[id] >= 100 || totalCopies + added >= 1000 || (!next[id] && distinct >= 500)) {
        issues.add(code + t(' (sınır aşıldı)'));
        continue;
      }
      if (!next[id]) distinct++;
      next[id] = (next[id] ?? 0) + 1;
      added++;
    }
    set(next);
    report([t('{n} etiket eklendi.', { n: added }), ...issues].join(' · '));
    setInput('');
    filter('');
  }
  const save = useSave();
  const body = { items, branchId, size: size || changed.data?.size, fields };
  return <Section title={t('Barkod ve fiyat etiketleri')} tour="g-urun-etiket-bolum">
    <ErrorAlert error={menu.error || changed.error || printers.error} />{save.feedback}
    <Row>
      <Pick label={t('Ölçü|boyut')} options={{ A4: 'A4 · 3 × 8', '60x40': '60 × 40 mm' }} value={body.size ?? 'A4'} onChange={width} />
      {Object.entries({ name: t('Ad'), price: t('KDV dahil fiyat'), unitPrice: t('Birim fiyat'), barcode: t('Barkod') }).map(([k, label]) => <Check key={k} label={label} value={fields[k]} onChange={v => edit({ ...fields, [k]: v })} />)}
      <Button data-tour="g-urun-etiket-pdf" disabled={tooMany || !items.length || save.busy} onClick={() => save.run(async a => {
        const { blob, filename } = await a.download('/pos/labels/pdf', 'etiketler.pdf', { postBody: body });
        const link = document.createElement('a');
        link.href = URL.createObjectURL(blob); link.download = filename; link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 5000);
      }, t('PDF hazır.'))}>{t('PDF indir')}</Button>
    </Row>
    <Row>
      <Pick label={t('Etiket yazıcısı')} options={names(printers.data?.filter(p => p.deviceType === 'LABEL'))} value={printerId} onChange={pick} />
      <Button disabled={tooMany || !items.length || !printerId || save.busy} onClick={() => save.run(a => a.post('/pos/labels/print', { branchId, items, printerId, clientRequestId: crypto.randomUUID() }), t('Etiketler kuyruğa alındı.'))}>{t('Etkin şablonla yazdır')}</Button>
    </Row>
    <Row><TextField size="small" label={t('Ürün ara')} value={search} onChange={e => filter(e.target.value)} />
      <Button data-tour="g-urun-etiket-degisen" onClick={() => { set(Object.fromEntries((changed.data?.items ?? []).map(i => [i.menuItemId, 1]))); filter(''); }}>{t('Fiyatı değişenleri seç (')}{changed.data?.items.length ?? 0})</Button>
      <Button onClick={() => showPaste(!paste)} aria-expanded={paste}>{t('Barkod listesi yapıştır')}</Button>
      <Button disabled={!defaults.length} onClick={() => { set(Object.fromEntries(defaults.map(i => [i.id, 1]))); filter(''); }}>{t('Etiket tercihi açık olanlar (')}{defaults.length})</Button>
      <Button onClick={() => set({})}>{t('Seçimi temizle (')}{items.length})</Button>
    </Row>
    {paste && <>
      <TextField label={t('Barkodlar')} multiline minRows={3} fullWidth value={input} onChange={e => { setInput(e.target.value); report(''); }}
        helperText={t('Satır, boşluk, virgül, noktalı virgül veya | ile ayırın. Tekrarlar adede eklenir. Etikette ürünün ana barkodu kullanılır.')} />
      <Row>
        <Typography role="status">{t('{barkod} barkod · {n} ürün', { barkod: matches.total, n: copies.length })}</Typography>
        <Button variant="contained" disabled={!copies.length || overItemLimit || overListLimit}
          onClick={() => { set(matches.counts); filter(''); }}>{items.length ? t('Seçimi değiştir') : t('Eşleştir')}</Button>
        <Button disabled={!copies.length || tooMany} onClick={addToSelection}>{t('Seçime ekle')}</Button>
      </Row>
      {overItemLimit && <Alert severity="error">{t('Ürün başına en fazla 100 etiket seçin.')}</Alert>}
      {overListLimit && <Alert severity="warning">{t('Listede en fazla 500 ürün ve 1000 etiket olabilir.')}</Alert>}
      {!!matches.missing.length && <Alert severity="warning">{t('Ürün bulunamadı · {liste}', { liste: matches.missing.join(', ') })}</Alert>}
      {!!matches.ambiguous.length && <Alert severity="warning">{t('Çakıştığı için seçilmedi · {liste}', { liste: matches.ambiguous.join(', ') })}</Alert>}
      {result && <Alert severity="info">{result}</Alert>}
    </>}
    <strong>{items.length ? t('{n} ürün · {etiket} etiket', { n: items.length, etiket: totalCopies }) : t('Henüz ürün seçilmedi.')}</strong>
    {tooMany && <Alert severity="warning">{t('Bir seferde en fazla 500 ürün ve 1000 etiket seçin.')}</Alert>}
    {results?.length === 0 && <Alert severity="info">{t('Ürün bulunamadı.')}</Alert>}
    {results?.map(i => <Row key={i.id}>
      <Check label={i.name} value={!!counts[i.id]} onChange={on => set({ ...counts, [i.id]: on ? 1 : 0 })} />{i.barcode}
      {!!counts[i.id] && <Count label={t('Adet')} max={100} value={counts[i.id]} onChange={n => set({ ...counts, [i.id]: n })} />}
    </Row>)}
  </Section>;
}
