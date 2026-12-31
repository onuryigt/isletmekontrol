import { SpotDetails, type SpotResult } from './SpotKinds';
import { paymentCurrency } from './types';
import { Alert, Box, Button, Card, Checkbox, Chip, FormControlLabel, MenuItem, Stack, TextField, Typography } from '@mui/material';
import { countMoney } from './countMoney';
import { NoteKeyboard } from '../NoteKeyboard';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { ErrorAlert, Loading, PageHeader, errorText } from '../../../components/common';
import { saveBlob } from '../../../lib/download';
import { t as translate, tx } from '../../../i18n';
import { fmtDate, fmtMoney } from '../../../lib/format';
import { canAny } from '../../../lib/permissions';
import { CLOSING_READERS } from '../../../lib/finance';
import { useAccess, useSession } from '../../../lib/session';
import { DRAWERS_PATH as path, PulseCard, usePulse } from './DrawerPulse';
import { Report, Result, wrap } from './Report';
import { OpeningDifference } from './CountSummary';
import { ReopenedDays } from './ReopenedDays';
import { DrawerHistory } from './DrawerHistory';
import { TillWhyButton, TillWhyFromLink } from '../../panel/pos/cash/TillWhy';
import { TillsSection } from '../../panel/pos/TillsSection';
import { Issue, localInput, localTime, Panel, Pulse, Rules, Stats } from './types';

const statusTitle: Record<string,string> = { SUBMITTED: tx('Onay bekliyor'), APPROVED: tx('Onaylandı'), REOPENED: tx('Yeniden açıldı'), DRAFT: tx('Taslak') };
function Issues({ rows, save, manage, currency }: { currency: string; rows: Issue[]; save(data: unknown): void; manage: boolean }) {
  const [filter, setFilter] = useState('');
  const [notes, setNotes] = useState<Record<string,string>>({});
  const types: string[] = [tx('İnceleme bekleyen'),tx('Fazla ödenmiş'),tx('Eksik ödenmiş'),tx('Uzlaştırılmış'),tx('Kalem uyuşmazlığı'),tx('Ödeme uyuşmazlığı')];
  return <Stack spacing={1}>
    <TextField select data-tour="f-kasa-uyusmazlik" label={translate('Tutar uyuşmazlıkları')} value={filter} onChange={e => setFilter(e.target.value)}>
      <MenuItem value="">{translate('Tümü')}</MenuItem>{types.map(k => <MenuItem key={k} value={k}>{translate(k)}</MenuItem>)}
    </TextField>
    {rows.filter(r => !filter || [!r.note,r.diff>0,r.diff<0,!!r.note,r.types.includes('ITEMS'),r.types.includes('PAYMENTS')][types.indexOf(filter)]).map(r => <Box key={r.id} sx={wrap}>
      <b>{r.receipt}</b> · {r.types.map(t => t === 'ITEMS' ? translate('Kalem') : translate('Ödeme')).join(' / ')} · {fmtMoney(r.diff, currency)}
      {r.note ? translate('Uzlaştırıldı') + ' · ' + r.note : manage && <>
        <NoteKeyboard value={notes[r.id] ?? ''} onChange={value => setNotes(previous => ({ ...previous, [r.id]: value }))} label={translate('Uzlaştırma notu')} maxLength={300}>
          <TextField size="small" label={translate('Uzlaştırma notu')} value={notes[r.id] ?? ''} onChange={e => setNotes({ ...notes, [r.id]: e.target.value })}/>
        </NoteKeyboard>
        <Button disabled={!notes[r.id]?.trim()} onClick={() => save({ saleId: r.id, note: notes[r.id] })}>{translate('Uzlaştır')}</Button>
      </>}
    </Box>)}
    {!rows.length && <Typography>{translate('Tutarı tutmayan fiş yok.')}</Typography>}
  </Stack>;
}

const field = { width: { xs: '100%', sm: 220 } };
function Settings({ item, save }: { item: Pulse; save(rules: Rules): Promise<boolean> }) {
  const [r, set] = useState<Rules>(item.drawer ?? { noSaleLimit: 3, treatPoints: 5, deviation: 50, resetStock: false });
  const supported = item.openTooLong != null || item.drawer?.maxOpenHours !== undefined;
  const [edited, edit] = useState<string>();
  const hours = edited ?? String(item.drawer?.maxOpenHours ?? '');
  const invalid = supported && !!hours && (!/^\d+$/.test(hours) || Number(hours) < 1 || Number(hours) > 48);
  return <Card variant="outlined" component="section" aria-label={translate('Uyarı sınırları')} sx={{ ...wrap, p: 2, gap: 2 }}>
    {supported && <TextField label={translate('Açık kasa uyarısı (saat)')} value={hours} inputProps={{ inputMode: 'numeric' }}
      error={invalid} helperText={translate('1–48 saat. Boş bırakırsanız yalnızca iş günü bitince uyarı verilir.')}
      sx={{ width: '100%', maxWidth: { sm: 380 } }} onChange={e => edit(e.target.value)}/>}
    {(['noSaleLimit','treatPoints','deviation'] as const).map((k,i) => <TextField key={k} type="number" label={[translate('Satışsız açılış sınırı'),translate('İkram farkı (puan)'),translate('Dört haftadan sapma (%)')][i]}
      sx={field} value={r[k]} onChange={e => set({ ...r, [k]: Number(e.target.value) })}/>)}
    <FormControlLabel control={<Checkbox checked={r.resetStock} onChange={e => set({ ...r, resetStock: e.target.checked })}/>} label={translate('Z sonrası tükendi işaretlerini kaldır')} sx={{ minHeight: 44 }}/>
    <Button disabled={invalid} onClick={() => save({ ...(supported && edited !== undefined && { maxOpenHours: hours ? Number(hours) : null }),
      noSaleLimit: r.noSaleLimit, treatPoints: r.treatPoints, deviation: r.deviation, resetStock: r.resetStock }).then(ok => {
        if (ok) edit(current => current === edited ? undefined : current);
      })}>{translate('Kuralları kaydet')}</Button>
  </Card>;
}

