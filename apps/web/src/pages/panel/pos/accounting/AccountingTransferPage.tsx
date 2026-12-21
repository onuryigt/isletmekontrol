/**
 * Muhasebe programına aktarım (WEGS, Paraşüt, WeFact; şimdilik yalnız deneme
 * sağlayıcısı çalışır). Bağlantı ayarı, ödeme yöntemi → aktarım tipi → kasa/banka
 * hesabı eşlemesi, önizleme, elle aktarım ve aktarım günlüğü.
 */
import {
  Alert, Box, Button, Card, CardContent, Chip, FormControlLabel, List, ListItem, MenuItem, Stack, Switch, Table, TableBody, TableCell,
  TableHead, TableRow, TextField, Typography,
} from '@mui/material';
import { useEffect, useMemo, useState } from 'react';

import { fmtDateTime, fmtMoney } from '../../../../lib/format';
import { useNarrow } from '../common';
import { KitchenPanel, Section, useRead, useSave } from '../KitchenPanel';

export const PROVIDERS: Record<string, string> = { NONE: 'Kapalı', FAKE: 'Deneme sağlayıcısı', WEGS: 'WEGS', PARASUT: 'Paraşüt', WEFACT: 'WeFact' };
export const TYPES: Record<string, string> = {
  CASH: 'Nakit tahsilat', CARD: 'Kredi kartı tahsilat', TRANSFER: 'Havale / EFT', ACCOUNT: 'Cari hesaba', MEAL_CARD: 'Yemek kartı tahsilat', SKIP: 'Aktarılmaz',
};
const TARGETS: Record<string, string> = { KASA: 'Kasa hesabı', BANKA: 'Banka hesabı' };
const needsTarget = (type: string) => type !== 'ACCOUNT' && type !== 'SKIP';
const defaultTarget = (type: string) => (type === 'CASH' ? 'KASA' : 'BANKA');

type Rule = { methodKey: string; type: string; targetKind?: string | null; targetCode?: string | null; targetName?: string | null };
type Method = { key: string; name: string; kind: string };
type Settings = { provider: string; apiKeySaved: boolean; autoHourly: boolean; transferFrom: string; lastTestAt: string | null; lastTestOk: boolean | null; lastTestMessage: string | null; lastRunAt: string | null };
type RunRow = { id: string; trigger: string; provider: string; startedAt: string; finishedAt: string | null; total: number; sent: number; failed: number; message: string | null };
type TransferRow = { id: string; ticketNumber: number; seq: number; kind: string; status: string; provider: string; amount: number; externalRef: string | null; error: string | null; attempts: number; updatedAt: string };
export type View = {
  settings: Settings; methods: Method[]; mappings: Rule[]; missing: string[]; autoBlockers: string[]; runs: RunRow[]; transfers: TransferRow[];
  counts: Record<string, number>; liveDrivers: string[]; fakeAvailable: boolean; maxAutoAttempts: number;
};
type PreviewItem = { ticketId: string; ticketNumber: number; seq: number; kind: string; amount: number | null; error: string | null; attempts: number;
  items: { type: string; method: string; amount: number; targetKind: string | null; targetCode: string | null }[]; skipped: { method: string; amount: number }[] };

export function AccountingTransferPage() {
  return <KitchenPanel title="Muhasebe aktarımı" subtitle="Kapalı adisyonların tahsilatlarını muhasebe programınıza kasa ve banka hesabı eşlemesiyle aktarın.">
    {({ branchId }) => <Body branchId={branchId} />}
  </KitchenPanel>;
}

function Body({ branchId }: { branchId: string }) {
  const base = 'accounting/' + branchId;
  const q = useRead<View>(base);
  if (q.isPending) return <Typography role="status">Aktarım ayarları yükleniyor…</Typography>;
  if (q.isError || !q.data) return <Alert severity="error" action={<Button color="inherit" onClick={() => void q.refetch?.()}>Yeniden dene</Button>}>Aktarım ayarları alınamadı.</Alert>;
  const d = q.data;
  return <>
    <Alert severity="info">
      Gerçek WEGS, Paraşüt ve WeFact gönderimi henüz yok: bu programlar için sağlayıcı hesabı ve onayı gerekiyor.
      Şimdilik yalnız deneme sağlayıcısıyla aktarım çalışır; ayarlarınız ve eşlemeniz canlı bağlantı açıldığında aynen kullanılır.
    </Alert>
    <Connection base={base} d={d} />
    <Mapping base={base} d={d} />
    <Transfers base={base} d={d} />
  </>;
}

