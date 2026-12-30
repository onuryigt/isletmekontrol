import { BridgeDevices } from './BridgeDevices';
import { deviceProblem } from './printValidation';
import { Alert, Box, Button, Chip, TextField } from '@mui/material';
import { useState } from 'react';
import { ErrorAlert } from '../../../../components/common';
import { usePosTerminals, usePosUnits } from '../../../../lib/posPanel';
import { useSortable, draggingSx } from '../Sortable';
import { Check, Count, KitchenPanel, Pick, Row, Section, date, names, types, useRead, useSave, type BranchProps, type Printer, type Station } from '../KitchenPanel';
import { t as translate, tx } from '../../../../i18n';
import { translatedOptions } from '../richText';

const connections: Record<string, string> = { CLOUD: tx('Sunucu'), NETWORK: 'Ethernet', USB: 'USB' };
const health: Record<string, string> = { unknown: tx('Denenmedi'), ok: tx('Çalışıyor|cihaz'), warn: tx('Uyarı'), error: tx('Hata') };
const blank = { name: '', kind: 'PRINTER', deviceType: 'THERMAL', connection: 'CLOUD', columns: 42, copies: 1, host: '', port: 9100, usbName: '', bridgeTerminalId: '', stationId: '', backupPrinterId: '', isDefault: false };
export function PosPrintersPage() {
  return <KitchenPanel title={translate('Yazıcılar ve mutfak ekranları')}>{p => <Printers {...p} />}</KitchenPanel>;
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
    <Section tour="pos-yazici-yeni" title={id ? translate('Cihazı düzenle') : translate('Yeni cihaz')}>
      <Row>
        <TextField required size="small" label={translate('Cihaz adı')} onBlur={() => touch(true)} error={touched && !draft.name.trim()} helperText={touched && !draft.name.trim() ? translate('Cihaz adı zorunludur.') : undefined} value={draft.name} onChange={e => set({ ...draft, name: e.target.value })} />
        <Pick label={translate('Tür')} value={draft.kind} options={{ PRINTER: translate('Yazıcı'), KDS: translate('Mutfak ekranı') }} onChange={kind => set({ ...draft, kind, isDefault: false })} />
        <Pick label={translate('Mutfak istasyonu')} value={draft.stationId} empty={translate('İstasyonsuz')} options={names(stations.data?.stations)} onChange={stationId => set({ ...draft, stationId })} />
        {id && <Pick label={translate('Şubeye taşı')} value={branch} options={names(branches)} onChange={select} />}
      </Row>
      {branch !== branchId && <Alert severity="warning">{translate('Taşımada istasyon, köprü, yedek ve varsayılan seçimleri temizlenir. Ürün bağlantıları cihazla taşınır.')}</Alert>}
      {draft.kind === 'PRINTER' && <Row>
        <Pick label={translate('Yazıcı tipi')} value={draft.deviceType} options={{ THERMAL: translate('Termal fiş'), LABEL: translate('Etiket|yazıcı'), DOT_MATRIX: translate('Nokta vuruşlu') }} onChange={deviceType => set({ ...draft, deviceType, isDefault: deviceType !== 'LABEL' && draft.isDefault })} />
        <Pick label={translate('Bağlantı|bağlanma')} value={draft.connection} options={translatedOptions(connections, translate)} onChange={connection => set({ ...draft, connection })} />
        {draft.connection === 'NETWORK' && <>
          <TextField size="small" label={translate('IP veya cihaz adı')} value={draft.host} onChange={e => set({ ...draft, host: e.target.value })} />
          <Count label={translate('Port')} max={65535} value={draft.port} onChange={port => set({ ...draft, port })} />
        </>}
        {draft.connection === 'USB' && <TextField size="small" label={translate('USB adı')} value={draft.usbName} onChange={e => set({ ...draft, usbName: e.target.value })} />}
        {draft.connection !== 'CLOUD' && <Pick label={translate('Köprü terminali')} value={draft.bridgeTerminalId} empty={translate("Otomatik")} options={names(terminals.data)} onChange={bridgeTerminalId => set({ ...draft, bridgeTerminalId })} />}
        <Pick label={translate('Sütun')} value={String(draft.columns)} options={{ 32: '32', 42: '42', 48: '48' }} onChange={v => set({ ...draft, columns: +v })} />
        <Count label={translate('Kopya')} value={draft.copies} max={5} onChange={copies => set({ ...draft, copies })} />
        <Pick label={translate('Yedek yazıcı')} empty={translate("Yok")} value={draft.backupPrinterId} options={others(id)} onChange={backupPrinterId => set({ ...draft, backupPrinterId })} />
        {draft.deviceType !== 'LABEL' && <Check label={translate('Varsayılan')} value={draft.isDefault} onChange={isDefault => set({ ...draft, isDefault })} />}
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
      }, id ? translate('Cihaz güncellendi.') : draft.kind === 'KDS' ? translate('Mutfak ekranı oluşturuldu.') : translate('Yazıcı oluşturuldu.'))}>{id ? translate('Kaydet') : translate('Oluştur')}</Button>
        {id && <Button onClick={reset}>{translate('Vazgeç')}</Button>}</Row>
    </Section>
    {save.feedback}
    <TerminalPrinters branchId={branchId} printers={list} />
    <BridgeDevices branchId={branchId} />
    <Section tour="pos-yazici-liste" title={translate('Cihazlar')}>
      <Row><Check label={translate('Arşivi göster')} value={archive} onChange={setArchive} />
        {Object.entries({ name: translate('Ad'), kind: translate('Tür'), connection: translate('Bağlantı|bağlanma') }).map(([k, v]) => <Button key={k} onClick={() => setSort(sort === k ? '-' + k : k)}>{v} {key === k ? sort === k ? '↑' : '↓' : ''}</Button>)}
        <Button onClick={() => { setSort(''); setArchive(false); }}>{translate('Elle sırala')}</Button>
      </Row>
      <ErrorAlert error={q.error || stations.error || terminals.error} />
      {!list.length && <Alert severity="info">{translate('Bu şubeye bir yazıcı veya mutfak ekranı ekleyin.')}</Alert>}
      {order.live}
      {order.ordered.map(p => <Box key={p.id} {...order.rowProps(p)} sx={{ borderTop: 1, borderColor: 'divider', pt: 1, ...draggingSx }}>
        <Row>{order.handle(p)}<strong>{p.name}</strong>
          {translate(types[p.kind === 'KDS' ? 'KDS' : p.deviceType] ?? '')} {translate(connections[p.connection] ?? '')} {p.host || p.usbName}
          {p.isDefault && <Chip label={translate('Varsayılan')} />}
          <Chip color={p.health === 'error' ? 'error' : p.health === 'warn' ? 'warning' : 'default'} label={p.archivedAt ? translate('Arşiv') : translate(health[p.health])} />
          {p.bridge && !p.bridge.online && translate('Köprü bağlı değil')}
          <span>{translate('Son basım {tarih}', { tarih: date(p.lastPrintedAt) })}</span><span>{translate('Son hata {tarih}', { tarih: date(p.lastErrorAt) })} {p.lastError}</span>
        </Row>
        <Row>
          {!p.archivedAt && <>
            <Button onClick={() => { edit(p.id); set({ ...blank, name: p.name, kind: p.kind, deviceType: p.deviceType, connection: p.connection === 'NONE' ? 'CLOUD' : p.connection, columns: p.columns, copies: p.copies, host: p.host ?? '', port: p.port ?? 9100, usbName: p.usbName ?? '', bridgeTerminalId: p.bridgeTerminalId ?? '', stationId: p.stationId ?? '', backupPrinterId: p.backupPrinterId ?? '', isDefault: p.isDefault }); }}>{translate('Düzenle')}</Button>
            {p.kind === 'PRINTER' && <>
              {!p.isDefault && p.deviceType !== 'LABEL' && <Button onClick={() => save.run(a => a.post(endpoint + p.id + '/default'))}>{translate('Varsayılan yap')}</Button>}
              <Button disabled={save.busy} onClick={() => save.run(a => a.post(endpoint + p.id + '/test'), translate('Deneme çıktısı kuyruğa alındı.'))}>{translate('Deneme çıktısı')}</Button>
            </>}
          </>}
          {p.archivedAt && <Button onClick={() => save.run(a => a.post(endpoint + p.id + '/restore'))}>{translate('Arşivden çıkar')}</Button>}
          <Button onClick={() => save.run(async a => {
            const r = await a.post<{ routes: { menuItemName: string; menuCategoryName: string }[] }>(endpoint + p.id + '/archive');
            show({ id: p.id, names: r.routes.map(row => row.menuItemName || row.menuCategoryName) }); move('');
            setArchive(true);
          }, translate('Arşivdeki bağlantılar yüklendi.'))}>{p.archivedAt ? translate('Bağlantıları gör') : translate('Arşivle')} ({p.routeCount})</Button>
        </Row>
        {bindings?.id === p.id && <Row>{bindings.names.join(', ') || translate('Bağlı ürün yok.')}
          <Pick label={translate('Yeni yazıcı')} options={others(p.id)} value={target} onChange={move} />
          <Button disabled={!target} onClick={() => save.run(async a => { await a.post(endpoint + p.id + '/move-routes', { toPrinterId: target }); show(undefined); })}>{translate('Bağlantıları taşı')}</Button>
        </Row>}
      </Box>)}
    </Section>
  </>;
}

