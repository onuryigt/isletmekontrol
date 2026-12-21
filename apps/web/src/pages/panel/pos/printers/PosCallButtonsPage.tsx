import { Button, TextField } from '@mui/material';
import { useState } from 'react';
import { ErrorAlert } from '../../../../components/common';
import { usePosFloorPlan } from '../../../../lib/posPanel';
import { Check, KitchenPanel, Pick, Row, Section, callKinds, date, names, useRead, useSave, type BranchProps } from '../KitchenPanel';
import { t } from '../../../../i18n';
import { translatedOptions } from '../richText';

interface Bell { id: string; code: string; kind: string; label: string; tableId: string; tableName: string; archived: boolean; lastPressedAt: string }
export function PosCallButtonsPage() {
  return <KitchenPanel title={t('Garson zilleri')}>{p => <Bells {...p} />}</KitchenPanel>;
}
const blank = { code: '', kind: 'WAITER', label: '', tableId: '' };
function Bells({ branchId }: BranchProps) {
  const [archive, toggle] = useState(false);
  const [draft, set] = useState(blank);
  const [id, edit] = useState('');
  const q = useRead<{ buttons: Bell[] }>('call-buttons?branchId=' + branchId + '&archived=' + archive);
  const floor = usePosFloorPlan(branchId);
  const save = useSave();
  return <>
    <Section title={t('Kablosuz düğme')} tour="g-garson-zil-dugme">
      <Row>
        <TextField size="small" label={t('Düğme kodu')} disabled={!!id} value={draft.code} onChange={e => set({ ...draft, code: e.target.value })} />
        <TextField size="small" label={t('Ad')} value={draft.label} onChange={e => set({ ...draft, label: e.target.value })} />
        <Pick label={t('Masa')} options={names(floor.data?.areas.flatMap(a => a.tables))} value={draft.tableId} onChange={tableId => set({ ...draft, tableId })} />
        <Pick label={t('İstek')} options={translatedOptions(callKinds, t)} value={draft.kind} onChange={kind => set({ ...draft, kind })} />
        <Button variant="contained" disabled={save.busy || !draft.code || !draft.tableId} onClick={() => save.run(async a => {
          const { code, ...rest } = draft;
          if (id) await a.patch('/pos/call-buttons/' + id, rest);
          else await a.post('/pos/call-buttons', { branchId, code, ...rest });
          set(blank); edit('');
        })}>{t('Kaydet')}</Button>
        {id && <Button onClick={() => { set(blank); edit(''); }}>{t('Vazgeç')}</Button>}
      </Row>
      {save.feedback}<ErrorAlert error={q.error || floor.error} />
    </Section>
    <Section title={t('Masa bağlantıları')} tour="g-garson-zil-masalar">
      <Check label={t('Arşivi göster')} value={archive} onChange={toggle} />
      {q.data?.buttons.map(b => <Row key={b.id}>
        <strong>{b.tableName} · {b.code}</strong>{b.label} · {t(callKinds[b.kind])} · {t('Son basış {tarih}', { tarih: date(b.lastPressedAt) })}
        <Button onClick={() => { edit(b.id); set({ code: b.code, kind: b.kind, label: b.label ?? '', tableId: b.tableId }); }}>{t('Düzenle')}</Button>
        <Button onClick={() => save.run(a => a.patch('/pos/call-buttons/' + b.id, { archived: !b.archived }))}>{b.archived ? t('Geri al|arşiv') : t('Arşivle')}</Button>
      </Row>)}
    </Section>
  </>;
}
