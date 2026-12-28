import { extraKinds, spotAmounts, SpotDetails, SpotInputs, type SpotResult } from './SpotKinds';
import { countCurrencies, CurrencyInputs, CurrencySummary } from './ForeignCount';
import { Alert, Box, Button, Checkbox, FormControlLabel, Stack, TextField, Typography } from '@mui/material';
import { useLayoutEffect, useRef, useState } from 'react';
import { ApiError } from '../../../api/client';
import { countMoney } from './countMoney';
import { NoteKeyboard } from '../NoteKeyboard';
import type { PosApi } from '../posApi';
import { beginSpot } from './pendingSpot';
import { useLanguage } from '../terminalLanguage';
import { CountPad, validCount } from './CountPad';
import { kurus, localInput, type SpotCount, type State } from './types';

export function allowsSpot(s: State): s is State & { session: NonNullable<State['session']> } {
  return !!s.session && !s.closed && Array.isArray(s.spotCounts) &&
    s.canSpotCount === true;
}

type Props = {
  state: State; memberId: string; api: PosApi; busy: boolean;
  run(work: () => Promise<void>): Promise<void>; refresh(): Promise<State>; sameShift(a: State, b: State): boolean;
};

export function SpotCountForm({ state, api, memberId, run, refresh, sameShift, busy }: Props) {
  const { t } = useLanguage();
  // Ön kontrol veya işlem numarası hazırlanırken ekran kapanırsa yeni kayıt başlatma.
  const active = useRef(false);
  useLayoutEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);
  const [values, setValues] = useState<Record<string, string>>({});
  const [focus, setFocus] = useState('cash');
  const [byUnits, setByUnits] = useState(false);
  const [note, setNote] = useState('');
  const [saved, setSaved] = useState<SpotCount>();
  const [replayed, setReplayed] = useState(false);
  const [stale, setStale] = useState(false);
  const money = (amount: number) => countMoney(amount, state.currency);
  const units = state.denominations;
  useLayoutEffect(() => {
    if (byUnits && !units.length) {
      setByUnits(false);
      setValues({});
      setFocus('cash');
    }
  }, [byUnits, units.length]);
  const fx = countCurrencies(state, values);
  const kinds = extraKinds(state.spotCountKinds);
  const counts = spotAmounts(kinds, values);
  const signed = focus.startsWith('kind-');
  const localUnits = byUnits && !focus.startsWith('fx-') && !signed;
  const field = signed || focus.startsWith('fx-') ? focus : byUnits ? (units.some(n => String(n) === focus) ? focus : String(units[0])) : 'cash';
  const coins = units.map(value => ({ value, count: Number(values[value] || 0) }));
  const raw = values.cash ?? '';
  const entered = byUnits ? units.some(value => !!values[value]) : !!raw;
  const cash = byUnits ? coins.reduce((n, c) => n + c.value * c.count, 0)
    : /^\d+([,.]\d{0,2})?$/.test(raw) ? kurus(raw) : NaN;
  const cashValid = entered && Number.isSafeInteger(cash) && cash >= 0 && cash <= 2_000_000_000 &&
    (!byUnits || units.every(value => validCount(values[value] ?? '')));
  const valid = cashValid && counts.every(c => Number.isFinite(c.amount)) && !!fx && note.length <= 300;
  const change = (key: string, value: string) => {
    setValues(old => ({ ...old, [key]: value }));
    setSaved(undefined);
  };
  const submit = () => run(async () => {
    if (!valid || !fx) return;
    const current = await refresh();
    if (!active.current || !sameShift(state, current) || !allowsSpot(current) || state.currency !== current.currency) return;
    if (kinds.join() !== extraKinds(current.spotCountKinds).join() || (byUnits && units.join() !== current.denominations.join())) {
      setValues({});
      throw new Error(t('Kasa oturumu değişti. Yeni sayım için tutarları tekrar girin.', 'Register session changed. Enter fresh amounts for this count.'));
    }
    const entry = { ...fx, ...(counts.length && { counts }), ...(byUnits ? { denominations: coins } : { cash }), ...(note.trim() && { note: note.trim() }) };
    const attempt = await beginSpot(api, JSON.stringify([
      current.id, current.session.id, current.session.cashierId, memberId,
    ]), JSON.stringify([current.day, current.currency, entry]));
    if (!active.current) return;
    const row = await api.drawer.post<SpotCount>('/drawers/' + current.id + '/spot-counts', {
      clientRequestId: attempt.id, sessionId: current.session.id, ...entry,
    }).catch(async error => {
      if (error instanceof ApiError && ['SPOT_COUNT_SESSION_CHANGED', 'DRAWER_REQUIRED', 'SPOT_COUNT_NOT_ALLOWED'].includes(error.code ?? '')) {
        attempt.finish();
        setNote(''); setValues({}); setSaved(undefined);
        try { await refresh(); } catch { setStale(true); }
      }
      throw error;
    });
    attempt.finish();
    if (!active.current) return;
    setReplayed(!!current.spotCounts?.some(count => count.id === row.id));
    setNote(''); setValues({}); setSaved(row);
    // Kaydın yanıtı alındı. Listenin yenilenememesi aynı kaydı bir daha göndermemeli.
    try { await refresh(); setStale(false); } catch { setStale(true); }
  });
  const input = (key: string, label: string) => <TextField key={key} size="small" label={label}
    value={values[key] ?? ''} onFocus={() => setFocus(key)} focused={field === key ? true : undefined}
    inputProps={{ inputMode: byUnits ? 'numeric' : 'decimal' }} onChange={e => change(key, e.target.value)}
    error={byUnits ? !validCount(values[key] || '') : entered && !cashValid}
    sx={{ '& input': { textAlign: 'right', fontVariantNumeric: 'tabular-nums' } }}/>;
  const history = [...(state.spotCounts ?? [])].reverse();
  return <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'minmax(0,1fr)', md: 'minmax(0,1fr) 236px' }, gap: 2 }}>
    <Stack spacing={1.5}>
      <Typography color="text.secondary">{t('Kasa açık kalır. Sayarken nakit ödeme almayın veya kasadan para çıkarmayın.', 'The register stays open. Do not take or remove cash during the count.')}</Typography>
      {saved && <Alert severity={replayed ? "warning" : "success"} role="status">
        {replayed ? <>
          {localInput(saved.createdAt, state.timezone).replace('T', ' ')} · {t('Önceki sayım doğrulandı. Yeni sayım için tutarı tekrar girin.', 'Previous count confirmed. Enter the amount again for a new count.')}
        </> : t('Ara sayım kaydedildi.', 'Spot count saved.')} {money(saved.cash)}
        <SpotDetails row={saved} report={state.canReport} currency={state.currency} timezone={state.timezone}/>
        <CurrencySummary rows={saved.foreign} report={state.canReport} currency={state.currency}/>
        {state.canReport && saved.expected != null && saved.diff != null && <>
          <div>{t('Beklenen nakit', 'Expected cash')} {money(saved.expected)} · {t('Fark', 'Difference')} {money(saved.diff)}</div>
          {!!saved.courierOutside && <div>{t('Kuryedeki nakit', 'Cash with couriers')} {money(saved.courierOutside)}</div>}
        </>}
      </Alert>}
      {stale && <Alert severity="warning">{t('Liste yenilenemedi.', 'Could not refresh the list.')}</Alert>}
      {!!units.length && <FormControlLabel control={<Checkbox checked={byUnits} onChange={e => {
        setByUnits(e.target.checked); setFocus(e.target.checked ? String(units[0]) : 'cash');
      }}/>} label={t('Küpür adediyle say', 'Count by denomination')}/>}
      {byUnits ? <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(120px,1fr))', gap: 1.5 }}>
        {units.map(value => input(String(value), money(value) + ' ' + t('× adet', '× units')))}
      </Box> : input('cash', t('Sayılan nakit', 'Counted cash'))}
      <SpotInputs kinds={kinds} values={values} focus={field} select={setFocus} change={change}/>
      <CurrencyInputs state={state} values={values} focus={field} select={setFocus} change={change}/>
      {entered && !valid && <Alert severity="error">{t('Sayım tutarını kontrol edin.', 'Check the counted amount.')}</Alert>}
      <NoteKeyboard value={note} onChange={setNote} label={t('Not (isteğe bağlı)', 'Optional note')} maxLength={300}>
        <TextField size="small" label={t('Not (isteğe bağlı)', 'Optional note')} value={note} inputProps={{ maxLength: 300 }} onChange={e => setNote(e.target.value)}/>
      </NoteKeyboard>
      <Button variant="contained" sx={{ minHeight: 48 }} disabled={!valid || busy} onClick={submit}>
        {t('Ara sayımı kaydet', 'Save spot count')}{valid && ' · ' + money(cash)}
      </Button>
    </Stack>
    <Stack spacing={0.75} sx={{ position: { md: 'sticky' }, top: 0, alignSelf: 'start' }}>
      {localUnits && <Typography aria-live="polite" color="text.secondary" align="center" sx={{ fontVariantNumeric: 'tabular-nums' }}>
        {money(Number(field))} × {values[field] || '—'}
      </Typography>}
      <CountPad whole={localUnits} signed={signed} value={values[field]} change={v => change(field, v)}/>
    </Stack>
    {!!history.length && <Stack sx={{ gridColumn: '1 / -1' }}>
      {history.map(row => <Box key={row.id} sx={{ display: 'flex', gap: 1, py: 1, flexWrap: 'wrap', borderTop: 1, borderColor: 'divider' }}>
        <span>{localInput(row.createdAt, state.timezone).replace('T',' ')}</span><span>{row.actor}</span>
        <b>{money(row.cash)}</b>
        <SpotDetails row={row} report={state.canReport} currency={state.currency} timezone={state.timezone}
          decide={state.canApprove && state.spotCountsToDecide?.includes(row.id) ? async body => {
            try { return await api.drawer.post<SpotResult>('/drawers/spot-counts/' + row.id + '/decision', body); }
            finally { try { await refresh(); setStale(false); } catch { setStale(true); } }
          } : undefined}/>
        <CurrencySummary rows={row.foreign} report={state.canReport} currency={state.currency}/>
        {state.canReport && row.diff != null && <span>{t('Fark','Difference')} {money(row.diff)}</span>}
      </Box>)}
    </Stack>}
  </Box>;
}