function Connection({ base, d }: { base: string; d: View }) {
  const save = useSave();
  const [provider, setProvider] = useState(d.settings.provider);
  const [apiKey, setApiKey] = useState('');
  const [from, setFrom] = useState(d.settings.transferFrom);
  useEffect(() => { setProvider(d.settings.provider); setFrom(d.settings.transferFrom); }, [d.settings.provider, d.settings.transferFrom]);
  const live = d.liveDrivers.includes(provider);
  const put = (body: object, ok: string) => save.run(api => api.put('/pos/' + base + '/settings', {
    provider, autoHourly: d.settings.autoHourly, transferFrom: from, ...(apiKey ? { apiKey } : {}), ...body,
  }), ok).then(r => { if (r) setApiKey(''); });
  const blockers = d.autoBlockers;
  return <Section title="Bağlantı" tour="g-muhasebe-baglanti">
    <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: 'repeat(auto-fit,minmax(min(100%,230px),1fr))' }}>
      <TextField select label="Muhasebe programı" value={provider} onChange={e => setProvider(e.target.value)}>
        {Object.entries(PROVIDERS).map(([k, v]) => <MenuItem key={k} value={k} disabled={k === 'FAKE' && !d.fakeAvailable}>{v}</MenuItem>)}
      </TextField>
      <TextField label="API anahtarı" type="password" autoComplete="off" value={apiKey} onChange={e => setApiKey(e.target.value)} disabled={provider === 'NONE'}
        helperText={d.settings.apiKeySaved ? 'Kayıtlı anahtar var; değiştirmek için yenisini yazın. Anahtar geri gösterilmez.' : 'Anahtar şifreli saklanır ve geri gösterilmez.'} />
      <TextField label="Bu günden itibaren aktar" type="date" value={from} onChange={e => setFrom(e.target.value)} InputLabelProps={{ shrink: true }}
        helperText="Daha önce kapanan adisyonlar aktarılmaz." />
    </Box>
    {provider !== 'NONE' && provider !== 'FAKE' && !live && <Alert severity="warning">
      {PROVIDERS[provider]} için canlı bağlantı yok. Anahtarınızı şimdiden kaydedebilirsiniz; ama bağlantı testi ve aktarım başarısız olur, hiçbir adisyon aktarılmış sayılmaz.
    </Alert>}
    <Stack direction="row" useFlexGap flexWrap="wrap" spacing={1} alignItems="center">
      <Button variant="contained" disabled={save.busy} onClick={() => void put({}, 'Bağlantı ayarı kaydedildi.')}>Kaydet</Button>
      {d.settings.apiKeySaved && <Button disabled={save.busy} onClick={() => void put({ clearKey: true, apiKey: undefined, autoHourly: false }, 'Anahtar silindi.')}>Anahtarı sil</Button>}
      <Button disabled={save.busy || d.settings.provider === 'NONE'} onClick={() => void save.run(api => api.post('/pos/' + base + '/test', {}), 'Bağlantı sınandı.')}>Bağlantıyı sına</Button>
      {d.settings.lastTestAt && <Chip size="small" color={d.settings.lastTestOk ? 'success' : 'error'}
        label={(d.settings.lastTestOk ? 'Bağlantı başarılı' : 'Bağlantı başarısız') + ' · ' + fmtDateTime(d.settings.lastTestAt)} />}
    </Stack>
    {d.settings.lastTestMessage && <Typography variant="body2" color={d.settings.lastTestOk ? 'text.secondary' : 'error'}>{d.settings.lastTestMessage}</Typography>}
    <FormControlLabel
      control={<Switch checked={d.settings.autoHourly} disabled={save.busy || (!d.settings.autoHourly && blockers.length > 0)}
        onChange={e => void put({ autoHourly: e.target.checked }, e.target.checked ? 'Saatlik aktarım açıldı.' : 'Saatlik aktarım kapatıldı.')} />}
      label="Kapalı adisyonları saatte bir aktar" />
    {!d.settings.autoHourly && blockers.length > 0 && <Alert severity="warning" aria-label="Otomatik aktarım engelleri">
      <Typography variant="body2" fontWeight={600}>Otomatik aktarım açılamaz:</Typography>
      <List dense disablePadding>{blockers.map(b => <ListItem key={b} disableGutters sx={{ display: 'list-item', ml: 2 }}>{b}</ListItem>)}</List>
    </Alert>}
    {save.feedback}
  </Section>;
}

