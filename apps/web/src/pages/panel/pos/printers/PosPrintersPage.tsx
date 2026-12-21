import { deviceProblem } from './printValidation';
import { Alert, Box, Button, Chip, TextField } from '@mui/material';
import { useState } from 'react';
import { ErrorAlert } from '../../../../components/common';
import { usePosTerminals, usePosUnits } from '../../../../lib/posPanel';
import { useSortable, draggingSx } from '../Sortable';
import { Check, Count, KitchenPanel, Pick, Row, Section, date, names, types, useRead, useSave, type BranchProps, type Printer, type Station } from '../KitchenPanel';

const connections: Record<string, string> = { CLOUD: 'Sunucu', NETWORK: 'Ethernet', USB: 'USB' };
const health: Record<string, string> = { unknown: 'Denenmedi', ok: 'Çalışıyor', warn: 'Uyarı', error: 'Hata' };
const blank = { name: '', kind: 'PRINTER', deviceType: 'THERMAL', connection: 'CLOUD', columns: 42, copies: 1, host: '', port: 9100, usbName: '', bridgeTerminalId: '', stationId: '', backupPrinterId: '', isDefault: false };
export function PosPrintersPage() {
  return <KitchenPanel title="Yazıcılar ve mutfak ekranları">{p => <Printers {...p} />}</KitchenPanel>;
}
function Printers({ branchId, businessId }: BranchProps) {
  const [archive, setArchive] = useState(false);
  const [sort, setSort] = useState('');
  const [touched, touch] = useState(false);
  const [draft, set] = useState(blank);
  const [id, edit] = useState('');
  const [bindings, show] = useState<{ id: string; names: string[] }>();
  const [target, move] = useState('');
  const [branch, select] = useState(branchId);
  const branches = usePosUnits().branches.filter(b => b.businessId === businessId);
  const q = useRead<Printer[]>('printers?branchId=' + branchId + '&archived=' + archive, 15000);
  const stations = useRead<{ stations: Station[] }>('stations?businessId=' + businessId + '&branchId=' + branchId);
  const terminals = usePosTerminals(branchId);
  const save = useSave();
  const others = (self: string) => names(q.data?.filter(p => !p.archivedAt && p.id !== self && p.kind === 'PRINTER'));
  const list = [...(q.data ?? [])];
  const key = sort.replace('-', '') as 'name' | 'kind' | 'connection';
  if (sort) list.sort((a, b) => a[key].localeCompare(b[key], 'tr') * (sort.startsWith('-') ? -1 : 1));
  const order = useSortable({ items: list, getId: p => p.id, getLabel: p => p.name, disabled: !!sort || archive, onReorder: ids => save.run(a => a.put('/pos/printers/order', { ids, branchId })) });
  const reset = () => { touch(false); set(blank); edit(''); select(branchId); };
  const problem = deviceProblem(draft);
  const endpoint = '/pos/printers/';
  return <>
    <Section tour="pos-yazici-yeni" title={id ? 'Cihazı düzenle' : 'Yeni cihaz'}>
      <Row>
        <TextField required size="small" label="Cihaz adı" onBlur={() => touch(true)} error={touched && !draft.name.trim()} helperText={touched && !draft.name.trim() ? "Cihaz adı zorunludur." : undefined} value={draft.name} onChange={e => set({ ...draft, name: e.target.value })} />
        <Pick label="Tür" value={draft.kind} options={{ PRINTER: 'Yazıcı', KDS: 'Mutfak ekranı' }} onChange={kind => set({ ...draft, kind, isDefault: false })} />
        <Pick label="Mutfak istasyonu" value={draft.stationId} empty="İstasyonsuz" options={names(stations.data?.stations)} onChange={stationId => set({ ...draft, stationId })} />
        {id && <Pick label="Şubeye taşı" value={branch} options={names(branches)} onChange={select} />}
      </Row>
      {branch !== branchId && <Alert severity="warning">Taşımada istasyon, köprü, yedek ve varsayılan seçimleri temizlenir. Ürün bağlantıları cihazla taşınır.</Alert>}
      {draft.kind === 'PRINTER' && <Row>
        <Pick label="Yazıcı tipi" value={draft.deviceType} options={{ THERMAL: 'Termal fiş', LABEL: 'Etiket', DOT_MATRIX: 'Nokta vuruşlu' }} onChange={deviceType => set({ ...draft, deviceType, isDefault: deviceType !== 'LABEL' && draft.isDefault })} />
        <Pick label="Bağlantı" value={draft.connection} options={connections} onChange={connection => set({ ...draft, connection })} />
        {draft.connection === 'NETWORK' && <>
          <TextField size="small" label="IP veya cihaz adı" value={draft.host} onChange={e => set({ ...draft, host: e.target.value })} />
          <Count label="Port" max={65535} value={draft.port} onChange={port => set({ ...draft, port })} />
        </>}
        {draft.connection === 'USB' && <TextField size="small" label="USB adı" value={draft.usbName} onChange={e => set({ ...draft, usbName: e.target.value })} />}
        {draft.connection !== 'CLOUD' && <Pick label="Köprü terminali" value={draft.bridgeTerminalId} empty="Otomatik" options={names(terminals.data)} onChange={bridgeTerminalId => set({ ...draft, bridgeTerminalId })} />}
        <Pick label="Sütun" value={String(draft.columns)} options={{ 32: '32', 42: '42', 48: '48' }} onChange={v => set({ ...draft, columns: +v })} />
        <Count label="Kopya" value={draft.copies} max={5} onChange={copies => set({ ...draft, copies })} />
        <Pick label="Yedek yazıcı" empty="Yok" value={draft.backupPrinterId} options={others(id)} onChange={backupPrinterId => set({ ...draft, backupPrinterId })} />
        {draft.deviceType !== 'LABEL' && <Check label="Varsayılan" value={draft.isDefault} onChange={isDefault => set({ ...draft, isDefault })} />}
      </Row>}
      {problem && <Alert severity="warning">{problem}</Alert>}
      <Row><Button variant="contained" disabled={!draft.name.trim() || save.busy || !!problem} onClick={() => save.run(async a => {
        const printer = draft.kind === 'PRINTER';
        const body = {
          ...draft, branchId: branch, stationId: draft.stationId || null,
          copies: printer ? draft.copies : 1,
          host: printer && draft.connection === 'NETWORK' ? draft.host.trim() : null,
          port: printer && draft.connection === 'NETWORK' ? draft.port : null,
          usbName: printer && draft.connection === 'USB' ? draft.usbName.trim() : null,
          bridgeTerminalId: printer && draft.connection !== 'CLOUD' ? draft.bridgeTerminalId || null : null,
          backupPrinterId: printer ? draft.backupPrinterId || null : null,
        };
        if (id) await a.patch(endpoint + id, body); else await a.post('/pos/printers', body);
        reset();
      }, id ? 'Cihaz güncellendi.' : draft.kind === 'KDS' ? 'Mutfak ekranı oluşturuldu.' : 'Yazıcı oluşturuldu.')}>{id ? 'Kaydet' : 'Oluştur'}</Button>
        {id && <Button onClick={reset}>Vazgeç</Button>}</Row>
    </Section>
    {save.feedback}
    <TerminalPrinters branchId={branchId} printers={list} />
    <Section tour="pos-yazici-liste" title="Cihazlar">
      <Row><Check label="Arşivi göster" value={archive} onChange={setArchive} />
        {Object.entries({ name: 'Ad', kind: 'Tür', connection: 'Bağlantı' }).map(([k, v]) => <Button key={k} onClick={() => setSort(sort === k ? '-' + k : k)}>{v} {key === k ? sort === k ? '↑' : '↓' : ''}</Button>)}
        <Button onClick={() => { setSort(''); setArchive(false); }}>Elle sırala</Button>
      </Row>
      <ErrorAlert error={q.error || stations.error || terminals.error} />
      {!list.length && <Alert severity="info">Bu şubeye bir yazıcı veya mutfak ekranı ekleyin.</Alert>}
      {order.live}
      {order.ordered.map(p => <Box key={p.id} {...order.rowProps(p)} sx={{ borderTop: 1, borderColor: 'divider', pt: 1, ...draggingSx }}>
        <Row>{order.handle(p)}<strong>{p.name}</strong>
          {types[p.kind === 'KDS' ? 'KDS' : p.deviceType]} {connections[p.connection]} {p.host || p.usbName}
          {p.isDefault && <Chip label="Varsayılan" />}
          <Chip color={p.health === 'error' ? 'error' : p.health === 'warn' ? 'warning' : 'default'} label={p.archivedAt ? 'Arşiv' : health[p.health]} />
          {p.bridge && !p.bridge.online && 'Köprü bağlı değil'}
          <span>Son basım {date(p.lastPrintedAt)}</span><span>Son hata {date(p.lastErrorAt)} {p.lastError}</span>
        </Row>
        <Row>
          {!p.archivedAt && <>
            <Button onClick={() => { edit(p.id); set({ ...blank, name: p.name, kind: p.kind, deviceType: p.deviceType, connection: p.connection === 'NONE' ? 'CLOUD' : p.connection, columns: p.columns, copies: p.copies, host: p.host ?? '', port: p.port ?? 9100, usbName: p.usbName ?? '', bridgeTerminalId: p.bridgeTerminalId ?? '', stationId: p.stationId ?? '', backupPrinterId: p.backupPrinterId ?? '', isDefault: p.isDefault }); }}>Düzenle</Button>
            {p.kind === 'PRINTER' && <>
              {!p.isDefault && p.deviceType !== 'LABEL' && <Button onClick={() => save.run(a => a.post(endpoint + p.id + '/default'))}>Varsayılan yap</Button>}
              <Button disabled={save.busy} onClick={() => save.run(a => a.post(endpoint + p.id + '/test'), 'Deneme çıktısı kuyruğa alındı.')}>Deneme çıktısı</Button>
            </>}
          </>}
          {p.archivedAt && <Button onClick={() => save.run(a => a.post(endpoint + p.id + '/restore'))}>Arşivden çıkar</Button>}
          <Button onClick={() => save.run(async a => {
            const r = await a.post<{ routes: { menuItemName: string; menuCategoryName: string }[] }>(endpoint + p.id + '/archive');
            show({ id: p.id, names: r.routes.map(row => row.menuItemName || row.menuCategoryName) }); move('');
            setArchive(true);
          }, 'Arşivdeki bağlantılar yüklendi.')}>{p.archivedAt ? 'Bağlantıları gör' : 'Arşivle'} ({p.routeCount})</Button>
        </Row>
        {bindings?.id === p.id && <Row>{bindings.names.join(', ') || 'Bağlı ürün yok.'}
          <Pick label="Yeni yazıcı" options={others(p.id)} value={target} onChange={move} />
          <Button disabled={!target} onClick={() => save.run(async a => { await a.post(endpoint + p.id + '/move-routes', { toPrinterId: target }); show(undefined); })}>Bağlantıları taşı</Button>
        </Row>}
      </Box>)}
    </Section>
  </>;
}

