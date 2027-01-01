/**
 * Muhasebe programına aktarım (WEGS, Paraşüt, WeFact; şimdilik yalnız deneme
 * sağlayıcısı çalışır). Bağlantı ayarı, ödeme yöntemi → aktarım tipi → kasa/banka
 * hesabı eşlemesi, önizleme, elle aktarım ve aktarım günlüğü.
 */
import {
  Alert, Box, Button, Card, CardContent, Chip, FormControlLabel, List, ListItem, MenuItem, Stack, Switch, Table, TableBody, TableCell,
  TableContainer,
  TableHead, TableRow, TextField, Typography,
} from '@mui/material';
import { useEffect, useMemo, useState } from 'react';

import { fmtDateTime, fmtMoney } from '../../../../lib/format';
import { can } from '../../../../lib/permissions';
import { useAccess } from '../../../../lib/session';
import { useNarrow } from '../common';
import { KitchenPanel, Section, useRead, useSave } from '../KitchenPanel';
import { FailedTransfers } from './FailedTransfers';
import { t as translate, tx } from '../../../../i18n';

export const PROVIDERS: Record<string, string> = { NONE: tx('Kapalı|anahtar'), FAKE: tx('Deneme sağlayıcısı'), WEGS: 'WEGS', PARASUT: tx('Paraşüt'), WEFACT: tx('WeFact') };
export const TYPES: Record<string, string> = {
  CASH: tx('Nakit tahsilat'), CARD: tx('Kredi kartı tahsilat'), TRANSFER: tx('Havale / EFT'), ACCOUNT: tx('Cari hesaba'), MEAL_CARD: tx('Yemek kartı tahsilat'), SKIP: tx('Aktarılmaz'),
};
const TARGETS: Record<string, string> = { KASA: tx('Kasa hesabı'), BANKA: tx('Banka hesabı') };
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
  /** Bağlantı ve eşlemeyi değiştirebilir mi? Eski sunucu göndermez: o sürümde sayfayı yalnız yönetici açar. */
  canManage?: boolean;
};
type PreviewItem = { ticketId: string; ticketNumber: number; seq: number; kind: string; amount: number | null; error: string | null; attempts: number;
  items: { type: string; method: string; amount: number; targetKind: string | null; targetCode: string | null }[]; skipped: { method: string; amount: number }[] };

export function AccountingTransferPage() {
  const { data: access } = useAccess();
  return <KitchenPanel permission={can(access, 'POS_MANAGE') ? 'POS_MANAGE' : 'FINANCE_MANAGE'} title={translate('Muhasebe aktarımı')} subtitle={translate('Kapalı adisyonların tahsilatlarını muhasebe programınıza kasa ve banka hesabı eşlemesiyle aktarın.')}>
    {({ branchId }) => <Body branchId={branchId} />}
  </KitchenPanel>;
}

