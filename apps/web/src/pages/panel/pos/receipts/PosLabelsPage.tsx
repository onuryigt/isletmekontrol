import { barcodeIndex, labelDefaults, matchBarcodes } from '../catalogBarcodes';
import { Alert, Button, TextField, Typography } from '@mui/material';
import { useMemo, useState } from 'react';
import { ErrorAlert } from '../../../../components/common';
import { usePosMenu } from '../../../../lib/posPanel';
import { Check, Count, KitchenPanel, Pick, Row, Section, names, useRead, useSave, type BranchProps, type Printer } from '../KitchenPanel';
import { t } from '../../../../i18n';

type LabelSettings = { values?: { labelSize?: string; labelOrientation?: string } & { [K in (typeof TEXT)[keyof typeof TEXT]]?: number }; labelTextLimits?: { min: number; max: number }; labelLimits?: { min: number; max: number; orientations: string[] } };
/** Etiketteki dört yazının boyutu (yüzde) ve son kullanılan değerin ayar adı. */
const TEXT = { name: 'labelNameSize', price: 'labelPriceSize', unitPrice: 'labelUnitPriceSize', barcode: 'labelBarcodeSize' } as const;
type TextKey = keyof typeof TEXT;
const READY = ['A4', '60x40'];

export function PosLabelsPage() {
  return <KitchenPanel title={t('Barkod etiketleri')}>{p => <Labels key={p.branchId} {...p} />}</KitchenPanel>;
}
function Labels({ branchId, businessId }: BranchProps) {
  const menu = usePosMenu(businessId);
  const printers = useRead<Printer[]>('printers?branchId=' + branchId);
  const changed = useRead<{ items: { menuItemId: string }[]; size: string }>('labels/changed?branchId=' + branchId);
  // Serbest ölçü ve yön: sunucu sınırlarını verirse (docs/sozlesme/fis-secenekleri-ve-etiket-olcusu.md).
  const settings = useRead<LabelSettings>('print-settings?businessId=' + businessId);
  const limits = settings.data?.labelLimits;
  const [size, width] = useState('');
  const [mm, setMm] = useState<{ w: string; h: string } | null>(null);
  const [turn, setTurn] = useState('');
  const [text, resize] = useState<Partial<Record<TextKey, number>>>({});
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
  const last = changed.data?.size;
  const custom = !!limits && (size === 'CUSTOM' || (!size && !!last && !READY.includes(last)));
  const [lastW = '', lastH = ''] = last && !READY.includes(last) ? last.split('x') : [];
  const edges = mm ?? { w: lastW, h: lastH };
  const inLimits = (v: string) => /^\d{1,3}$/.test(v) && !!limits && +v >= limits.min && +v <= limits.max;
  const badSize = custom && !(inLimits(edges.w) && inLimits(edges.h));
  const chosen = custom ? `${+edges.w}x${+edges.h}` : size || last;
  const orientation = turn || (chosen === settings.data?.values?.labelSize ? settings.data?.values?.labelOrientation : undefined) || 'HORIZONTAL';
  const turnable = !!limits && !!chosen && chosen !== 'A4';
  const textLimits = settings.data?.labelTextLimits;
  const textOf = (k: TextKey) => text[k] ?? settings.data?.values?.[TEXT[k]] ?? 100;
  const steps = (now: number) => Object.fromEntries([...new Set([50, 75, 100, 125, 150, 200, now])].filter(n => n === now || (n >= textLimits!.min && n <= textLimits!.max)).sort((a, b) => a - b).map(n => ['s' + n, '%' + n]));
  const body = { items, branchId, size: chosen, ...(textLimits ? { textSize: { name: textOf('name'), price: textOf('price'), unitPrice: textOf('unitPrice'), barcode: textOf('barcode') } } : {}), ...(turnable ? { orientation } : {}), fields };
  return <Section title={t('Barkod ve fiyat etiketleri')} tour="g-urun-etiket-bolum">
    <ErrorAlert error={menu.error || changed.error || printers.error} />{save.feedback}
    <Row>
      <Pick label={t('Ölçü|boyut')} options={{ A4: 'A4 · 3 × 8', '60x40': '60 × 40 mm', ...(limits ? { CUSTOM: t('Özel ölçü') } : {}) }} value={custom ? 'CUSTOM' : body.size ?? 'A4'} onChange={width} />
      {custom && limits && ([['w', t('En (mm)')], ['h', t('Boy (mm)')]] as const).map(([k, label]) => <TextField key={k} size="small" sx={{ width: 120 }} label={label} value={edges[k]} error={!!edges[k] && !inLimits(edges[k])}
        slotProps={{ htmlInput: { inputMode: 'numeric', maxLength: 3 } }} onChange={e => setMm({ ...edges, [k]: e.target.value.trim() })} />)}
      {turnable && <Pick label={t('Yazı yönü')} options={{ HORIZONTAL: t('Yatay|etiket'), VERTICAL: t('Dikey|etiket') }} value={orientation} onChange={setTurn} />}
      {Object.entries({ name: t('Ad'), price: t('KDV dahil fiyat'), unitPrice: t('Birim fiyat'), barcode: t('Barkod') }).map(([k, label]) => <Check key={k} label={label} value={fields[k]} onChange={v => edit({ ...fields, [k]: v })} />)}
      <Button data-tour="g-urun-etiket-pdf" disabled={tooMany || badSize || !items.length || save.busy} onClick={() => save.run(async a => {
        const { blob, filename } = await a.download('/pos/labels/pdf', 'etiketler.pdf', { postBody: body });
        const link = document.createElement('a');
        link.href = URL.createObjectURL(blob); link.download = filename; link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 5000);
      }, t('PDF hazır.'))}>{t('PDF indir')}</Button>
    </Row>
    {textLimits && <Row>
      {([['name', t('Ad boyu')], ['price', t('Fiyat boyu')], ['unitPrice', t('Birim fiyat boyu')], ['barcode', t('Barkod numarası boyu')]] as [TextKey, string][]).filter(([k]) => fields[k]).map(([k, label]) =>
        <Pick key={k} label={label} options={steps(textOf(k))} value={'s' + textOf(k)} onChange={v => resize({ ...text, [k]: Number(v.slice(1)) })} />)}
      <Typography variant="body2" color="text.secondary">{t('Büyük yazı etikete sığmazsa hepsi aynı oranda küçülür.')}</Typography>
    </Row>}
    {custom && limits && <Alert severity={badSize ? 'warning' : 'info'}>{badSize
      ? t('En ve boyu {min} ile {max} mm arasında tam sayı yazın.', { min: limits.min, max: limits.max })
      : t('Küçük etikette yazı ve barkod küçülür. Çok sayıda basmadan önce bir etiketin barkodunu okutup deneyin.')}</Alert>}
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