interface TerminalPrint {
  id: string; name: string; billPrinterId: string | null; printBridgeId: string | null;
  bridgeTerminalId: string | null; paymentDrawerEnabled: boolean;
}

function TerminalPrinters({ branchId, printers }: { branchId: string; printers: Printer[] }) {
  const q = useRead<TerminalPrint[]>('printer-terminals?branchId=' + branchId);
  const [id, select] = useState('');
  const [draft, edit] = useState<TerminalPrint>();
  const save = useSave();
  const terminals = q.data ?? [];
  const t = draft ?? terminals.find(row => row.id === id) ?? terminals[0];
  const bills = printers.filter(p => !p.archivedAt && p.kind === 'PRINTER' && p.deviceType !== 'LABEL');
  const current = bills.find(p => p.id === t?.billPrinterId);
  const effective = current ?? bills.find(p => p.isDefault);
  const bridge = effective?.bridgeTerminalId || t?.printBridgeId;
  const options = names(terminals);
  return <Section tour="pos-yazici-terminal" title="Terminale göre baskı">
    <ErrorAlert error={q.error} />{save.feedback}
    {!t && q.data && 'Bu şubede etkin terminal yok.'}
    {t && <>
      <Row>
        <Pick label="Terminal" value={t.id} options={options} onChange={v => { select(v); edit(undefined); }} />
        <Pick label="Varsayılan fiş yazıcısı" value={current?.id ?? ''} options={names(bills)} empty="Şube varsayılanı" onChange={v => edit({ ...t, billPrinterId: v || null })} />
        <Pick label="Yazdırma köprüsü" value={t.printBridgeId && options[t.printBridgeId] ? t.printBridgeId : ''} options={names(terminals.filter(row => row.id !== t.id))} empty="Otomatik" onChange={v => edit({ ...t, printBridgeId: v || null })} />
        <Check label="Ödeme yöntemi izin verirse çekmeceyi aç" value={t.paymentDrawerEnabled} onChange={paymentDrawerEnabled => edit({ ...t, paymentDrawerEnabled })} />
      </Row>
      <Row>
        <strong>{t.name} → {effective ? effective.name + ' ×' + effective.copies : 'Fiş yazıcısı yok'}</strong>
        {effective?.connection !== 'CLOUD' && (bridge ? 'Yazdırma köprüsü · ' + (options[bridge] ?? 'Erişilemiyor') : 'Otomatik köprü')}
        POS köprüsü · {t.bridgeTerminalId ? options[t.bridgeTerminalId] ?? 'Erişilemiyor' : 'Otomatik'}
      </Row>
      <small>Elle seçilen yazıcı ve hedefi sabit kurallar önceliklidir. Yazıcıda köprü seçildiğinde o köprü kullanılır. Kopya sayısı kuraldaki adetle çarpılır.</small>
      <Button disabled={!draft || save.busy} onClick={() => save.run(async a => {
        await a.put('/pos/printer-terminals/' + t.id, {
          branchId, billPrinterId: current?.id ?? null, printBridgeId: t.printBridgeId && options[t.printBridgeId] ? t.printBridgeId : null,
          paymentDrawerEnabled: t.paymentDrawerEnabled,
        });
        edit(undefined);
      }, 'Terminal tercihleri kaydedildi.')}>Terminal tercihlerini kaydet</Button>
    </>}
  </Section>;
}