export function paymentsCsv(stats: Stats) {
  const currency = paymentCurrency(stats);
  if (currency === null) throw new Error(translate('Farklı para birimleri tek ödeme listesinde birleştirilemez.'));
  const quote = (s: string | number) => '"' + String(s).replace(/^([\s]*[=+@-])/, "'$1").replaceAll('"','""') + '"';
  return [[translate('Fiş'),translate('Personel'),translate('Zaman'),translate('Yöntem'),translate('Banka'),translate('Tutar (kuruş)'),translate('Bahşiş (kuruş)'),...(currency ? [translate('Para birimi')] : [])],
    ...stats.payments.map(r => [r.ticket.number,r.takenByName,r.createdAt,r.name,r.bankName ?? '',r.amount,r.tip,...(currency ? [currency] : [])])]
    .map(row => row.map(quote).join(';')).join('\r\n');
}

export function ClosingLink({ branchId, businessDate }: { branchId: string; businessDate: string }) {
  const day = businessDate.slice(0, 10);
  return <Button href={'/panel/finans/kasa-kapanisi?' + new URLSearchParams({ sube: branchId, gun: day })}>
    {translate('Gün sonu beyanını aç')} · {fmtDate(day)}
  </Button>;
}

export default function DrawerPanel() {
  const { data: access } = useAccess();
  const q = usePulse();
  const { api, accountId } = useSession();
  const [branch, setBranch] = useState(new URLSearchParams(location.search).get('sube'));
  const item = q.data?.find(p => p.branchId === branch) ?? q.data?.[0];
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [params, setParams] = useState('');
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);
  const [limits, setLimits] = useState(false);
  const url = path + '/' + item?.branchId;
  const panel = useQuery({ queryKey: ['pos-kasa-ozet',accountId,url,params], enabled: !!item, queryFn: () => api.get<Panel>(url + params) });
  const data = panel.data;
  // Tek kasalı şubede kasa adı yazılmaz; kaldırılmış kasanın eski kaydı varsa adlar yine gösterilir.
  const manyTills = (item?.tills?.length ?? 0) > 1 || new Set(data?.sessions.map(s => s.drawerName)).size > 1;
  const save = async (kind: string, body: unknown) => {
    setError(''); setDone(false);
    try {
      if (kind === 'rules') await api.put(url + '/rules', body);
      else if (kind === 'resolve') await api.post(url + '/resolve', body);
      else await api.post(url + '/sessions/' + body + '/z', {});
      await Promise.all([q.refetch(), panel.refetch()]); setDone(kind !== 'z');
      return true;
    } catch (e) { setError(errorText(e)); return false; }
  };
  return <Stack spacing={2}>
    <PageHeader title={translate('Kasa ve gün sonu')} subtitle={translate('Vardiyalar, kapanış farkları ve satış raporları')}/>
    {q.error && <ErrorAlert error={q.error}/>}
    {error && <Alert severity="error">{error}</Alert>}
    {done && <Alert severity="success">{translate('Kaydedildi.')}</Alert>}
    {(q.isLoading || panel.isLoading) && <Loading/>}
    {q.data && !item && <Alert severity="info">{translate('Görülebilen şube yok.')}</Alert>}
    {item && <>
      <Box sx={{ ...wrap, gap: 1.5 }} data-tour="f-kasa-suzgec">
        <TextField select label={translate('Şube')} value={item.branchId} onChange={e => { setBranch(e.target.value); setFrom(''); setTo(''); setParams(''); }} sx={{ width: { xs: '100%', sm: 260 } }}>
          {q.data?.map(r => <MenuItem key={r.branchId} value={r.branchId}>{r.name} · {translate('{n} uyuşmazlık', { n: r.issues.length })}</MenuItem>)}
        </TextField>
        <TextField label={translate('Başlangıç')} type="datetime-local" sx={field} InputLabelProps={{ shrink: true }} value={from || (data ? localInput(data.stats.from,data.stats.timezone) : '')} onChange={e => setFrom(e.target.value)}/>
        <TextField label={translate('Bitiş')} type="datetime-local" sx={field} InputLabelProps={{ shrink: true }} value={to || (data ? localInput(data.stats.to,data.stats.timezone) : '')} onChange={e => setTo(e.target.value)}/>
        <Button variant="contained" onClick={() => setParams('?' + new URLSearchParams({ ...(from && { from }), ...(to && { to }) }))}>{translate('Filtrele')}</Button>
        <Button onClick={() => window.print()}>{translate('Yazdır / PDF')}</Button>
        {data?.manage && <Button data-tour="f-kasa-kurallar" aria-expanded={limits} onClick={() => setLimits(!limits)}>{translate('Uyarı sınırları')}</Button>}
      </Box>
      {data?.manage && limits && <Settings key={'sinir-' + item.branchId} item={item} save={v => save('rules',v)}/>}
      <PulseCard key={item.branchId} item={item}/>
      {data && <TillsSection key={'kasalar-' + item.branchId} branchId={item.branchId} canEdit={data.manage}/>}
      {panel.error && <ErrorAlert error={panel.error}/>}
      {data && <>
        <Typography variant="h6" data-tour="f-kasa-z-kayitlar">{translate('Kasa açılışları ve Z kayıtları')}</Typography>
        <TillWhyFromLink branchId={item.branchId} currency={data.stats.currency ?? ''} tz={data.stats.timezone}/>
        <ReopenedDays days={data.days} timezone={data.stats.timezone}/>
        {!data.sessions.length && <Alert severity="info">{translate('Bu aralıkta kasa açılmamış.')}</Alert>}
        {data.sessions.map(s => <Card key={s.id} variant="outlined" sx={{ p: 2 }}>
          <Typography>{s.drawerName && manyTills && <><b>{s.drawerName}</b> · </>}{localTime(s.openedAt,data.stats.timezone)} · {s.openedBy} · {translate('Açılış')} {fmtMoney(s.opening, data.stats.currency ?? '')} · {s.closedBy ?? translate('Kasa açık')} · {translate(statusTitle[s.status ?? ''] ?? '')}</Typography>
          <OpeningDifference row={s} currency={data.stats.currency ?? ''}/>
          {s.overdue && <Alert severity="warning">{translate('Kasa önceki iş gününden açık kaldı.')}</Alert>}
          {s.spotCounts?.map(row => <Box key={row.id} sx={{ ...wrap, py: 1, overflowWrap: 'anywhere' }}>
            <Chip label={translate('Ara sayım')}/>{localTime(row.createdAt, data.stats.timezone)} · {row.actor}
            <b>{countMoney(row.cash, data.stats.currency ?? '')}</b>
            {row.expected != null && <span>{translate('Beklenen nakit')} {countMoney(row.expected, data.stats.currency ?? '')}</span>}
            {row.diff != null && <span>{translate('Fark')} {countMoney(row.diff, data.stats.currency ?? '')}</span>}
            {row.note && <span>{row.note}</span>}
            <SpotDetails row={row} report={row.expected != null} currency={data.stats.currency ?? ''} timezone={data.stats.timezone}
              decide={data.spotCountsToDecide?.includes(row.id) ? async body => {
                try { return await api.post<SpotResult>(url + '/spot-counts/' + row.id + '/decision', body); }
                finally { await panel.refetch(); }
              } : undefined}/>
          </Box>)}
          {s.snapshot?.receipts === 0 && <Chip label={translate('Satış yapılmadı')} />}
          {s.snapshot && canAny(access, CLOSING_READERS) && <ClosingLink branchId={item.branchId} businessDate={s.businessDate} />}
          {s.snapshot && <TillWhyButton branchId={item.branchId} sessionId={s.id} currency={data.stats.currency ?? ''} tz={data.stats.timezone} diff={s.snapshot.diff}/>}
          {s.snapshot && <Result currency={data.stats.currency ?? ''} data={s.snapshot} retry={data.manage ? () => save('z',s.id) : undefined}/>}
        </Card>)}
        {canAny(access, CLOSING_READERS) && <Button href={'/panel/finans/kasa-kapanisi?sube=' + item.branchId + '&gun=' + data.stats.day}>{translate('Finans kapanışını aç')}</Button>}
        <DrawerHistory currency={data.stats.currency ?? ''} rows={data.timeline} tz={data.stats.timezone}/>
        <Issues currency={data.stats.currency ?? ''} rows={data.issues} manage={data.manage} save={v => save('resolve',v)}/>
        <Button disabled={paymentCurrency(data.stats) === null} onClick={() => saveBlob(new Blob(['\uFEFF',paymentsCsv(data.stats)], { type: 'text/csv;charset=utf-8' }), 'kasa-odemeleri.csv')}>{translate('Ödeme işlemlerini indir')}</Button>
        <Report key={JSON.stringify([accountId, item.branchId, params])} panel data={data.stats}/>
      </>}
    </>}
  </Stack>;
}