function Mapping({ base, d }: { base: string; d: View }) {
  const narrow = useNarrow();
  const save = useSave();
  const initial = useMemo(() => Object.fromEntries(d.mappings.map(r => [r.methodKey, r])), [d.mappings]);
  const [rules, setRules] = useState<Record<string, Rule>>(initial);
  useEffect(() => setRules(initial), [initial]);
  const missing = d.methods.filter(m => {
    const r = rules[m.key];
    return !r || (needsTarget(r.type) && (!r.targetKind || !r.targetCode?.trim()));
  });
  const set = (key: string, patch: Partial<Rule>) => setRules(prev => {
    const cur = prev[key] ?? { methodKey: key, type: '' };
    const next = { ...cur, ...patch };
    if (patch.type) next.targetKind = needsTarget(patch.type) ? cur.targetKind ?? defaultTarget(patch.type) : null;
    return { ...prev, [key]: next };
  });
  const submit = () => save.run(api => api.put('/pos/' + base + '/mappings', {
    mappings: Object.values(rules).filter(r => r.type).map(r => needsTarget(r.type)
      ? { methodKey: r.methodKey, type: r.type, targetKind: r.targetKind, targetCode: r.targetCode?.trim() || null, targetName: r.targetName?.trim() || null }
      : { methodKey: r.methodKey, type: r.type }),
  }), 'Eşleme kaydedildi.');
  const fields = (m: Method) => {
    const r = rules[m.key];
    const type = r?.type ?? '';
    return <>
      <TextField select size="small" fullWidth label={'Aktarım tipi · ' + m.name} value={type} onChange={e => set(m.key, { type: e.target.value })}>
        <MenuItem value="" disabled>Seçin</MenuItem>
        {Object.entries(TYPES).map(([k, v]) => <MenuItem key={k} value={k}>{v}</MenuItem>)}
      </TextField>
      {needsTarget(type) ? <>
        <TextField select size="small" fullWidth label={'Hedef · ' + m.name} value={r?.targetKind ?? ''} onChange={e => set(m.key, { targetKind: e.target.value })}>
          {Object.entries(TARGETS).map(([k, v]) => <MenuItem key={k} value={k}>{v}</MenuItem>)}
        </TextField>
        <TextField size="small" fullWidth label={'Hesap kodu · ' + m.name} placeholder={r?.targetKind === 'KASA' ? '100.01' : '102.01'} value={r?.targetCode ?? ''}
          onChange={e => set(m.key, { targetCode: e.target.value })} inputProps={{ maxLength: 40 }} />
        <TextField size="small" fullWidth label={'Hesap adı · ' + m.name} value={r?.targetName ?? ''} onChange={e => set(m.key, { targetName: e.target.value })} inputProps={{ maxLength: 80 }} />
      </> : <Typography variant="body2" color="text.secondary">{type === 'ACCOUNT' ? 'Adisyonun carisine yazılır.' : type === 'SKIP' ? 'Muhasebeye gönderilmez.' : '—'}</Typography>}
    </>;
  };
  return <Section title="Ödeme yöntemi eşlemesi" tour="g-muhasebe-esleme">
    <Typography variant="body2" color="text.secondary">
      Her ödeme yöntemi için muhasebedeki karşılığını seçin. Hesap kodu, muhasebe programınızdaki kasa ya da banka kartının kodudur.
    </Typography>
    {missing.length > 0
      ? <Alert severity="warning" aria-label="Eksik eşleme">Eşlenmemiş {missing.length} ödeme yöntemi var: {missing.map(m => m.name).join(', ')}. Bu yöntemlerle ödenen adisyonlar aktarılmaz.</Alert>
      : d.methods.length > 0 && <Alert severity="success">Bütün ödeme yöntemleri eşlendi.</Alert>}
    {d.methods.length === 0 ? <Typography color="text.secondary">Önce satış ekranında ödeme yöntemi tanımlayın.</Typography>
      : narrow ? <Stack spacing={1} role="list" aria-label="Eşleme listesi">
        {d.methods.map(m => <Card key={m.key} variant="outlined" role="listitem" aria-label={m.name}>
          <CardContent><Stack spacing={1.5}><Typography fontWeight={600}>{m.name}</Typography>{fields(m)}</Stack></CardContent>
        </Card>)}
      </Stack>
        : <Table size="small" aria-label="Eşleme tablosu">
          <TableHead><TableRow><TableCell>Ödeme yöntemi</TableCell><TableCell colSpan={4}>Muhasebe karşılığı</TableCell></TableRow></TableHead>
          <TableBody>{d.methods.map(m => <TableRow key={m.key}>
            <TableCell sx={{ minWidth: 140 }}>{m.name}</TableCell>
            <TableCell colSpan={4}><Box sx={{ display: 'grid', gap: 1, gridTemplateColumns: 'repeat(4,minmax(120px,1fr))', alignItems: 'center' }}>{fields(m)}</Box></TableCell>
          </TableRow>)}</TableBody>
        </Table>}
    <Stack direction="row" spacing={1}><Button variant="contained" disabled={save.busy || d.methods.length === 0} onClick={() => void submit()}>Eşlemeyi kaydet</Button></Stack>
    {save.feedback}
  </Section>;
}

