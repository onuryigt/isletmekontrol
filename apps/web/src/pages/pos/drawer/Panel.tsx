import { paymentCurrency } from './types';
import { MixedCurrencyNotice } from '../../../components/MixedCurrencyNotice';
import { Alert, Box, Button, Card, Chip, MenuItem, Stack, TextField, Typography } from '@mui/material';
import { t } from '../../../i18n';
import { countMoney } from './countMoney';
import { NoteKeyboard } from '../NoteKeyboard';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { ErrorAlert, Loading, PageHeader, errorText } from '../../../components/common';
import { saveBlob } from '../../../lib/download';
import { fmtMoney } from '../../../lib/format';
import { canAny } from '../../../lib/permissions';
import { CLOSING_READERS } from '../../../lib/finance';
import { useAccess, useSession } from '../../../lib/session';
import { OpenList, Report, Result, wrap } from './Report';
import { DrawerHistory } from './DrawerHistory';
import { Issue, localInput, Panel, Pulse, Rules, Stats } from './types';

const path = '/pos-admin/drawers';
const title: Record<string,string> = { SUBMITTED: 'Onay bekliyor', APPROVED: 'Onaylandı', REOPENED: 'Yeniden açıldı', DRAFT: 'Taslak' };
function usePulse(branchId?: string) {
  const { api, accountId } = useSession();
  return useQuery({ queryKey: ['pos-kasa',accountId,branchId], enabled: !!accountId, refetchInterval: 60000,
    queryFn: () => api.get<Pulse[]>(path + (branchId ? '?branchId=' + branchId : '')) });
}

export function PulseCard({ item }: { item: Pulse }) {
  const [show, setShow] = useState(false);
  const openCurrency = item.openCurrency ?? item.currency ?? '';
  const mixed = item.currency === null || (item.currencies?.length ?? 0) > 1;
  return <Card variant="outlined" sx={{ p: 2 }}>
    <Stack spacing={1}>
      <Box sx={wrap}>
        <Typography variant="h6">{item.name} · {item.day}</Typography>
        {item.openTables != null && <Chip label={item.openTables + ' açık masa'}/>}
        <Button onClick={() => setShow(!show)}>{item.open.length} açık adisyon · {fmtMoney(item.total, openCurrency)} ›</Button>
        <Chip label={'Ödenmemiş ' + fmtMoney(item.unpaid, openCurrency)}/>
        {item.open.length > 0 && <span>En uzun açık · {item.open[0].name} · {localInput(item.open[0].openedAt,item.timezone).replace('T',' ')}</span>}
        <Button href={'/panel/satis-ekrani/kasa?sube=' + item.branchId}>Kasa özeti</Button>
      </Box>
      {(show || !item.open.length) && <OpenList rows={item.open} currency={openCurrency}/>}
      {item.alerts.includes('POS_TILL_OPEN') && <Alert severity="warning">
        {item.tills?.some(till => till.overdue) ? t('Kasa önceki iş gününden açık kaldı.') : t('Kasa açık kalma süresini aştı.')}
        {item.tills?.filter(till => till.open).map(till => <div key={till.id}>{till.name} · {till.cashier}</div>)}
      </Alert>}
      {item.alerts.includes('POS_LONG_OPEN') && <Alert severity="warning">{item.staleMinutes} dakikayı aşan açık adisyon var.</Alert>}
      {item.alerts.includes('POS_TREAT_RATE') && <Alert severity="warning">İkram oranı %{item.ratio.toFixed(1)} · Son dört hafta %{item.past.toFixed(1)}</Alert>}
      {item.alerts.includes('POS_NO_SALE') && <Alert severity="warning">Satışsız çekmece açılışı · {item.noSale}</Alert>}
      <Box sx={wrap}>
        {mixed ? <>
          <MixedCurrencyNotice compact currencies={item.currencies}/>
          {item.currencyTotals?.map(row => <Chip variant="outlined" key={row.currency} label={row.currency + ' · ' + fmtMoney(row.total, row.currency)}/>)}
        </> : item.channels.map(c => <Chip variant="outlined" key={c.name} label={c.name + (c.percent == null ? '' : ' · %' + c.percent) + ' · ' + (c.total == null ? '–' : fmtMoney(c.total, item.currency ?? ''))}/>)}
        {item.untracked != null && <Chip label={'Takipsiz ürün · ' + item.untracked}/>}
        <Button href="/panel/stok/satis-dusumu">Reçetesiz satış · {item.missing} ürün</Button>
        <Chip label={'Tutar uyuşmazlığı · ' + item.issues.length}/>
      </Box>
    </Stack>
  </Card>;
}

export function MissingRecipes({ branchId }: { branchId?: string }) {
  const q = usePulse(branchId);
  if (!q.data) return null;
  return <Button href="/panel/stok/satis-dusumu">Reçetesiz satış · {q.data.reduce((a, r) => a + r.missing, 0)} ürün</Button>;
}

export function DrawerPulse({ branchId }: { branchId?: string }) {
  const q = usePulse(branchId);
  return <Stack spacing={1} sx={{ mb: 2 }}>
    {q.error && <ErrorAlert error={q.error} onRetry={() => q.refetch()}/>}
    {q.data?.map(p => <PulseCard key={p.branchId} item={p}/>)}
  </Stack>;
}

