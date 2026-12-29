import { Alert, Box, Button, Stack, TextField } from '@mui/material';
import { useEffect, useLayoutEffect, useState } from 'react';
import { ApiError } from '../../../api/client';
import { NoteKeyboard } from '../NoteKeyboard';
import { useLanguage } from '../terminalLanguage';
import type { PosApi } from '../posApi';
import type { State } from './types';

type Props = {
  state: State; api: PosApi; memberId: string; disabled: boolean;
  run(work: () => Promise<unknown>): Promise<void>; refresh(): Promise<State>;
  currentCashier(): boolean; notice(text: string): void;
};

export function ReopenDay({ state, api, disabled, run, refresh, currentCashier, memberId, notice }: Props) {
  const { t } = useLanguage();
  const [editing, edit] = useState(false);
  const [reason, write] = useState('');
  const [manager, select] = useState('');
  const [pin, enter] = useState('');
  const [stale, block] = useState<State>();
  // Yenileme başarısız olsa bile önceki onay yeni denemeye taşınmaz.
  useLayoutEffect(() => { enter(''); }, [disabled, state]);
  useEffect(() => {
    const clearPin = () => enter('');
    const onVisibility = () => { if (document.hidden) clearPin(); };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', clearPin);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', clearPin);
    };
  }, []);
  const spec = state.dayReopen;
  if (!spec || !state.closed || state.session || spec.day !== state.day || spec.part !== state.part ||
    !Number.isSafeInteger(spec.part) || spec.part < 1 || typeof spec.needsApproval !== 'boolean' ||
    !Array.isArray(spec.approvers)) return null;
  const { day, part, needsApproval } = spec;
  const people = spec.approvers.filter(a => a.membershipId && a.membershipId !== memberId && a.name?.trim());
  if (needsApproval && !people.length) return null;
  const valid = !disabled && !!reason.trim() && reason.length <= 300 && (!needsApproval ||
    (people.some(p => p.membershipId === manager) && /^\d{4,6}$/.test(pin)));
  const cancel = () => { write(''); enter(''); select(''); edit(false); };
  const verify = async () => {
    const fresh = await refresh();
    block(undefined);
    return fresh;
  };
  const submit = async () => {
    if (!valid || !currentCashier()) return;
    const approval = needsApproval ? { membershipId: manager, pin } : undefined;
    enter('');
    let result: { day: string; part: number };
    try {
      result = await api.drawer.post('/day-end/reopen', { expected: { day, part }, reason: reason.trim(), ...(approval && { approval }) });
    } catch (e) {
      if (!currentCashier()) return;
      if (e instanceof ApiError && (e.status === 403 || e.status === 422)) throw e;
      // Yanıt kaybolduğunda yeniden POST gönderme. Sunucunun güncel bölümünü oku.
      cancel();
      block(state);
      await verify().catch(() => undefined);
      if (e instanceof ApiError && e.code === 'DAY_CHANGED') throw new Error(t('Kapanış bilgileri değişti. Yeniden kontrol edin.', 'Closing details changed. Check again.'));
      throw new Error(t('Sonuç doğrulanamadı. İş gününü kontrol edin.', 'Result unknown. Check the business day.'));
    }
    if (!currentCashier()) return;
    cancel();
    block(state);
    const fresh = await verify();
    if (!currentCashier()) return;
    if (result?.day !== day || result.part !== part + 1 || fresh.day !== day || fresh.closed || fresh.part !== result.part)
      throw new Error(t('Kapanış bilgileri değişti. Yeniden kontrol edin.', 'Closing details changed. Check again.'));
    notice(t('Yeniden açıldı', 'Reopened'));
  };
  if (stale === state) return <Alert severity="warning">{t('Liste yenilenemedi. Yenile düğmesine basın.', 'List update failed. Tap Refresh.')}</Alert>;
  if (!editing) return <Button disabled={disabled} variant="outlined" onClick={() => edit(true)}>
    {t('İş gününü yeniden aç', 'Reopen business day')}
  </Button>;
  return <Stack spacing={1.5}>
    <Alert severity="warning">{day} · #{part} · {t('Önceki kapanış saklanır. Gün sonunda yeniden sayım gerekir.', 'The previous closing is kept. Count again at day end.')}</Alert>
    <NoteKeyboard label={t('Neden','Reason')} value={reason} onChange={write} maxLength={300}>
      <TextField label={t('Neden','Reason')} value={reason} onChange={e => write(e.target.value)} slotProps={{ htmlInput: { maxLength: 300 } }}/>
    </NoteKeyboard>
    {needsApproval && <>
      <Box role="group" aria-label={t('Onaylayan','Approver')} sx={{ display: 'flex', flexWrap: 'wrap', gap: 1 }}>
        {people.map(p => <Button key={p.membershipId} aria-pressed={manager === p.membershipId}
          variant={manager === p.membershipId ? 'contained' : 'outlined'}
          onClick={() => { enter(''); select(p.membershipId); }}>{p.name}</Button>)}
      </Box>
      {manager && <>
        <TextField label={t('Yönetici PIN','Manager PIN')} type="password" autoComplete="off" value={pin}
          slotProps={{ htmlInput: { inputMode: 'none', maxLength: 6 } }}
          onChange={e => enter(e.target.value.replace(/\D/g, '').slice(0, 6))}/>
        <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 1, maxWidth: 360 }}>
          {'123456789'.split('').concat('0').map(n => <Button key={n} variant="outlined" sx={{ minHeight: 48 }}
            onClick={() => enter(v => (v + n).slice(0, 6))}>{n}</Button>)}
          <Button sx={{ gridColumn: 'span 2' }} aria-label={t('Son rakamı sil','Delete last digit')} onClick={() => enter(v => v.slice(0,-1))}>⌫</Button>
        </Box>
      </>}
    </>}
    <Button variant="contained" disabled={!valid} onClick={() => run(submit)}>{t('Yeniden açmayı onayla', 'Confirm reopening')}</Button>
    <Button onClick={cancel}>{t('Vazgeç','Cancel')}</Button>
  </Stack>;
}
