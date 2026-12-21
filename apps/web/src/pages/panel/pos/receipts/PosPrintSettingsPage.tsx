import { Alert, Box, Button, TextField } from '@mui/material';
import { useState } from 'react';
import { ErrorAlert } from '../../../../components/common';
import { Check, Count, KitchenPanel, Multi, Pick, Row, Section, channels, names, useRead, useSave, type BranchProps, type Printer } from '../KitchenPanel';
import { t, tx } from '../../../../i18n';

const flags: Record<string, string> = {
  printOnOrder: tx('Sipariş girilince yazdır'), logoOnReceipt: tx('Fişte logo'), printOnTableMove: tx('Masa değişikliğini yazdır'), printOnMerge: tx('Birleştirmeyi yazdır'),
  printOnVoid: tx('İptal ve iadeyi yazdır'), printOnCloseTable: tx('Masalı satış kapanışında yazdır'), printOnCloseQuick: tx('Hızlı satış kapanışında yazdır'), printOnDeliveryConfirm: tx('Paketi onayda yazdır'),
  kitchenSmallFont: tx('Mutfakta küçük yazı'), setMenuSingleLine: tx('Menüyü tek satırda birleştir'), billPrintedColor: tx('Hesapta masa rengini değiştir'), receiptNumber: tx('Fiş numarası'),
  staffName: tx('Personel adı'), notesOnBill: tx('Adisyon notları'), quickSaleKitchen: tx('Hızlı satışta ürün yazdır'), coursesEnabled: tx('Marş sistemi'), splitSetComponents: tx('Bileşenleri ayrı karta ayır'),
  useOwnPrinters: tx('Ürünün yazıcısına öncelik ver'), printOnTakeaway: tx('Gel-al siparişini yazdır'), printOnNewCover: tx('Yeni kuveri yazdır'),
  singleTicket: tx('İstasyonda tek fiş'), customerCopy: tx('Müşteri nüshası'), printerMessages: tx('Yazıcıya mesaj'), taxTableOnBill: tx('KDV tablosu'), customerDisplayTicket: tx('Arka ekranda adisyon göster'), scaleEnabled: tx('Tartıyı kullan'),
};
interface Rule { id: string; event: string; enabled: boolean; channels: string[]; target: string; copies: number; printerId?: string | null }
interface Choice { key: string; label: string }
interface Settings { values: Record<string, boolean | number | string | string[]>; rules: Rule[]; presets: Choice[]; targets: Choice[]; events: Choice[]; warnings: { message: string }[] }
interface Info { wifi: { ssid: string; password: string; label?: string }[]; receiptFooter: string; qrUrl: string }
const options = (items: Choice[]) => Object.fromEntries(items.map(i => [i.key, i.label]));
export function PosPrintSettingsPage() {
  return <KitchenPanel title={t('Yazdırma ayarları')} subtitle={t('Kurallar işletme genelinde geçerlidir. Ön izleme seçili şubenin yazıcılarını kullanır.')}>{p => <SettingsForm {...p} />}</KitchenPanel>;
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
      <Section tour="pos-yazdirma-hazir" title={t('Hazır senaryolar')}><Row>{s.presets.map(p => <Button key={p.key} onClick={() => {
        if (window.confirm(t('Mevcut kurallar bu setle değiştirilsin mi?'))) void save.run(async a => { await a.post(path + '/preset', { businessId, preset: p.key }); set({}); edit(undefined); show({}); });
      }}>{p.label}</Button>)}</Row></Section>
      <Section tour="pos-yazdirma-tercih" title={t('İşletme tercihleri')}>
        <Alert severity="info">{t('Paket ve gel-al onay fişleri için şubenin paket servis ayarlarında “Onaydan sonra paket çıktısı” da açık olmalı. İptal fişleri bu şube seçeneğinden bağımsızdır.')}</Alert>
        <Row>{Object.entries(flags).map(([k, label]) => <Check key={k} label={t(label)} value={!!v[k]} onChange={x => set({ ...draft, [k]: x })} />)}</Row>
        <Row>
          <Pick label={t('Zil numarası')} value={String(v.callNumberMode)} options={{ OFF: t('Kapalı|anahtar'), TICKET: t('Adisyon no'), MANUAL: t('Elle') }} onChange={callNumberMode => set({ ...draft, callNumberMode })} />
          <TextField label={t('Marş adları (virgülle)')} size="small" value={(v.courseNames as string[]).join(',')} onChange={e => set({ ...draft, courseNames: e.target.value.split(',') })} />
          {Object.entries({ maxAttempts: t('Deneme sınırı'), failoverAfter: t('Yedeğe geçiş'), billCopies: t('Fiş kopyası') }).map(([k, label]) => <Count key={k} label={label} max={k === 'billCopies' ? 5 : 10} value={Number(v[k])} onChange={n => set({ ...draft, [k]: n })} />)}
        </Row>
        <Button variant="contained" disabled={save.busy || !!rows} onClick={() => save.run(async a => { await a.put(path, { businessId, values: draft }); set({}); show({}); })}>{t('Tercihleri kaydet')}</Button>
      </Section>
      <Section tour="pos-yazdirma-kurallar" title={t('Yazdırma kuralları')}>
        <Pick label={t('Ön izleme kanalı')} value={channel} options={channels} onChange={c => { select(c); show({}); }} />
        {rules.map(r => <Box key={r.id} sx={{ borderTop: 1, borderColor: 'divider', pt: 2 }}>
          <Row>
            <Check label={t('Etkin')} value={r.enabled} onChange={enabled => update(r, { enabled })} />
            <Pick label={t('Olay')} value={r.event} options={options(s.events)} onChange={event => update(r, { event })} />
            <Pick label={t('Hedef|varış')} value={r.target} options={options(s.targets)} onChange={target => update(r, { target, printerId: null })} />
            {r.target === 'PRINTER' && <Pick label={t('Yazıcı')} value={r.printerId ?? ''} options={names(printers.data?.filter(p => p.kind === 'PRINTER' && p.deviceType !== 'LABEL'))} onChange={printerId => update(r, { printerId })} />}
            <Count label={t('Kopya')} value={r.copies} max={5} onChange={copies => update(r, { copies })} />
          </Row>
          <Multi label={t('Kanallar · Boşsa tümü')} value={r.channels} options={channels} onChange={channels => update(r, { channels })} />
          <Button onClick={() => save.run(async a => {
            const p = await a.post<{ summary: string }>(path + '/preview-rule', { branchId, businessId, event: r.event, channel, rules: [r] });
            show(old => ({ ...old, [r.id]: p.summary }));
          }, '')}>{t('Bu kural ne basar?')}</Button>
          <Button color="error" onClick={() => edit(rules.filter(x => x !== r))}>{t('Kaldır')}</Button>
          {preview[r.id] && <Alert severity="info">{preview[r.id]}</Alert>}
        </Box>)}
        <Row><Button onClick={() => edit([...rules, { id: crypto.randomUUID(), enabled: true, event: 'ORDER', channels: [], target: 'STATIONS', copies: 1 }])}>{t('Kural ekle')}</Button>
          <Button variant="contained" disabled={save.busy || !rows} onClick={() => save.run(async a => { await a.put(path, { businessId, rules }); edit(undefined); })}>{t('Kuralları kaydet')}</Button>
          {rows && <Button onClick={() => edit(undefined)}>{t('Vazgeç')}</Button>}
        </Row>
      </Section>
    </>}
    {b && <Section title={t('Şube bilgileri')}>
      {b.wifi.map((w, i) => <Row key={i}>
        <TextField size="small" label={t('Wi-Fi ağı')} value={w.ssid} onChange={e => change({ ...b, wifi: b.wifi.map(x => x === w ? { ...x, ssid: e.target.value } : x) })} />
        <TextField size="small" type="password" label={t('Wi-Fi şifresi')} value={w.password ?? ''} onChange={e => change({ ...b, wifi: b.wifi.map(x => x === w ? { ...x, password: e.target.value } : x) })} />
        <Button onClick={() => change({ ...b, wifi: b.wifi.filter(x => x !== w) })}>{t('Ağı kaldır')}</Button>
      </Row>)}
      <Button onClick={() => change({ ...b, wifi: [...b.wifi, { ssid: '', password: '' }] })}>{t('Wi-Fi ağı ekle')}</Button>
      <TextField label={t('Fiş alt metni')} multiline value={b.receiptFooter ?? ''} onChange={e => change({ ...b, receiptFooter: e.target.value })} />
      <TextField label={t('QR bağlantısı (https)')} value={b.qrUrl ?? ''} onChange={e => change({ ...b, qrUrl: e.target.value })} />
      <Button onClick={() => save.run(async a => { await a.put('/pos/branch-info/' + branchId, { wifi: b.wifi, qrUrl: b.qrUrl || null, receiptFooter: b.receiptFooter }); change(undefined); })}>{t('Şube bilgilerini kaydet')}</Button>
    </Section>}
  </>;
}
