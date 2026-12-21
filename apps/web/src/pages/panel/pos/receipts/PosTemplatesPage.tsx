import { Button, Chip } from '@mui/material';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ErrorAlert } from '../../../../components/common';
import { POS6_PATHS } from '../../../pos/pos6Routes';
import { Check, KitchenPanel, Row, Section, date, useRead, useSave, type BranchProps } from '../KitchenPanel';
import { t as translate } from '../../../../i18n';

interface Template { id: string; name: string; branchName: string; isActive: boolean; createdAt: string }
interface Group { kind: string; label: string; templates: Template[]; builtinActive: boolean }
export function PosTemplatesPage() {
  return <KitchenPanel title={translate('Fiş şablonları')} subtitle={translate('Şubeye özel şablon varsa işletme şablonundan önce kullanılır.')}>{p => <Templates {...p} />}</KitchenPanel>;
}
function Templates({ businessId, branchId }: BranchProps) {
  const [local, setLocal] = useState(true);
  const q = useRead<{ kinds: Group[] }>('receipt-templates?businessId=' + businessId);
  const save = useSave();
  const navigate = useNavigate();
  const path = '/pos/receipt-templates';
  const create = (kind: string, fromTemplateId?: string) => save.run(async a => {
    const t = await a.post<Template>(path, { businessId, branchId: local ? branchId : null, kind, fromTemplateId });
    navigate(POS6_PATHS.templates + '/' + t.id);
  });
  return <>
    <Check label={translate('Yeni şablonlar yalnız seçili şubede kullanılsın')} value={local} onChange={setLocal} />
    <ErrorAlert error={q.error} />{save.feedback}
    {q.data?.kinds.map(g => <Section key={g.kind} tour="pos-sablon-tur" title={g.label}>
      <Row><Button variant="outlined" disabled={save.busy} onClick={() => create(g.kind)}>{translate('Yeni şablon')}</Button>
        {g.builtinActive && translate('İşletme varsayılanı etkin')}
      </Row>
      {g.templates.map(t => <Row key={t.id}>
        <strong>{t.name}</strong>{t.branchName || translate('Tüm şubeler')} · {date(t.createdAt)}
        {t.isActive ? <Chip color="success" label={translate('Aktif')} /> : <Button onClick={() => save.run(a => a.post(path + '/' + t.id + '/activate'))}>{translate('Etkinleştir')}</Button>}
        <Button component={Link} to={POS6_PATHS.templates + '/' + t.id}>{translate('Düzenle')}</Button>
        <Button onClick={() => create(g.kind, t.id)}>{translate('Kopyala')}</Button>
        <Button disabled={t.isActive} color="error" onClick={() => { if (window.confirm(translate('Şablon silinsin mi?'))) void save.run(a => a.delete(path + '/' + t.id)); }}>{translate('Sil')}</Button>
      </Row>)}
    </Section>)}
  </>;
}