function Issues({ rows, save, manage, currency }: { currency: string; rows: Issue[]; save(data: unknown): void; manage: boolean }) {
  const [filter, setFilter] = useState('');
  const [notes, setNotes] = useState<Record<string,string>>({});
  const types = ['İnceleme bekleyen','Fazla ödenmiş','Eksik ödenmiş','Uzlaştırılmış','Kalem uyuşmazlığı','Ödeme uyuşmazlığı'];
  return <Stack spacing={1}>
    <TextField select data-tour="f-kasa-uyusmazlik" label="Tutar uyuşmazlıkları" value={filter} onChange={e => setFilter(e.target.value)}>
      <MenuItem value="">Tümü</MenuItem>{types.map(k => <MenuItem key={k} value={k}>{k}</MenuItem>)}
    </TextField>
    {rows.filter(r => !filter || [!r.note,r.diff>0,r.diff<0,!!r.note,r.types.includes('ITEMS'),r.types.includes('PAYMENTS')][types.indexOf(filter)]).map(r => <Box key={r.id} sx={wrap}>
      <b>{r.receipt}</b> · {r.types.map(t => t === 'ITEMS' ? 'Kalem' : 'Ödeme').join(' / ')} · {fmtMoney(r.diff, currency)}
      {r.note ? 'Uzlaştırıldı · ' + r.note : manage && <>
        <NoteKeyboard value={notes[r.id] ?? ''} onChange={value => setNotes(previous => ({ ...previous, [r.id]: value }))} label="Uzlaştırma notu" maxLength={300}>
          <TextField size="small" label="Uzlaştırma notu" value={notes[r.id] ?? ''} onChange={e => setNotes({ ...notes, [r.id]: e.target.value })}/>
        </NoteKeyboard>
        <Button disabled={!notes[r.id]?.trim()} onClick={() => save({ saleId: r.id, note: notes[r.id] })}>Uzlaştır</Button>
      </>}
    </Box>)}
    {!rows.length && <Typography>Tutarı tutmayan fiş yok.</Typography>}
  </Stack>;
}

function Settings({ item, save }: { item: Pulse; save(rules: Rules): Promise<boolean> }) {
  const [r, set] = useState<Rules>(item.drawer ?? { noSaleLimit: 3, treatPoints: 5, deviation: 50, resetStock: false });
  const supported = item.openTooLong != null || item.drawer?.maxOpenHours !== undefined;
  const [edited, edit] = useState<string>();
  const hours = edited ?? String(item.drawer?.maxOpenHours ?? '');
  const invalid = supported && !!hours && (!/^\d+$/.test(hours) || Number(hours) < 1 || Number(hours) > 48);
  return <Box sx={wrap} data-tour="f-kasa-kurallar">
    {supported && <TextField label={t('Açık kasa uyarısı (saat)')} value={hours} inputProps={{ inputMode: 'numeric' }}
      error={invalid} helperText={t('1–48 saat. Boş bırakırsanız yalnızca iş günü bitince uyarı verilir.')}
      sx={{ width: '100%', maxWidth: 380 }} onChange={e => edit(e.target.value)}/>}
    {(['noSaleLimit','treatPoints','deviation'] as const).map((k,i) => <TextField key={k} type="number" label={['Satışsız açılış sınırı','İkram farkı (puan)','Dört haftadan sapma (%)'][i]}
      value={r[k]} onChange={e => set({ ...r, [k]: Number(e.target.value) })}/>)}
    <label><input type="checkbox" checked={r.resetStock} onChange={e => set({ ...r, resetStock: e.target.checked })}/>Z sonrası tükendi işaretlerini kaldır</label>
    <Button disabled={invalid} onClick={() => save({ ...(supported && edited !== undefined && { maxOpenHours: hours ? Number(hours) : null }),
      noSaleLimit: r.noSaleLimit, treatPoints: r.treatPoints, deviation: r.deviation, resetStock: r.resetStock }).then(ok => {
        if (ok) edit(current => current === edited ? undefined : current);
      })}>Kuralları kaydet</Button>
  </Box>;
}

export function paymentsCsv(stats: Stats) {
  const currency = paymentCurrency(stats);
  if (currency === null) throw new Error('Farklı para birimleri tek ödeme listesinde birleştirilemez.');
  const quote = (s: string | number) => '"' + String(s).replace(/^([\s]*[=+@-])/, "'$1").replaceAll('"','""') + '"';
  return [['Fiş','Personel','Zaman','Yöntem','Banka','Tutar (kuruş)','Bahşiş (kuruş)',...(currency ? ['Para birimi'] : [])],
    ...stats.payments.map(r => [r.ticket.number,r.takenByName,r.createdAt,r.name,r.bankName ?? '',r.amount,r.tip,...(currency ? [currency] : [])])]
    .map(row => row.map(quote).join(';')).join('\r\n');
}