function Transfers({ base, d }: { base: string; d: View }) {
  const narrow = useNarrow();
  const save = useSave();
  const [showPreview, setShowPreview] = useState(false);
  const preview = useRead<{ provider: string; items: PreviewItem[] }>(showPreview ? base + '/preview' : '');
  const off = d.settings.provider === 'NONE';
  return <Section title="Aktarım" tour="g-muhasebe-aktarim">
    <Stack direction="row" useFlexGap flexWrap="wrap" spacing={1} alignItems="center">
      <Chip label={'Aktarılan: ' + (d.counts.OK ?? 0)} color="success" variant="outlined" />
      <Chip label={'Başarısız: ' + (d.counts.FAILED ?? 0)} color={d.counts.FAILED ? 'error' : 'default'} variant="outlined" />
      {d.settings.lastRunAt && <Typography variant="body2" color="text.secondary">Son çalışma: {fmtDateTime(d.settings.lastRunAt)}</Typography>}
    </Stack>
    <Stack direction="row" useFlexGap flexWrap="wrap" spacing={1}>
      <Button disabled={off} onClick={() => setShowPreview(v => !v)}>{showPreview ? 'Önizlemeyi kapat' : 'Aktarılacakları önizle'}</Button>
      <Button variant="contained" disabled={off || save.busy} onClick={() => void save.run(api => api.post('/pos/' + base + '/run', {}), 'Aktarım çalıştı; sonucu günlükte görün.')}>Şimdi aktar</Button>
    </Stack>
    {off && <Typography variant="body2" color="text.secondary">Aktarım için önce muhasebe programını seçin.</Typography>}
    {save.feedback}
    {showPreview && <Box aria-label="Önizleme">
      {preview.isPending ? <Typography role="status">Önizleme hazırlanıyor…</Typography>
        : preview.isError ? <Alert severity="error">Önizleme alınamadı.</Alert>
          : !preview.data?.items.length ? <Typography color="text.secondary">Aktarılacak yeni adisyon yok.</Typography>
            : <Stack spacing={1} role="list" aria-label="Aktarılacak adisyonlar">{preview.data.items.map(p => <Card key={p.ticketId + '-' + p.seq} variant="outlined" role="listitem">
              <CardContent>
                <Stack direction="row" justifyContent="space-between" useFlexGap flexWrap="wrap" spacing={1}>
                  <Typography fontWeight={600}>Adisyon #{p.ticketNumber}{p.seq ? ' · iade ' + p.seq : ''}</Typography>
                  {p.amount !== null && <Typography>{fmtMoney(p.amount)}</Typography>}
                </Stack>
                {p.error ? <Typography color="error" variant="body2">{p.error}</Typography>
                  : p.items.map((i, n) => <Typography key={n} variant="body2">{TYPES[i.type] ?? i.type} · {i.method} → {i.targetKind ? TARGETS[i.targetKind] + ' ' + i.targetCode : 'cari'} · {fmtMoney(i.amount)}</Typography>)}
                {p.skipped.map((s, n) => <Typography key={'s' + n} variant="body2" color="text.secondary">Aktarılmaz: {s.method} · {fmtMoney(s.amount)}</Typography>)}
                {p.attempts > 0 && <Typography variant="caption" color="text.secondary">Önceki deneme: {p.attempts}</Typography>}
              </CardContent>
            </Card>)}</Stack>}
    </Box>}
    <Typography variant="subtitle1" component="h3">Aktarım günlüğü</Typography>
    {d.runs.length === 0 ? <Typography color="text.secondary">Henüz aktarım çalışmadı.</Typography>
      : narrow ? <Stack spacing={1} role="list" aria-label="Aktarım günlüğü">{d.runs.map(r => <Card key={r.id} variant="outlined" role="listitem"><CardContent>
        <Typography fontWeight={600}>{fmtDateTime(r.startedAt)} · {r.trigger === 'AUTO' ? 'Saatlik' : 'Elle'}</Typography>
        <Typography variant="body2">{PROVIDERS[r.provider] ?? r.provider} · {r.total} kayıt · {r.sent} aktarıldı · {r.failed} başarısız</Typography>
        {r.message && <Typography variant="body2" color={r.failed ? 'error' : 'text.secondary'}>{r.message}</Typography>}
      </CardContent></Card>)}</Stack>
        : <Table size="small" aria-label="Aktarım günlüğü">
          <TableHead><TableRow><TableCell>Zaman</TableCell><TableCell>Tür</TableCell><TableCell>Program</TableCell><TableCell align="right">Kayıt</TableCell><TableCell align="right">Aktarılan</TableCell><TableCell align="right">Başarısız</TableCell><TableCell>Not</TableCell></TableRow></TableHead>
          <TableBody>{d.runs.map(r => <TableRow key={r.id}>
            <TableCell>{fmtDateTime(r.startedAt)}</TableCell><TableCell>{r.trigger === 'AUTO' ? 'Saatlik' : 'Elle'}</TableCell><TableCell>{PROVIDERS[r.provider] ?? r.provider}</TableCell>
            <TableCell align="right">{r.total}</TableCell><TableCell align="right">{r.sent}</TableCell><TableCell align="right">{r.failed}</TableCell><TableCell>{r.message ?? ''}</TableCell>
          </TableRow>)}</TableBody>
        </Table>}
    <Typography variant="subtitle1" component="h3">Son aktarılan adisyonlar</Typography>
    {d.transfers.length === 0 ? <Typography color="text.secondary">Henüz aktarılan adisyon yok.</Typography>
      : <Stack spacing={1} role="list" aria-label="Son aktarılan adisyonlar">{d.transfers.map(t => <Stack key={t.id} role="listitem" direction="row" useFlexGap flexWrap="wrap" spacing={1} alignItems="center"
        sx={{ borderBottom: 1, borderColor: 'divider', pb: 1 }}>
        <Chip size="small" color={t.status === 'OK' ? 'success' : 'error'} label={t.status === 'OK' ? 'Aktarıldı' : 'Başarısız'} />
        <Typography variant="body2">#{t.ticketNumber}{t.kind === 'REFUND' ? ' · iade' : ''} · {fmtMoney(t.amount)} · {PROVIDERS[t.provider] ?? t.provider}</Typography>
        {t.externalRef && <Typography variant="body2" color="text.secondary">Kayıt no {t.externalRef}</Typography>}
        {t.error && <Typography variant="body2" color="error">{t.error}{t.attempts > 1 ? ` (${t.attempts}. deneme${t.attempts >= d.maxAutoAttempts ? ', elle aktarın' : ''})` : ''}</Typography>}
      </Stack>)}</Stack>}
  </Section>;
}