function Body({ branchId }: { branchId: string }) {
  const base = 'accounting/' + branchId;
  const q = useRead<View>(base);
  if (q.isPending) return <Typography role="status">{translate('Aktarım ayarları yükleniyor…')}</Typography>;
  if (q.isError || !q.data) return <Alert severity="error" action={<Button color="inherit" onClick={() => void q.refetch?.()}>{translate('Yeniden dene')}</Button>}>{translate('Aktarım ayarları alınamadı.')}</Alert>;
  const d = q.data;
  return <>
    <Alert severity="info">
      {translate('Gerçek WEGS, Paraşüt ve WeFact gönderimi henüz yok: bu programlar için sağlayıcı hesabı ve onayı gerekiyor. Şimdilik yalnız deneme sağlayıcısıyla aktarım çalışır; ayarlarınız ve eşlemeniz canlı bağlantı açıldığında aynen kullanılır.')}
    </Alert>
    {d.canManage === false
      ? (d.missing.length > 0 || d.settings.provider === 'NONE') && <Alert severity="warning">{translate('Bağlantı ya da hesap eşleme eksik. Bunları satış ekranını yöneten kişi tamamlar.')}</Alert>
      : <><Connection base={base} d={d} /><Mapping base={base} d={d} /></>}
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
  return <Section title={translate('Bağlantı|bağlanma')} tour="g-muhasebe-baglanti">
    <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: 'repeat(auto-fit,minmax(min(100%,230px),1fr))' }}>
      <TextField select label={translate('Muhasebe programı')} value={provider} onChange={e => setProvider(e.target.value)}>
        {Object.entries(PROVIDERS).map(([k, v]) => <MenuItem key={k} value={k} disabled={k === 'FAKE' && !d.fakeAvailable}>{translate(v)}</MenuItem>)}
      </TextField>
      <TextField label={translate('API anahtarı')} type="password" autoComplete="off" value={apiKey} onChange={e => setApiKey(e.target.value)} disabled={provider === 'NONE'}
        helperText={d.settings.apiKeySaved ? translate('Kayıtlı anahtar var; değiştirmek için yenisini yazın. Anahtar geri gösterilmez.') : translate('Anahtar şifreli saklanır ve geri gösterilmez.')} />
      <TextField label={translate('Bu günden itibaren aktar')} type="date" value={from} onChange={e => setFrom(e.target.value)} InputLabelProps={{ shrink: true }}
        helperText={translate('Daha önce kapanan adisyonlar aktarılmaz.')} />
    </Box>
    {provider !== 'NONE' && provider !== 'FAKE' && !live && <Alert severity="warning">
      {translate('{saglayici} için canlı bağlantı yok. Anahtarınızı şimdiden kaydedebilirsiniz; ama bağlantı testi ve aktarım başarısız olur, hiçbir adisyon aktarılmış sayılmaz.', { saglayici: translate(PROVIDERS[provider]) })}
    </Alert>}
    <Stack direction="row" useFlexGap flexWrap="wrap" spacing={1} alignItems="center">
      <Button variant="contained" disabled={save.busy} onClick={() => void put({}, translate('Bağlantı ayarı kaydedildi.'))}>{translate('Kaydet')}</Button>
      {d.settings.apiKeySaved && <Button disabled={save.busy} onClick={() => void put({ clearKey: true, apiKey: undefined, autoHourly: false }, translate('Anahtar silindi.'))}>{translate('Anahtarı sil')}</Button>}
      <Button disabled={save.busy || d.settings.provider === 'NONE'} onClick={() => void save.run(api => api.post('/pos/' + base + '/test', {}), translate('Bağlantı sınandı.'))}>{translate('Bağlantıyı sına')}</Button>
      {d.settings.lastTestAt && <Chip size="small" color={d.settings.lastTestOk ? 'success' : 'error'}
        label={(d.settings.lastTestOk ? translate('Bağlantı başarılı') : translate('Bağlantı başarısız')) + ' · ' + fmtDateTime(d.settings.lastTestAt)} />}
    </Stack>
    {d.settings.lastTestMessage && <Typography variant="body2" color={d.settings.lastTestOk ? 'text.secondary' : 'error'}>{d.settings.lastTestMessage}</Typography>}
    <FormControlLabel
      control={<Switch checked={d.settings.autoHourly} disabled={save.busy || (!d.settings.autoHourly && blockers.length > 0)}
        onChange={e => void put({ autoHourly: e.target.checked }, e.target.checked ? translate('Saatlik aktarım açıldı.') : translate('Saatlik aktarım kapatıldı.'))} />}
      label={translate('Kapalı adisyonları saatte bir aktar')} />
    {!d.settings.autoHourly && blockers.length > 0 && <Alert severity="warning" aria-label={translate('Otomatik aktarım engelleri')}>
      <Typography variant="body2" fontWeight={600}>{translate('Otomatik aktarım açılamaz:')}</Typography>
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
  }), translate('Eşleme kaydedildi.'));
  const fields = (m: Method) => {
    const r = rules[m.key];
    const type = r?.type ?? '';
    return <>
      <TextField select size="small" fullWidth label={translate('Aktarım tipi · ') + m.name} value={type} onChange={e => set(m.key, { type: e.target.value })}>
        <MenuItem value="" disabled>{translate('Seçin')}</MenuItem>
        {Object.entries(TYPES).map(([k, v]) => <MenuItem key={k} value={k}>{translate(v)}</MenuItem>)}
      </TextField>
      {needsTarget(type) ? <>
        <TextField select size="small" fullWidth label={translate('Hedef · ') + m.name} value={r?.targetKind ?? ''} onChange={e => set(m.key, { targetKind: e.target.value })}>
          {Object.entries(TARGETS).map(([k, v]) => <MenuItem key={k} value={k}>{translate(v)}</MenuItem>)}
        </TextField>
        <TextField size="small" fullWidth label={translate('Hesap kodu · ') + m.name} placeholder={r?.targetKind === 'KASA' ? '100.01' : '102.01'} value={r?.targetCode ?? ''}
          onChange={e => set(m.key, { targetCode: e.target.value })} inputProps={{ maxLength: 40 }} />
        <TextField size="small" fullWidth label={translate('Hesap adı · ') + m.name} value={r?.targetName ?? ''} onChange={e => set(m.key, { targetName: e.target.value })} inputProps={{ maxLength: 80 }} />
      </> : <Typography variant="body2" color="text.secondary">{type === 'ACCOUNT' ? translate('Adisyonun carisine yazılır.') : type === 'SKIP' ? translate('Muhasebeye gönderilmez.') : '—'}</Typography>}
    </>;
  };
  return <Section title={translate('Ödeme yöntemi eşlemesi')} tour="g-muhasebe-esleme">
    <Typography variant="body2" color="text.secondary">
      {translate('Her ödeme yöntemi için muhasebedeki karşılığını seçin. Hesap kodu, muhasebe programınızdaki kasa ya da banka kartının kodudur.')}
    </Typography>
    {missing.length > 0
      ? <Alert severity="warning" aria-label={translate('Eksik eşleme')}>{translate('Eşlenmemiş {n} ödeme yöntemi var: {liste}. Bu yöntemlerle ödenen adisyonlar aktarılmaz.', { n: missing.length, liste: missing.map(m => m.name).join(', ') })}</Alert>
      : d.methods.length > 0 && <Alert severity="success">{translate('Bütün ödeme yöntemleri eşlendi.')}</Alert>}
    {d.methods.length === 0 ? <Typography color="text.secondary">{translate('Önce satış ekranında ödeme yöntemi tanımlayın.')}</Typography>
      : narrow ? <Stack spacing={1} role="list" aria-label={translate('Eşleme listesi')}>
        {d.methods.map(m => <Card key={m.key} variant="outlined" role="listitem" aria-label={m.name}>
          <CardContent><Stack spacing={1.5}><Typography fontWeight={600}>{m.name}</Typography>{fields(m)}</Stack></CardContent>
        </Card>)}
      </Stack>
        : <Table size="small" aria-label={translate('Eşleme tablosu')}>
          <TableHead><TableRow><TableCell>{translate('Ödeme yöntemi')}</TableCell><TableCell colSpan={4}>{translate('Muhasebe karşılığı')}</TableCell></TableRow></TableHead>
          <TableBody>{d.methods.map(m => <TableRow key={m.key}>
            <TableCell sx={{ minWidth: 140 }}>{m.name}</TableCell>
            <TableCell colSpan={4}><Box sx={{ display: 'grid', gap: 1, gridTemplateColumns: 'repeat(4,minmax(120px,1fr))', alignItems: 'center' }}>{fields(m)}</Box></TableCell>
          </TableRow>)}</TableBody>
        </Table>}
    <Stack direction="row" spacing={1}><Button variant="contained" disabled={save.busy || d.methods.length === 0} onClick={() => void submit()}>{translate('Eşlemeyi kaydet')}</Button></Stack>
    {save.feedback}
  </Section>;
}