export function ClosingLink({ branchId, businessDate }: { branchId: string; businessDate: string }) {
  const day = businessDate.slice(0, 10);
  return <Button href={'/panel/finans/kasa-kapanisi?' + new URLSearchParams({ sube: branchId, gun: day })}>
    Gün sonu beyanını aç · {day}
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
  const url = path + '/' + item?.branchId;
  const panel = useQuery({ queryKey: ['pos-kasa-ozet',accountId,url,params], enabled: !!item, queryFn: () => api.get<Panel>(url + params) });
  const data = panel.data;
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
    <PageHeader title="Kasa ve gün sonu" subtitle="Vardiyalar, kapanış farkları ve satış raporları"/>
    {q.error && <ErrorAlert error={q.error}/>}
    {error && <Alert severity="error">{error}</Alert>}
    {done && <Alert severity="success">Kaydedildi.</Alert>}
    {(q.isLoading || panel.isLoading) && <Loading/>}
    {q.data && !item && <Alert severity="info">Görülebilen şube yok.</Alert>}
    {item && <>
      <Box sx={wrap} data-tour="f-kasa-suzgec">
        <TextField select label="Şube" value={item.branchId} onChange={e => { setBranch(e.target.value); setFrom(''); setTo(''); setParams(''); }} sx={{ minWidth: 190 }}>
          {q.data?.map(r => <MenuItem key={r.branchId} value={r.branchId}>{r.name} · {r.issues.length} uyuşmazlık</MenuItem>)}
        </TextField>
        <TextField label="Başlangıç" type="datetime-local" InputLabelProps={{ shrink: true }} value={from || (data ? localInput(data.stats.from,data.stats.timezone) : '')} onChange={e => setFrom(e.target.value)}/>
        <TextField label="Bitiş" type="datetime-local" InputLabelProps={{ shrink: true }} value={to || (data ? localInput(data.stats.to,data.stats.timezone) : '')} onChange={e => setTo(e.target.value)}/>
        <Button variant="contained" onClick={() => setParams('?' + new URLSearchParams({ ...(from && { from }), ...(to && { to }) }))}>Filtrele</Button>
        <Button onClick={() => window.print()}>Yazdır / PDF</Button>
      </Box>
      <PulseCard key={item.branchId} item={item}/>
      {panel.error && <ErrorAlert error={panel.error}/>}
      {data && <>
        <Typography variant="h6" data-tour="f-kasa-z-kayitlar">Kasa açılışları ve Z kayıtları</Typography>
        {!data.sessions.length && <Alert severity="info">Bu aralıkta kasa açılmamış.</Alert>}
        {data.sessions.map(s => <Card key={s.id} variant="outlined" sx={{ p: 2 }}>
          <Typography>{localInput(s.openedAt,data.stats.timezone).replace('T',' ')} · {s.openedBy} · Açılış {fmtMoney(s.opening, data.stats.currency ?? '')} · {s.closedBy ?? 'Kasa açık'} · {title[s.status ?? '']}</Typography>
          {s.overdue && <Alert severity="warning">{t('Kasa önceki iş gününden açık kaldı.')}</Alert>}
          {s.spotCounts?.map(row => <Box key={row.id} sx={{ ...wrap, py: 1, overflowWrap: 'anywhere' }}>
            <Chip label={t('Ara sayım')}/>{localInput(row.createdAt, data.stats.timezone).replace('T', ' ')} · {row.actor}
            <b>{countMoney(row.cash, data.stats.currency ?? '')}</b>
            {row.expected != null && <span>{t('Beklenen nakit')} {countMoney(row.expected, data.stats.currency ?? '')}</span>}
            {row.diff != null && <span>{t('Fark')} {countMoney(row.diff, data.stats.currency ?? '')}</span>}
            {row.note && <span>{row.note}</span>}
          </Box>)}
          {s.snapshot?.receipts === 0 && <Chip label="Satış yapılmadı" />}
          {s.snapshot && canAny(access, CLOSING_READERS) && <ClosingLink branchId={item.branchId} businessDate={s.businessDate} />}
          {s.snapshot && <Result currency={data.stats.currency ?? ''} data={s.snapshot} retry={data.manage ? () => save('z',s.id) : undefined}/>}
        </Card>)}
        {canAny(access, CLOSING_READERS) && <Button href={'/panel/finans/kasa-kapanisi?sube=' + item.branchId + '&gun=' + data.stats.day}>Finans kapanışını aç</Button>}
        <DrawerHistory currency={data.stats.currency ?? ''} rows={data.timeline} tz={data.stats.timezone}/>
        <Issues currency={data.stats.currency ?? ''} rows={data.issues} manage={data.manage} save={v => save('resolve',v)}/>
        <Button disabled={paymentCurrency(data.stats) === null} onClick={() => saveBlob(new Blob(['\uFEFF',paymentsCsv(data.stats)], { type: 'text/csv;charset=utf-8' }), 'kasa-odemeleri.csv')}>Ödeme işlemlerini indir</Button>
        <Report key={JSON.stringify([accountId, item.branchId, params])} panel data={data.stats}/>
        {data.manage && <Settings key={item.branchId} item={item} save={v => save('rules',v)}/>}
      </>}
    </>}
  </Stack>;
}
