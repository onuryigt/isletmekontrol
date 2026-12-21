import { routeProblem, stationProblem } from './printValidation';
import { Alert, Button, TextField } from '@mui/material';
import { useState } from 'react';
import { ErrorAlert } from '../../../../components/common';
import { usePosMenu } from '../../../../lib/posPanel';
import { Check, Count, KitchenPanel, Multi, Pick, Row, Section, names, useRead, useSave, type BranchProps, type Printer, type Station } from '../KitchenPanel';
import { t, tx } from '../../../../i18n';
import { translatedOptions } from '../richText';

const kinds = { KITCHEN: tx('Mutfak'), HOT: tx('Sıcak|mutfak'), COLD: tx('Soğuk|mutfak'), BAR: tx('Bar'), DESSERT: tx('Tatlı'), EXPO: tx('Expo'), OTHER: tx('Diğer') };
const blank = { name: '', kind: 'KITCHEN', targetMinutes: 10, warnMinutes: 5, isDefault: false };
export function PosStationsPage() {
  return <KitchenPanel title={t('Mutfak istasyonları')} subtitle={t('Ürünün kendi yönlendirmesi yoksa üst kategorinin ayarları kullanılır.')}>{p => <Stations {...p} />}</KitchenPanel>;
}
function Stations({ businessId, branchId }: BranchProps) {
  const q = '?businessId=' + businessId;
  const stations = useRead<{ stations: Station[] }>('stations' + q + '&archived=true');
  const [id, setId] = useState('');
  const [draft, set] = useState(blank);
  const save = useSave();
  const problem = stationProblem(draft);
  const reset = () => { setId(''); set(blank); };
  return <>
    <Section tour="pos-istasyon-hazir" title={t('Hazır istasyonlar')}>
      <Row>{Object.entries({ CAFE: t('Kafe'), RESTAURANT: t('Restoran'), BAR: t('Bar') }).map(([preset, name]) => <Button key={preset} onClick={() => save.run(a => a.post('/pos/stations/seed-defaults', { businessId, preset }))}>{t('{set} setini kur', { set: name })}</Button>)}</Row>
      <ErrorAlert error={stations.error} />
      {stations.data?.stations.map(s => <Row key={s.id}>
        <strong>{s.name}</strong>{s.isDefault ? t('Varsayılan · ') : ''}{t('Uyarı {uyari} dk · Hedef {hedef} dk', { uyari: s.warnMinutes, hedef: s.targetMinutes })}
        <Button onClick={() => { setId(s.id); set({ name: s.name, kind: s.kind, targetMinutes: s.targetMinutes, warnMinutes: s.warnMinutes, isDefault: s.isDefault }); }}>{t('Düzenle')}</Button>
        <Button onClick={() => save.run(a => a.post('/pos/stations/' + s.id + (s.archived ? '/restore' : '/archive')))}>{s.archived ? t('Geri al|arşiv') : t('Arşivle')}</Button>
      </Row>)}
    </Section>
    <Section tour="pos-istasyon-yeni" title={id ? t('İstasyonu düzenle') : t('Yeni mutfak istasyonu')}>
      <Row>
        <TextField size="small" label={t('İstasyon adı')} value={draft.name} onChange={e => set({ ...draft, name: e.target.value })} />
        <Pick label={t('Tür')} value={draft.kind} options={translatedOptions(kinds, t)} onChange={kind => set({ ...draft, kind })} />
        <Count label={t('Hedef (dk)')} value={draft.targetMinutes} onChange={targetMinutes => set({ ...draft, targetMinutes })} />
        <Count label={t('Uyarı (dk)')} value={draft.warnMinutes} onChange={warnMinutes => set({ ...draft, warnMinutes })} />
        <Check label={t('Varsayılan')} value={draft.isDefault} onChange={isDefault => set({ ...draft, isDefault })} />
        <Button variant="contained" disabled={save.busy || !!problem || !draft.name.trim()} onClick={() => save.run(async a => {
          if (id) await a.patch('/pos/stations/' + id, draft);
          else await a.post('/pos/stations', { businessId, ...draft });
          reset();
        })}>{t('Kaydet')}</Button>
        {id && <Button onClick={reset}>{t('Vazgeç')}</Button>}
      </Row>{problem && <Alert severity="warning">{problem}</Alert>}{save.feedback}
    </Section>
    {stations.data && <Routing businessId={businessId} branchId={branchId} stations={stations.data.stations.filter(s => !s.archived)} />}
  </>;
}

