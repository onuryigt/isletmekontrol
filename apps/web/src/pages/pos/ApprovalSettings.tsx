import { Alert, Button, Checkbox, FormControlLabel, MenuItem, Stack, TextField, Typography } from '@mui/material';
import { useEffect, useState } from 'react';
import type { RoleLimitValues } from '../../lib/posOps';
import { fmtMoney } from '../../lib/format';
import { errorText } from '../../components/common';
import { useSession } from '../../lib/session';
import { actions } from './approvals';
import type { ApprovalAction } from '../../lib/posTicketOps';

interface Choice { id: string; name: string }
interface Policy {
  people: { membershipId: string; terminalId?: string }[]; roles: string[]; minutes: number; timeout: string;
  rules: { action: ApprovalAction; enabled: boolean; threshold: number }[];
}
interface Settings {
  limits: (RoleLimitValues & { role: { name: string } })[];
  people: (Choice & { scope: string; roleId: string })[]; roles: Choice[]; terminals: Choice[]; settings: Policy; recent: { type: string; amount: number }[];
}
const commands = { TREAT: 'TREAT', LINE_VOID: 'VOID_LINE', WASTE: 'WASTE_LINE', TICKET_CANCEL: 'CANCEL_TICKET', PRICE_DROP: 'PRICE_OVERRIDE', DISCOUNT: 'DISCOUNT', PAYMENT_DELETE: 'PAYMENT_VOID', REFUND: 'REFUND', PAYMENT_EDIT: 'PAYMENT_EDIT', REOPEN: 'REOPEN' };

