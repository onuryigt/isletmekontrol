import { Alert, Box, Button, TextField } from '@mui/material';
import { useState } from 'react';
import { ErrorAlert } from '../../../../components/common';
import { Check, Count, KitchenPanel, Multi, Pick, Row, Section, channels, names, useRead, useSave, type BranchProps, type Printer } from '../KitchenPanel';

const flags: Record<string, string> = {
  printOnOrder: 'Sipariş girilince yazdır', logoOnReceipt: 'Fişte logo', printOnTableMove: 'Masa değişikliğini yazdır', printOnMerge: 'Birleştirmeyi yazdır',
  printOnVoid: 'İptal ve iadeyi yazdır', printOnCloseTable: 'Masalı satış kapanışında yazdır', printOnCloseQuick: 'Hızlı satış kapanışında yazdır', printOnDeliveryConfirm: 'Paketi onayda yazdır',
  kitchenSmallFont: 'Mutfakta küçük yazı', setMenuSingleLine: 'Menüyü tek satırda birleştir', billPrintedColor: 'Hesapta masa rengini değiştir', receiptNumber: 'Fiş numarası',
  staffName: 'Personel adı', notesOnBill: 'Adisyon notları', quickSaleKitchen: 'Hızlı satışta ürün yazdır', coursesEnabled: 'Marş sistemi', splitSetComponents: 'Bileşenleri ayrı karta ayır',
  useOwnPrinters: 'Ürünün yazıcısına öncelik ver', printOnTakeaway: 'Gel-al siparişini yazdır', printOnNewCover: 'Yeni kuveri yazdır',
  singleTicket: 'İstasyonda tek fiş', customerCopy: 'Müşteri nüshası', printerMessages: 'Yazıcıya mesaj', taxTableOnBill: 'KDV tablosu', customerDisplayTicket: 'Arka ekranda adisyon göster', scaleEnabled: 'Tartıyı kullan',
};
interface Rule { id: string; event: string; enabled: boolean; channels: string[]; target: string; copies: number; printerId?: string | null }
interface Choice { key: string; label: string }
interface Settings { values: Record<string, boolean | number | string | string[]>; rules: Rule[]; presets: Choice[]; targets: Choice[]; events: Choice[]; warnings: { message: string }[] }
interface Info { wifi: { ssid: string; password: string; label?: string }[]; receiptFooter: string; qrUrl: string }
const options = (items: Choice[]) => Object.fromEntries(items.map(i => [i.key, i.label]));
export function PosPrintSettingsPage() {
  return <KitchenPanel title="Yazdırma ayarları" subtitle="Kurallar işletme genelinde geçerlidir. Ön izleme seçili şubenin yazıcılarını kullanır.">{p => <SettingsForm {...p} />}</KitchenPanel>;
}
function SettingsForm({ branchId, businessId }: BranchProps) {
  const q = useRead<Settings>('print-settings?businessId=' + businessId);
  const printers = useRead<Printer[]>('printers?branchId=' + branchId);
  const info = useRead<Info>('branch-info/' + branchId);
  const [draft, set] = useState<Settings['values']>({});
  const [rows, edit] = useState<Rule[]>();
  const [preview, show] = useState<Record<string, string>>({});
  const [local, change] = useState<Info>();
  const [channel, select] = useState('DINE_IN');
  const save = useSave();
  const path = '/pos/print-settings';
  const s = q.data;
  const b = local ?? info.data;
  const rules = rows ?? s?.rules ?? [];
  const v = { ...s?.values, ...draft };
  const update = (r: Rule, patch: Partial<Rule>) => { edit(rules.map(x => x === r ? { ...r, ...patch } : x)); show({}); };
  return <>
    <ErrorAlert error={q.error || printers.error || info.error} />{save.feedback}
    {s && <>
      {s.warnings.map(w => <Alert key={w.message} severity="warning">{w.message}</Alert>)}
      <Section tour="pos-yazdirma-hazir" title="Hazır senaryolar"><Row>{s.presets.map(p => <Button key={p.key} onClick={() => {
        if (window.confirm('Mevcut kurallar bu setle değiştirilsin mi?')) void save.run(async a => { await a.post(path + '/preset', { businessId, preset: p.key }); set({}); edit(undefined); show({}); });
      }}>{p.label}</Button>)}</Row></Section>
      <Section tour="pos-yazdirma-tercih" title="İşletme tercihleri">
        <Alert severity="info">Paket ve gel-al onay fişleri için şubenin paket servis ayarlarında “Onaydan sonra paket çıktısı” da açık olmalı. İptal fişleri bu şube seçeneğinden bağımsızdır.</Alert>
        <Row>{Object.entries(flags).map(([k, label]) => <Check key={k} label={label} value={!!v[k]} onChange={x => set({ ...draft, [k]: x })} />)}</Row>
        <Row>
          <Pick label="Zil numarası" value={String(v.callNumberMode)} options={{ OFF: 'Kapalı', TICKET: 'Adisyon no', MANUAL: 'Elle' }} onChange={callNumberMode => set({ ...draft, callNumberMode })} />
          <TextField label="Marş adları (virgülle)" size="small" value={(v.courseNames as string[]).join(',')} onChange={e => set({ ...draft, courseNames: e.target.value.split(',') })} />
          {Object.entries({ maxAttempts: 'Deneme sınırı', failoverAfter: 'Yedeğe geçiş', billCopies: 'Fiş kopyası' }).map(([k, label]) => <Count key={k} label={label} max={k === 'billCopies' ? 5 : 10} value={Number(v[k])} onChange={n => set({ ...draft, [k]: n })} />)}
        </Row>
        <Button variant="contained" disabled={save.busy || !!rows} onClick={() => save.run(async a => { await a.put(path, { businessId, values: draft }); set({}); show({}); })}>Tercihleri kaydet</Button>
      </Section>
      <Section tour="pos-yazdirma-kurallar" title="Yazdırma kuralları">
        <Pick label="Ön izleme kanalı" value={channel} options={channels} onChange={c => { select(c); show({}); }} />
        {rules.map(r => <Box key={r.id} sx={{ borderTop: 1, borderColor: 'divider', pt: 2 }}>
          <Row>
            <Check label="Etkin" value={r.enabled} onChange={enabled => update(r, { enabled })} />
            <Pick label="Olay" value={r.event} options={options(s.events)} onChange={event => update(r, { event })} />
            <Pick label="Hedef" value={r.target} options={options(s.targets)} onChange={target => update(r, { target, printerId: null })} />
            {r.target === 'PRINTER' && <Pick label="Yazıcı" value={r.printerId ?? ''} options={names(printers.data?.filter(p => p.kind === 'PRINTER' && p.deviceType !== 'LABEL'))} onChange={printerId => update(r, { printerId })} />}
            <Count label="Kopya" value={r.copies} max={5} onChange={copies => update(r, { copies })} />
          </Row>
          <Multi label="Kanallar · Boşsa tümü" value={r.channels} options={channels} onChange={channels => update(r, { channels })} />
          <Button onClick={() => save.run(async a => {
            const p = await a.post<{ summary: string }>(path + '/preview-rule', { branchId, businessId, event: r.event, channel, rules: [r] });
            show(old => ({ ...old, [r.id]: p.summary }));
          }, '')}>Bu kural ne basar?</Button>
          <Button color="error" onClick={() => edit(rules.filter(x => x !== r))}>Kaldır</Button>
          {preview[r.id] && <Alert severity="info">{preview[r.id]}</Alert>}
        </Box>)}
        <Row><Button onClick={() => edit([...rules, { id: crypto.randomUUID(), enabled: true, event: 'ORDER', channels: [], target: 'STATIONS', copies: 1 }])}>Kural ekle</Button>
          <Button variant="contained" disabled={save.busy || !rows} onClick={() => save.run(async a => { await a.put(path, { businessId, rules }); edit(undefined); })}>Kuralları kaydet</Button>
          {rows && <Button onClick={() => edit(undefined)}>Vazgeç</Button>}
        </Row>
      </Section>
    </>}
    {b && <Section title="Şube bilgileri">
      {b.wifi.map((w, i) => <Row key={i}>
        <TextField size="small" label="Wi-Fi ağı" value={w.ssid} onChange={e => change({ ...b, wifi: b.wifi.map(x => x === w ? { ...x, ssid: e.target.value } : x) })} />
        <TextField size="small" type="password" label="Wi-Fi şifresi" value={w.password ?? ''} onChange={e => change({ ...b, wifi: b.wifi.map(x => x === w ? { ...x, password: e.target.value } : x) })} />
        <Button onClick={() => change({ ...b, wifi: b.wifi.filter(x => x !== w) })}>Ağı kaldır</Button>
      </Row>)}
      <Button onClick={() => change({ ...b, wifi: [...b.wifi, { ssid: '', password: '' }] })}>Wi-Fi ağı ekle</Button>
      <TextField label="Fiş alt metni" multiline value={b.receiptFooter ?? ''} onChange={e => change({ ...b, receiptFooter: e.target.value })} />
      <TextField label="QR bağlantısı (https)" value={b.qrUrl ?? ''} onChange={e => change({ ...b, qrUrl: e.target.value })} />
      <Button onClick={() => save.run(async a => { await a.put('/pos/branch-info/' + branchId, { wifi: b.wifi, qrUrl: b.qrUrl || null, receiptFooter: b.receiptFooter }); change(undefined); })}>Şube bilgilerini kaydet</Button>
    </Section>}
  </>;
}