interface TerminalPrint {
  id: string; name: string; billPrinterId: string | null; printBridgeId: string | null;
  bridgeTerminalId: string | null; paymentDrawerEnabled: boolean;
  /** Eski sunucu bu üç alanı göndermez. */
  labelPrinterId?: string | null; kitchenScreenId?: string | null; kitchen?: boolean;
}

function TerminalPrinters({ branchId, printers }: { branchId: string; printers: Printer[] }) {
  const q = useRead<TerminalPrint[]>('printer-terminals?branchId=' + branchId);
  const [id, select] = useState('');
  const [draft, edit] = useState<TerminalPrint>();
  const save = useSave();
  const terminals = q.data ?? [];
  const t = draft ?? terminals.find(row => row.id === id) ?? terminals[0];
  const bills = printers.filter(p => !p.archivedAt && p.kind === 'PRINTER' && p.deviceType !== 'LABEL');
  const labels = printers.filter(p => !p.archivedAt && p.kind === 'PRINTER' && p.deviceType === 'LABEL');
  const screens = printers.filter(p => !p.archivedAt && p.kind === 'KDS');
  const label = labels.find(p => p.id === t?.labelPrinterId)?.id ?? null;
  const home = screens.find(p => p.id === t?.kitchenScreenId)?.id ?? null;
  const current = bills.find(p => p.id === t?.billPrinterId);
  const effective = current ?? bills.find(p => p.isDefault);
  const bridge = effective?.bridgeTerminalId || t?.printBridgeId;
  const options = names(terminals);
  return <Section tour="pos-yazici-terminal" title={translate('Terminale göre baskı')}>
    <ErrorAlert error={q.error} />{save.feedback}
    {!t && q.data && translate('Bu şubede etkin terminal yok.')}
    {t && <>
      <Row>
        <Pick label={translate('Terminal')} value={t.id} options={options} onChange={v => { select(v); edit(undefined); }} />
        <Pick label={translate('Varsayılan fiş yazıcısı')} value={current?.id ?? ''} options={names(bills)} empty={translate('Şube varsayılanı')} onChange={v => edit({ ...t, billPrinterId: v || null })} />
        <Pick label={translate('Yazdırma köprüsü')} value={t.printBridgeId && options[t.printBridgeId] ? t.printBridgeId : ''} options={names(terminals.filter(row => row.id !== t.id))} empty={translate("Otomatik")} onChange={v => edit({ ...t, printBridgeId: v || null })} />
        {t.kitchen === false && <Pick label={translate('Etiket yazıcısı')} value={label ?? ''} options={names(labels)} empty={labels.length > 1 ? translate('Seçilmedi') : translate('Şube varsayılanı')} onChange={v => edit({ ...t, labelPrinterId: v || null })} />}
        {t.kitchen && <Pick label={translate('Açılış ekranı')} value={home ?? ''} options={names(screens)} empty={translate('Son bırakılan ekran')} onChange={v => edit({ ...t, kitchenScreenId: v || null })} />}
        <Check label={translate('Ödeme yöntemi izin verirse çekmeceyi aç')} value={t.paymentDrawerEnabled} onChange={paymentDrawerEnabled => edit({ ...t, paymentDrawerEnabled })} />
      </Row>
      <Row>
        <strong>{t.name} → {effective ? effective.name + ' ×' + effective.copies : translate('Fiş yazıcısı yok')}</strong>
        {effective?.connection !== 'CLOUD' && <span>{(bridge ? translate('Yazdırma köprüsü · {kopru}', { kopru: options[bridge] ?? translate('Erişilemiyor') }) : translate('Otomatik köprü'))}</span>}
        <span>{translate('POS köprüsü · {kopru}', { kopru: t.bridgeTerminalId ? options[t.bridgeTerminalId] ?? translate('Erişilemiyor') : translate('Otomatik') })}</span>
      </Row>
      <small>{translate('Elle seçilen yazıcı ve hedefi sabit kurallar önceliklidir. Yazıcıda köprü seçildiğinde o köprü kullanılır. Kopya sayısı kuraldaki adetle çarpılır.')}</small>
      <Button disabled={!draft || save.busy} onClick={() => save.run(async a => {
        await a.put('/pos/printer-terminals/' + t.id, {
          branchId, billPrinterId: current?.id ?? null, printBridgeId: t.printBridgeId && options[t.printBridgeId] ? t.printBridgeId : null,
          paymentDrawerEnabled: t.paymentDrawerEnabled,
          ...(t.kitchen === undefined ? {} : { labelPrinterId: label, kitchenScreenId: home }),
        });
        edit(undefined);
      }, translate('Terminal tercihleri kaydedildi.'))}>{translate('Terminal tercihlerini kaydet')}</Button>
    </>}
  </Section>;
}
