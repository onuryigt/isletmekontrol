import { useRef, useState } from 'react';
import { Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, Stack, TextField, Typography } from '@mui/material';
import { tx } from '../../../i18n';
import { errorText } from '../../../components/common';
import { NoteKeyboard } from '../NoteKeyboard';
import { useSharedLocale, useSharedText } from '../terminalLanguage';
import { countMoney } from './countMoney';
import { kurus, localTime, type SpotCount, type SpotKind, type SpotDecision } from './types';

const names = {
  CASH: [tx('Nakit'), 'Cash'], CARD: [tx('Kart'), 'Card'], MOBILE: [tx('Mobil ödeme'), 'Mobile payment'],
  MEAL_CARD: [tx('Yemek kartı'), 'Meal card'], ONLINE: [tx('Çevrim içi ödeme'), 'Online payment'], OTHER: [tx('Diğer'), 'Other'],
} as const;
export const extraKinds = (allowed?: SpotKind[]) =>
  (Object.keys(names) as SpotKind[]).filter(k => k !== 'CASH' && allowed?.includes(k));

export function spotAmounts(kinds: SpotKind[], values: Record<string,string>) {
  return kinds.flatMap(kind => {
    const raw = values['kind-' + kind];
    if (!raw) return [];
    const amount = /^-?\d+([,.]\d{0,2})?$/.test(raw) ? kurus(raw) : NaN;
    return [{ kind, amount: Math.abs(amount) <= 2_000_000_000 ? amount : NaN }];
  });
}

export function SpotInputs({ kinds, values, focus, select, change }: {
  kinds: SpotKind[]; values: Record<string,string>; focus: string;
  select(key: string): void; change(key: string, value: string): void;
}) {
  const t = useSharedText();
  if (!kinds.length) return null;
  return <>
    <Typography variant="body2">{t('Her türün toplamını girin. Saymadığınızı boş bırakın. İade fazlaysa eksi tutar girin.', 'Enter totals by type. Leave uncounted types blank. Use negative amounts for net refunds.')}</Typography>
    <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(160px,1fr))', gap: 1.5 }}>
      {kinds.map(k => {
        const key = 'kind-' + k;
        const [tr,en] = names[k];
        return <TextField key={k} label={t(tr,en)} value={values[key] ?? ''} inputProps={{ inputMode: 'decimal' }}
          onFocus={() => select(key)} focused={focus === key || undefined} onChange={e => change(key, e.target.value)}
          error={spotAmounts([k], values).some(c => !Number.isFinite(c.amount))}/>;
      })}
    </Box>
  </>;
}

export type SpotResult = { id: string; approval: NonNullable<SpotCount['approval']> };
type Props = {
  row: SpotCount; report: boolean; currency?: string; timezone: string;
  decide?: (body: { decision: SpotDecision; note?: string }) => Promise<SpotResult>;
};
export function SpotDetails({ row, report, currency, timezone, decide }: Props) {
  const t = useSharedText();
  const locale = useSharedLocale();
  const money = (n: number) => countMoney(n, currency);
  const [choice,setChoice] = useState<SpotDecision>();
  const [note,setNote] = useState('');
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const lock = useRef(false);
  const [saved, setSaved] = useState<SpotResult>();
  const approval = row.approval ?? (saved?.id === row.id ? saved.approval : undefined);
  const reject = choice === 'REJECTED';
  const valid = (!reject || !!note.trim()) && note.length <= 300;
  const submit = async () => {
    if (lock.current || !choice || !valid || !report || !decide || approval) return;
    lock.current = true;
    setBusy(true);
    try {
      const result = await decide({ decision: choice, ...(note.trim() && { note: note.trim() }) });
      setSaved(result);
      setChoice(undefined);
    } catch (e) { setError(errorText(e)); }
    finally { lock.current = false; setBusy(false); }
  };
  if (!approval && !row.counts?.length && !decide) return null;
  const lines = row.counts?.map(c => {
    if (c.kind === 'CASH' || !Object.hasOwn(names,c.kind) || (!report && c.counted == null)) return null;
    const [tr,en] = names[c.kind];
    return <Box key={c.kind} sx={{ display: 'flex', gap: 1.5, flexWrap: 'wrap', fontVariantNumeric: 'tabular-nums' }}>
      <b>{t(tr,en)}</b>
      <span>{c.counted == null ? t('Sayılmadı','Not counted') : money(c.counted)}</span>
      {report && c.expected != null && <span>{t('Beklenen','Expected')} {money(c.expected)}</span>}
      {report && c.diff != null && <span>{t('Fark','Difference')} {money(c.diff)}</span>}
    </Box>;
  });
  return <Stack spacing={1} sx={{ width: '100%', overflowWrap: 'anywhere' }}>
    {lines}
    {report && row.totalDiff != null && <b>{t('Sayılan türlerin farkı','Difference for counted types')} {money(row.totalDiff)}</b>}
    {approval ? <Typography>{approval.decision === 'APPROVED' ? t('Onaylandı','Approved') : t('Reddedildi','Rejected')} · {approval.byName} · {localTime(approval.at, timezone, locale)} {report && approval.note}</Typography>
      : report && decide && <>
        <Stack direction="row" spacing={1}>
          {(['APPROVED','REJECTED'] as const).map(d => <Button key={d} variant="outlined" sx={{ minHeight: 44 }} disabled={busy}
            onClick={() => { setNote(''); setError(''); setChoice(d); }}>
            {d === 'APPROVED' ? t('Sayımı onayla','Approve count') : t('Sayımı reddet','Reject count')}
          </Button>)}
        </Stack>
        {choice && <Dialog open onClose={() => { if (!busy) setChoice(undefined); }} fullWidth maxWidth="sm">
          <DialogTitle>{reject ? t('Sayımı reddet','Reject count') : t('Sayımı onayla','Approve count')}</DialogTitle>
          <DialogContent><Stack spacing={1.5} sx={{ pt: 1 }}>
            <b>{row.actor} · {localTime(row.createdAt, timezone, locale)} · {money(row.cash)}</b>
            {lines}
            {row.diff != null && <span>{t('Nakit farkı','Cash difference')} {money(row.diff)}</span>}
            {error && <Alert severity="error">{error}</Alert>}
            <NoteKeyboard value={note} onChange={setNote} maxLength={300} label={t('Karar notu','Decision note')}>
              <TextField label={reject ? t('Ret gerekçesi','Rejection reason') : t('Karar notu','Decision note')}
                required={reject} value={note} onChange={e => setNote(e.target.value)} inputProps={{ maxLength: 300 }}/>
            </NoteKeyboard>
          </Stack></DialogContent>
          <DialogActions>
            <Button disabled={busy} onClick={() => setChoice(undefined)}>{t('Vazgeç','Cancel')}</Button>
            <Button disabled={busy || !valid} variant="contained" onClick={() => void submit()}>{t('Kararı kaydet','Save decision')}</Button>
          </DialogActions>
        </Dialog>}
      </>}
  </Stack>;
}