function Transfers({ base, d }: { base: string; d: View }) {
  const narrow = useNarrow();
  const save = useSave();
  const [showPreview, setShowPreview] = useState(false);
  const preview = useRead<{ provider: string; items: PreviewItem[] }>(showPreview ? base + '/preview' : '');
  const off = d.settings.provider === 'NONE';
  return <Section title={translate('Aktarım')} tour="g-muhasebe-aktarim">
    <Stack direction="row" useFlexGap flexWrap="wrap" spacing={1} alignItems="center">
      <Chip label={translate('Aktarılan: ') + (d.counts.OK ?? 0)} color="success" variant="outlined" />
      <Chip label={translate('Başarısız: ') + (d.counts.FAILED ?? 0)} color={d.counts.FAILED ? 'error' : 'default'} variant="outlined" />
      {d.settings.lastRunAt && <Typography variant="body2" color="text.secondary">{translate('Son çalışma: {tarih}', { tarih: fmtDateTime(d.settings.lastRunAt) })}</Typography>}
    </Stack>
    <Stack direction="row" useFlexGap flexWrap="wrap" spacing={1}>
      <Button disabled={off} onClick={() => setShowPreview(v => !v)}>{showPreview ? translate('Önizlemeyi kapat') : translate('Aktarılacakları önizle')}</Button>
      <Button variant="contained" disabled={off || save.busy} onClick={() => void save.run(api => api.post('/pos/' + base + '/run', {}), translate('Aktarım çalıştı; sonucu günlükte görün.'))}>{translate('Şimdi aktar')}</Button>
    </Stack>
    {off && <Typography variant="body2" color="text.secondary">{translate('Aktarım için önce muhasebe programını seçin.')}</Typography>}
    {save.feedback}
    {showPreview && <Box aria-label={translate('Önizleme')}>
      {preview.isPending ? <Typography role="status">{translate('Önizleme hazırlanıyor…')}</Typography>
        : preview.isError ? <Alert severity="error">{translate('Önizleme alınamadı.')}</Alert>
          : !preview.data?.items.length ? <Typography color="text.secondary">{translate('Aktarılacak yeni adisyon yok.')}</Typography>
            : <Stack spacing={1} role="list" aria-label={translate('Aktarılacak adisyonlar')}>{preview.data.items.map(p => <Card key={p.ticketId + '-' + p.seq} variant="outlined" role="listitem">
              <CardContent>
                <Stack direction="row" justifyContent="space-between" useFlexGap flexWrap="wrap" spacing={1}>
                  <Typography fontWeight={600}>{translate('Adisyon #{no}', { no: p.ticketNumber })}{p.seq ? ' · ' + translate('iade {n}', { n: p.seq }) : ''}</Typography>
                  {p.amount !== null && <Typography>{fmtMoney(p.amount)}</Typography>}
                </Stack>
                {p.error ? <Typography color="error" variant="body2">{p.error}</Typography>
                  : p.items.map((i, n) => <Typography key={n} variant="body2">{TYPES[i.type] ? translate(TYPES[i.type]) : i.type} · {i.method} → {i.targetKind ? translate(TARGETS[i.targetKind]) + ' ' + i.targetCode : translate('cari')} · {fmtMoney(i.amount)}</Typography>)}
                {p.skipped.map((s, n) => <Typography key={'s' + n} variant="body2" color="text.secondary">{translate('Aktarılmaz: {yontem} · {tutar}', { yontem: s.method, tutar: fmtMoney(s.amount) })}</Typography>)}
                {p.attempts > 0 && <Typography variant="caption" color="text.secondary">{translate('Önceki deneme: {n}', { n: p.attempts })}</Typography>}
              </CardContent>
            </Card>)}</Stack>}
    </Box>}
    {!off && <FailedTransfers base={base} />}
    <Typography variant="subtitle1" component="h3">{translate('Aktarım günlüğü')}</Typography>
    {d.runs.length === 0 ? <Typography color="text.secondary">{translate('Henüz aktarım çalışmadı.')}</Typography>
      : narrow ? <Stack spacing={1} role="list" aria-label={translate('Aktarım günlüğü')}>{d.runs.map(r => <Card key={r.id} variant="outlined" role="listitem"><CardContent>
        <Typography fontWeight={600}>{fmtDateTime(r.startedAt)} · {r.trigger === 'AUTO' ? translate('Saatlik') : translate('Elle')}</Typography>
        <Typography variant="body2">{PROVIDERS[r.provider] ? translate(PROVIDERS[r.provider]) : r.provider} · {translate('{n} kayıt · {aktarilan} aktarıldı · {basarisiz} başarısız', { n: r.total, aktarilan: r.sent, basarisiz: r.failed })}</Typography>
        {r.message && <Typography variant="body2" color={r.failed ? 'error' : 'text.secondary'}>{r.message}</Typography>}
      </CardContent></Card>)}</Stack>
        : <TableContainer>
            <Table size="small" aria-label={translate('Aktarım günlüğü')}>
            <TableHead><TableRow><TableCell>{translate('Zaman')}</TableCell><TableCell>{translate('Tür')}</TableCell><TableCell>{translate('Program')}</TableCell><TableCell align="right">{translate('Kayıt')}</TableCell><TableCell align="right">{translate('Aktarılan|muhasebe')}</TableCell><TableCell align="right">{translate('Başarısız')}</TableCell><TableCell>{translate('Not')}</TableCell></TableRow></TableHead>
            <TableBody>{d.runs.map(r => <TableRow key={r.id}>
              <TableCell>{fmtDateTime(r.startedAt)}</TableCell><TableCell>{r.trigger === 'AUTO' ? translate('Saatlik') : translate('Elle')}</TableCell><TableCell>{PROVIDERS[r.provider] ? translate(PROVIDERS[r.provider]) : r.provider}</TableCell>
              <TableCell align="right">{r.total}</TableCell><TableCell align="right">{r.sent}</TableCell><TableCell align="right">{r.failed}</TableCell><TableCell>{r.message ?? ''}</TableCell>
            </TableRow>)}</TableBody>
            </Table>
          </TableContainer>}
    <Typography variant="subtitle1" component="h3">{translate('Son aktarılan adisyonlar')}</Typography>
    {d.transfers.length === 0 ? <Typography color="text.secondary">{translate('Henüz aktarılan adisyon yok.')}</Typography>
      : <Stack spacing={1} role="list" aria-label={translate('Son aktarılan adisyonlar')}>{d.transfers.map(t => <Stack key={t.id} role="listitem" direction="row" useFlexGap flexWrap="wrap" spacing={1} alignItems="center"
        sx={{ borderBottom: 1, borderColor: 'divider', pb: 1 }}>
        <Chip size="small" color={t.status === 'OK' ? 'success' : 'error'} label={t.status === 'OK' ? translate('Aktarıldı|muhasebe') : translate('Başarısız')} />
        <Typography variant="body2">#{t.ticketNumber}{t.kind === 'REFUND' ? translate(' · iade') : ''} · {fmtMoney(t.amount)} · {PROVIDERS[t.provider] ? translate(PROVIDERS[t.provider]) : t.provider}</Typography>
        {t.externalRef && <Typography variant="body2" color="text.secondary">{translate('Kayıt no {no}', { no: t.externalRef })}</Typography>}
        {t.error && <Typography variant="body2" color="error">{t.error}{t.attempts > 1 ? ' ' + (t.attempts >= d.maxAutoAttempts ? translate('({n}. deneme, elle aktarın)', { n: t.attempts }) : translate('({n}. deneme)', { n: t.attempts })) : ''}</Typography>}
      </Stack>)}</Stack>}
  </Section>;
}