interface Route { menuItemId?: string; menuCategoryId?: string; stationIds: string[]; printerIds: string[] }
function Routing({ businessId, branchId, stations }: BranchProps & { stations: Station[] }) {
  const q = '?businessId=' + businessId;
  const menu = usePosMenu(businessId);
  const printers = useRead<Printer[]>('printers?branchId=' + branchId);
  const routes = useRead<{ items: Route[]; categories: Route[] }>('routes' + q);
  const suggestions = useRead<{ categories: { menuCategoryId: string; stationId: string; suggested: string }[] }>('stations/suggestions' + q);
  const [item, setItem] = useState(true);
  const [id, select] = useState('');
  const [draft, setDraft] = useState<Route>();
  const [query, search] = useState('');
  const [expanded, expand] = useState(true);
  const available = printers.data?.filter(p => p.deviceType !== 'LABEL' && !p.archivedAt) ?? [];
  const visible = available.filter(p => p.name.toLocaleLowerCase('tr').includes(query.trim().toLocaleLowerCase('tr')));
  const current = draft ?? (item ? routes.data?.items.find(i => i.menuItemId === id) : routes.data?.categories.find(c => c.menuCategoryId === id)) ?? { stationIds: [], printerIds: [] };
  const problem = routeProblem(current);
  const hidden = current.printerIds.filter(id => !available.some(p => p.id === id));
  const missingStations = current.stationIds.filter(id => !stations.some(s => s.id === id));
  const suggestion = !item && suggestions.data?.categories.find(c => c.menuCategoryId === id);
  const save = useSave();
  return <Section tour="pos-istasyon-yonlendirme" title={t('Ürün ve kategori yönlendirmesi')}>
    <ErrorAlert error={menu.error || printers.error || routes.error || suggestions.error} />
    <Row>
      <Pick label={t('Kaynak')} options={{ item: t('Ürün'), category: t('Kategori') }} value={item ? 'item' : 'category'} onChange={v => { setItem(v === 'item'); select(''); setDraft(undefined); }} />
      <Pick label={item ? t('Ürün') : t('Kategori')} empty={t('Seçin')} options={names(item ? menu.data?.items : menu.data?.categories)} value={id} onChange={v => { select(v); setDraft(undefined); }} />
    </Row>
    {routes.data && printers.data && suggestion && <Alert severity="info" action={suggestion.stationId && <Button onClick={() => setDraft({ ...current, stationIds: [suggestion.stationId] })}>{t('Uygula')}</Button>}>{t('Öneri · {oneri}', { oneri: suggestion.suggested })}</Alert>}
    {id && routes.data && printers.data && <>
      <Multi label={t('İstasyonlar')} options={names(stations)} value={current.stationIds} onChange={stationIds => setDraft({ ...current, stationIds })} />
      <Row>
        <Button aria-expanded={expanded} onClick={() => expand(!expanded)}>{expanded ? t('Yazıcı seçimini kapat') : t('Yazıcıları seç')}</Button>
        <strong>{available.filter(p => current.printerIds.includes(p.id)).map(p => p.name).join(' · ') || t('Doğrudan yazıcı seçilmedi')}</strong>
      </Row>
      {expanded && <>
        <Row>
          <TextField label={t('Yazıcı ara')} size="small" value={query} onChange={e => search(e.target.value)} />
          <Button disabled={!visible.length} onClick={() => setDraft({ ...current, printerIds: [...new Set([...current.printerIds, ...visible.map(p => p.id)])] })}>{t('Tümünü seç ({n})', { n: visible.length })}</Button>
          <Button onClick={() => setDraft({ ...current, printerIds: current.printerIds.filter(id => !visible.some(p => p.id === id)) })}>{t('Görünenleri kaldır')}</Button>
        </Row>
        <Multi label={t('Şube yazıcıları ve ekranlar')} options={names(visible)} value={current.printerIds} onChange={printerIds => setDraft({ ...current, printerIds })} />
      </>}
      {!!missingStations.length && <Alert severity="warning" action={<Button onClick={() => setDraft({ ...current, stationIds: current.stationIds.filter(id => !missingStations.includes(id)) })}>{t('Bağlantıları kaldır')}</Button>}>
        {t('{n} istasyon artık etkin değil. Kaydetmeden önce bu bağlantıları kaldırın.', { n: missingStations.length })}
      </Alert>}
      {!!hidden.length && <Alert severity="info">{t('Bu şubede listelenmeyen {n} cihaz bağlantısı korunacak.', { n: hidden.length })}</Alert>}
      {problem && <Alert severity="warning">{problem}</Alert>}
      {draft && !current.stationIds.length && !current.printerIds.length && <Alert severity="warning">{t('Kaydettiğinizde bu seçim için doğrudan yönlendirme kaldırılacak.')}</Alert>}
      <Button disabled={save.busy || !!missingStations.length || !draft || !!problem} onClick={() => save.run(a => a.put('/pos/routes', { businessId, [item ? 'items' : 'categories']: [{ ...current, [item ? 'menuItemId' : 'menuCategoryId']: id }] }))}>{t('Yönlendirmeyi kaydet')}</Button>
    </>}
    {save.feedback}
  </Section>;
}