export function ApprovalSettings({ branchId }: { branchId: string }) {
  const { api } = useSession();
  const path = '/pos/approvals/settings/' + branchId;
  const [data, setData] = useState<Settings>();
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    let active = true;
    api.get<Settings>(path).then(d => active && setData(d), e => active && setError(errorText(e)));
    return () => { active = false; };
  }, [api, path]);
  if (!data) return <Typography>{error || 'Ayarlar yükleniyor…'}</Typography>;
  const p = data.settings;
  const update = (change: Partial<Policy>) => { setSaved(false); setData({ ...data, settings: { ...p, ...change } }); };
  const center = data.people.filter(m => m.scope === 'ACCOUNT');
  const active = data.people.filter(m => p.roles.includes(m.roleId) || p.people.some(person => person.membershipId === m.id));
  const obsolete = p.people.filter(person => !data.people.some(m => m.id === person.membershipId) ||
    (person.terminalId && !data.terminals.some(t => t.id === person.terminalId)));
  const roles = p.roles.filter(id => data.roles.some(r => r.id === id));
  return <Stack spacing={1.5} sx={{ p: 2, border: 1, borderColor: 'divider', borderRadius: 2 }}>
    <Typography variant="h6">Şubede onay verebilenler</Typography>
    <Typography variant="body2">Rol veya kişi seçin. Rol üzerinden eklenenlere telefondan bildirim gider. Terminal seçimi o kişinin kanalını değiştirir.</Typography>
    {data.roles.map(r => <FormControlLabel key={r.id} label={r.name} control={<Checkbox checked={p.roles.includes(r.id)}
      onChange={(_, on) => update({ roles: on ? [...p.roles, r.id] : p.roles.filter(id => id !== r.id) })} />} />)}
    <Typography variant="body2">Seçilen {active.length} kişi · Genel merkez {active.filter(m => m.scope === 'ACCOUNT').length}</Typography>
    {(obsolete.length > 0 || roles.length < p.roles.length) && <Alert severity="warning" action={<Button onClick={() =>
      update({ roles, people: p.people.filter(person => !obsolete.includes(person)) })}>Temizle</Button>}>
      Kullanılamayan kişi, rol veya cihaz var. Temizleyip yeniden seçin.
    </Alert>}
    {center.length > 0 && <Button variant="outlined" onClick={() => update({ people: [...p.people,
      ...center.filter(m => !p.people.some(person => person.membershipId === m.id)).map(m => ({ membershipId: m.id }))] })}>
      Genel merkezden tümünü seç ({center.length})
    </Button>}
    {data.people.map(m => {
      const who = p.people.find(person => person.membershipId === m.id);
      return <TextField key={m.id} label={m.name} helperText={[m.scope === 'ACCOUNT' ? 'Genel merkez' : m.scope === 'BUSINESS' ? 'İşletme' : 'Şube',
        data.roles.find(r => r.id === m.roleId)?.name, p.roles.includes(m.roleId) && !who ? 'Rolden seçili' : ''].filter(Boolean).join(' · ')} select value={who ? who.terminalId || 'APP' : 'ROLE'} onChange={e => {
        const value = e.target.value;
        const people = p.people.filter(person => person.membershipId !== m.id);
        if (value !== 'ROLE') people.push({ membershipId: m.id, terminalId: value === 'APP' ? undefined : value });
        update({ people });
      }}><MenuItem value="ROLE">Rol seçimine göre</MenuItem><MenuItem value="APP">Telefon</MenuItem>
        {data.terminals.map(t => <MenuItem key={t.id} value={t.id}>{t.name}</MenuItem>)}</TextField>;
    })}
    <TextField type="number" inputProps={{ min: 1, max: 120 }} label="Karar süresi (dk)" value={p.minutes} onChange={e => update({ minutes: Number(e.target.value) })} />
    <TextField select label="Süre sonunda" value={p.timeout} onChange={e => update({ timeout: e.target.value })}>
      <MenuItem value="WAIT">SMS gönder ve bir süre daha beklet</MenuItem><MenuItem value="REJECT">Otomatik reddet</MenuItem>
    </TextField>
    <Typography variant="subtitle1">İşletmedeki rol limitleri</Typography>
    {!data.limits.length && <Typography variant="body2">Rol limiti tanımlanmamış.</Typography>}
    {data.limits.map(l => <Typography key={l.role.name} variant="body2"><b>{l.role.name}</b> · {[
      l.maxDiscountAmount != null && 'İndirim ' + fmtMoney(l.maxDiscountAmount),
      l.maxDiscountPercent != null && 'İndirim %' + l.maxDiscountPercent,
      l.maxPriceDropPercent != null && 'Fiyat düşürme %' + l.maxPriceDropPercent,
      l.maxTreatDaily != null && 'Günlük ikram ' + fmtMoney(l.maxTreatDaily),
      l.maxVoidCountDaily != null && 'Günlük iptal ' + l.maxVoidCountDaily + ' adet',
      l.maxVoidAmountDaily != null && 'Günlük iptal ' + fmtMoney(l.maxVoidAmountDaily),
    ].filter(Boolean).join(' · ') || 'Sınır yok'}</Typography>)}
    <Typography variant="subtitle1">Şube eşikleri</Typography>
    <Typography variant="body2">Buradaki seçim şubenin işlem kurallarından önce gelir. Devral seçeneği önce şube, ardından işletme kuralını kullanır.</Typography>
    {(Object.keys(commands) as (keyof typeof commands)[]).map(action => {
      const rule = p.rules.find(r => r.action === action);
      const others = p.rules.filter(r => r.action !== action);
      const count = data.recent.filter(e => e.type === commands[action] && e.amount >= (rule?.threshold ?? 0)).length;
      return <Stack key={action} spacing={1}>
        <TextField label={actions[action]} select value={!rule ? 'DEFAULT' : rule.enabled ? 'ON' : 'OFF'} onChange={e =>
          update({ rules: e.target.value === 'DEFAULT' ? others : [...others, { action, enabled: e.target.value === 'ON', threshold: rule?.threshold ?? 0 }] })}>
          <MenuItem value="DEFAULT">Devral</MenuItem><MenuItem value="ON">Açık</MenuItem><MenuItem value="OFF">Kapalı</MenuItem>
        </TextField>
        {rule?.enabled && <TextField type="number" label="Eşik (kuruş)" inputProps={{ min: 0 }} value={rule.threshold}
          helperText={'Son 30 günde eşiğe ulaşan ' + count + ' işlem'} onChange={e => update({ rules: [...others, { ...rule, threshold: Number(e.target.value) }] })} />}
      </Stack>;
    })}
    {error && <Alert severity="error">{error}</Alert>}{saved && <Alert severity="success">Şube ayarları kaydedildi.</Alert>}
    <Button variant="contained" onClick={() => {
      setError(''); setSaved(false);
      api.put<Settings>(path, p).then(d => { setData(d); setSaved(true); }, e => setError(errorText(e)));
    }}>Şube ayarlarını kaydet</Button>
  </Stack>;
}
