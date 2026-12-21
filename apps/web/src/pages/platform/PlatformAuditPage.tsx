import ChevronRightRounded from '@mui/icons-material/ChevronRightRounded';
import ExpandMoreRounded from '@mui/icons-material/ExpandMoreRounded';
import RefreshRounded from '@mui/icons-material/RefreshRounded';
import StorefrontRounded from '@mui/icons-material/StorefrontRounded';
import {
  Alert, Autocomplete, Box, Button, Card, CardActionArea, Chip, Collapse, Dialog, DialogActions, DialogContent,
  DialogTitle, Divider, MenuItem, Stack, Tab, Tabs, TextField, Typography,
} from '@mui/material';
import { useInfiniteQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { adminPath } from '../../lib/staffSite';

import { ErrorAlert, Loading, PageHeader } from '../../components/common';
import { addDays, combine, dayKey } from '../../lib/format';
import {
  AccountRow, Paged, PlatformAuditItem, PlatformAuditResponse, usePlatform, usePlatformMe, usePlatformQuery,
} from './platformApi';
import { PlatformCustomerTrail } from './PlatformCustomerTrail';

// Müşteri (hesap) seçiciyle seçilir; elle kimlik yazılmaz. Diğer kimlikler gelişmiş süzgeçtedir.
const ids = { actorId: 'Personel kimliği', targetId: 'Hedef kimliği' };
const idFields = Object.keys(ids) as (keyof typeof ids)[];
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
type Filters = Record<keyof typeof ids | 'accountId' | 'since' | 'until' | 'action', string>;
type Customer = { id: string; name: string | null };
const empty: Filters = { accountId: '', actorId: '', targetId: '', since: '', until: '', action: '' };
const stamp = new Intl.DateTimeFormat('tr-TR', { dateStyle: 'medium', timeStyle: 'medium' });

function invalid(f: Filters) {
  if (f.accountId && !uuid.test(f.accountId)) return 'Müşteri bağlantısı geçersiz. Listeden bir müşteri seçin.';
  for (const key of idFields) if (f[key] && !uuid.test(f[key])) return ids[key] + ' geçerli bir UUID olmalı.';
  for (const day of [f.since, f.until]) {
    if (day && (!/^\d{4}-\d\d-\d\d$/.test(day) || dayKey(combine(day, '00:00')) !== day)) return 'Geçerli bir tarih seçin.';
  }
  if (f.since && f.until && f.since > f.until) return 'Bitiş tarihi başlangıçtan önce olamaz.';
  if (f.action && !/^[a-z0-9_.-]{1,60}$/.test(f.action)) return 'Geçerli bir işlem seçin.';
  return '';
}

function paramsFor(f: Filters) {
  return new URLSearchParams(Object.entries(f).filter(([, value]) => !!value));
}

type Cursor = { before: string; beforeId: string };
function path(f: Filters, cursor: Cursor | null) {
  const p = paramsFor(f);
  p.set('limit', '50');
  // Ekrandaki son gün dahil. API üst sınırı hariç tutar.
  if (f.since) p.set('since', combine(f.since, '00:00').toISOString());
  if (f.until) p.set('until', addDays(combine(f.until, '00:00'), 1).toISOString());
  if (cursor) { p.set('before', cursor.before); p.set('beforeId', cursor.beforeId); }
  return '/platform/audit?' + p;
}

function AuditFilters({ initial, actions, apply }: {
  initial: Filters; actions: Record<string, string>; apply: (filters: Filters) => void;
}) {
  const [fields, set] = useState(initial);
  const [advanced, setAdvanced] = useState(idFields.some(k => !!initial[k]));
  const issue = invalid({ ...fields, accountId: '' });
  return <Card component="form" variant="outlined" sx={{ p: 2, mb: 2 }}
    onSubmit={e => { e.preventDefault(); if (!issue) apply(fields); }}>
    <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'minmax(0,1fr)', md: 'repeat(3,minmax(0,1fr))' }, gap: 1.5 }}>
      <TextField size="small" select label="İşlem türü" value={fields.action}
        onChange={e => set({ ...fields, action: e.target.value })}>
        <MenuItem value="">Tüm işlemler</MenuItem>
        {fields.action && !Object.hasOwn(actions, fields.action) && <MenuItem value={fields.action}>{fields.action}</MenuItem>}
        {Object.entries(actions).sort((a, b) => a[1].localeCompare(b[1], 'tr')).map(([value, label]) =>
          <MenuItem key={value} value={value} sx={{ whiteSpace: 'normal' }}>{label}</MenuItem>)}
      </TextField>
      {(['since', 'until'] as const).map(k => <TextField key={k} size="small" type="date" InputLabelProps={{ shrink: true }}
        label={k === 'since' ? 'Başlangıç' : 'Bitiş (dahil)'} value={fields[k]}
        onChange={e => set({ ...fields, [k]: e.target.value })} />)}
    </Box>
    <Button size="small" sx={{ mt: 1, px: 0.5 }} aria-expanded={advanced} onClick={() => setAdvanced(!advanced)}
      endIcon={<ExpandMoreRounded sx={{ transform: advanced ? 'rotate(180deg)' : undefined, transition: 'transform .2s' }} />}>
      Gelişmiş süzgeçler
    </Button>
    <Collapse in={advanced}>
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'minmax(0,1fr)', md: 'repeat(3,minmax(0,1fr))' }, gap: 1.5, pt: 1 }}>
        {idFields.map(k => <TextField key={k} size="small" label={ids[k]} value={fields[k]} autoComplete="off"
          inputProps={{ maxLength: 36 }} onChange={e => set({ ...fields, [k]: e.target.value.trim() })} />)}
      </Box>
    </Collapse>
    {issue && <Alert severity="warning" sx={{ mt: 1.5 }}>{issue}</Alert>}
    <Stack direction="row" alignItems="center" useFlexGap flexWrap="wrap" gap={1} mt={1.5}>
      <Typography variant="caption" color="text.secondary" sx={{ flex: '1 1 140px' }}>Yerel saat · {stamp.resolvedOptions().timeZone}</Typography>
      <Button onClick={() => { const next = { ...empty, accountId: fields.accountId }; set(next); apply(next); }}>Temizle</Button>
      <Button variant="contained" type="submit" disabled={!!issue}>Filtrele</Button>
    </Stack>
  </Card>;
}

/** Sayfanın başındaki müşteri seçici: işletme adıyla sunucuda arar (mevcut hesap listesi ucu). */
function CustomerPicker({ selected, choose }: { selected: Customer | null; choose: (c: Customer | null) => void }) {
  const [input, setInput] = useState('');
  const [term, setTerm] = useState('');
  useEffect(() => {
    const timer = setTimeout(() => setTerm(input.trim()), 300);
    return () => clearTimeout(timer);
  }, [input]);
  const query = new URLSearchParams({ q: term, filter: 'all', limit: '10', offset: '0' });
  const found = usePlatformQuery<Paged<AccountRow>>(['accounts', 'audit-picker', term], '/platform/accounts?' + query, term.length >= 2);
  const options: Customer[] = term.length >= 2 ? (found.data?.items ?? []).map(a => ({ id: a.id, name: a.name })) : [];
  return <Card variant="outlined" sx={{ p: 2, mb: 2, borderColor: selected ? 'primary.main' : undefined }}>
    <Stack direction={{ xs: 'column', sm: 'row' }} gap={1.5} alignItems={{ sm: 'center' }}>
      <Box sx={{ flex: '1 1 auto', minWidth: 0 }}>
        <Typography variant="overline" color="text.secondary" component="div" lineHeight={1.6}>Görünüm</Typography>
        <Stack direction="row" alignItems="center" gap={1} sx={{ minWidth: 0 }}>
          <StorefrontRounded color={selected ? 'primary' : 'action'} fontSize="small" />
          <Typography variant="subtitle1" fontWeight={700} noWrap data-testid="audit-scope" sx={{ minWidth: 0 }}>
            {selected ? selected.name ?? 'Silinmiş veya bulunamayan hesap' : 'Tüm sistem'}
          </Typography>
        </Stack>
      </Box>
      {selected && <Stack direction="row" gap={1} flexWrap="wrap" useFlexGap>
        <Button size="small" component={Link} to={adminPath('/hesaplar/') + selected.id}>Hesabı aç</Button>
        <Button size="small" variant="outlined" onClick={() => choose(null)}>Tüm sisteme dön</Button>
      </Stack>}
    </Stack>
    <Autocomplete<Customer, false, false, false>
      sx={{ mt: 1.5 }} fullWidth size="small" value={null} options={options} blurOnSelect
      filterOptions={x => x} getOptionLabel={o => o.name ?? ''} isOptionEqualToValue={(a, b) => a.id === b.id}
      inputValue={input} onInputChange={(_, value) => setInput(value)}
      onChange={(_, value) => { if (value) { setInput(''); setTerm(''); choose(value); } }}
      loading={found.isFetching} loadingText="Aranıyor…" clearText="Aramayı temizle" openText="Aç" closeText="Kapat"
      noOptionsText={term.length < 2 ? 'Aramak için en az 2 harf yazın' : found.error ? 'Arama yapılamadı' : 'Eşleşen müşteri yok'}
      renderOption={(props, o) => <li {...props} key={o.id}>
        <Typography variant="body2" sx={{ overflowWrap: 'anywhere' }}>{o.name}</Typography>
      </li>}
      renderInput={params => <TextField {...params} label={selected ? 'Başka müşteri seç' : 'Müşteri seç'} placeholder="İşletme adıyla ara" />}
    />
  </Card>;
}

function details(meta: PlatformAuditItem['meta']) {
  return JSON.stringify(meta, (key, value) =>
    /secret|token|password|authorization|api.?key|cookie|pin$|code$|parola/i.test(key) ? '••••••' : value, 2);
}

function AuditDetail({ row, close, filter }: {
  row: PlatformAuditItem; close: () => void; filter: (patch: Partial<Filters>) => void;
}) {
  const fields = [
    ['Zaman', stamp.format(new Date(row.createdAt))], ['Personel', row.actor.fullName],
    ['E-posta', row.actor.email], ['IP adresi', row.ip], ['Gerekçe', row.reason], ['İşlem kodu', row.action],
    ['İşletme', row.accountId ? row.accountName ?? 'Silinmiş veya bulunamayan hesap' : null],
    ['Hesap kimliği', row.accountId], ['Hedef türü', row.targetType], ['Hedef kimliği', row.targetId],
    ['Personel kimliği', row.actor.id], ['Kayıt kimliği', row.id],
  ];
  return <Dialog open fullWidth maxWidth="sm" onClose={close} aria-labelledby="audit-title">
    <DialogTitle id="audit-title">{row.label}</DialogTitle>
    <DialogContent dividers>
      <Box component="dl" sx={{ m: 0 }}>
        {fields.map(([key, value]) => value && <Box key={key} sx={{ display: 'grid', gridTemplateColumns: { sm: '140px 1fr' }, mb: 1 }}>
          <Typography component="dt" variant="body2" color="text.secondary">{key}</Typography>
          <Typography component="dd" variant="body2" sx={{ m: 0, overflowWrap: 'anywhere' }}>{value}</Typography>
        </Box>)}
      </Box>
      {row.meta && Object.keys(row.meta).length > 0 &&
        <Box component="pre" sx={{ bgcolor: 'action.hover', p: 1.5, fontSize: 13, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
          {details(row.meta)}
        </Box>}
      <Stack direction="row" flexWrap="wrap" useFlexGap gap={1} mt={2}>
        {row.actor.id && uuid.test(row.actor.id) && <Button variant="outlined" onClick={() => filter({ actorId: row.actor.id! })}>Bu personelin işlemleri</Button>}
        {row.targetId && uuid.test(row.targetId) && <Button variant="outlined" onClick={() => filter({ targetId: row.targetId! })}>Hedef geçmişi</Button>}
        {row.accountId && uuid.test(row.accountId) && <>
          <Button variant="outlined" onClick={() => filter({ accountId: row.accountId! })}>Bu müşterinin kaydı</Button>
          <Button component={Link} to={adminPath('/hesaplar/') + row.accountId}>Hesabı aç</Button>
        </>}
      </Stack>
    </DialogContent>
    <DialogActions><Button onClick={close}>Kapat</Button></DialogActions>
  </Dialog>;
}

export function PlatformAuditPage() {
  const p = usePlatform();
  const me = usePlatformMe();
  const admin = me.data?.isPlatformAdmin && me.data.role === 'ADMIN';
  const [search, setSearch] = useSearchParams();
  const applied = { ...empty };
  for (const key of Object.keys(applied) as (keyof Filters)[]) applied[key] = search.get(key) ?? '';
  const invalidQuery = invalid(applied);
  const [selection, select] = useState<{ id: string; query: string }>();
  const [picked, setPicked] = useState<Customer | null>(null);
  const query = paramsFor(applied).toString();
  const q = useInfiniteQuery({
    queryKey: ['platform', 'audit', query],
    queryFn: ({ pageParam }) => p.get<PlatformAuditResponse>(path(applied, pageParam)),
    initialPageParam: null as Cursor | null,
    getNextPageParam: last => last.nextBefore && last.nextBeforeId ? { before: last.nextBefore, beforeId: last.nextBeforeId } : undefined,
    enabled: !!admin && !!p.session && !invalidQuery,
    refetchOnWindowFocus: false,
  });
  if (!admin) return <Alert severity="warning">İşlem kayıtlarını yalnızca firma yöneticileri inceleyebilir.</Alert>;
  const rows = q.data?.pages.flatMap(page => page.items) ?? [];
  const selected = selection?.query === query && rows.find(row => row.id === selection.id);
  const apply = (f: Filters) => { select(undefined); setSearch(paramsFor(f)); };
  const known = q.data?.pages[0].account;
  const customer: Customer | null = !uuid.test(applied.accountId) ? null
    : known?.id === applied.accountId ? known
      : picked?.id === applied.accountId ? picked
        : { id: applied.accountId, name: rows.find(r => r.accountId === applied.accountId)?.accountName ?? null };
  const choose = (c: Customer | null) => { setPicked(c); apply({ ...applied, accountId: c?.id ?? '' }); };
  // Müşteri seçiliyken iki görünüm: ekibimizin o hesaptaki işlemleri ve müşterinin kendi çalışanlarının kaydı.
  const tab: 'ekip' | 'calisanlar' = customer && search.get('gorunum') === 'calisanlar' ? 'calisanlar' : 'ekip';
  const switchTab = (next: typeof tab) => {
    const out = paramsFor(applied);
    if (next === 'calisanlar') out.set('gorunum', next);
    select(undefined);
    setSearch(out);
  };
  return <>
    <PageHeader title="İşlem kaydı" subtitle="Firma ekibinin işlemlerini ve destek erişimlerini inceleyin. Kayıtlar değiştirilemez."
      action={tab === 'ekip' && <Button startIcon={<RefreshRounded />} disabled={!!invalidQuery || q.isFetching} onClick={() => void q.refetch()}>Yenile</Button>} />
    <CustomerPicker selected={customer} choose={choose} />
    {customer && <Tabs value={tab} onChange={(_, next) => switchTab(next)} variant="scrollable" allowScrollButtonsMobile
      sx={{ mb: 2, borderBottom: 1, borderColor: 'divider' }} aria-label="Kayıt görünümü">
      <Tab value="ekip" label="Ekibimizin işlemleri" />
      <Tab value="calisanlar" label="Müşterinin çalışanları" />
    </Tabs>}
    {customer && tab === 'calisanlar' ? <PlatformCustomerTrail key={customer.id} accountId={customer.id} /> : <>
    {applied.accountId && !uuid.test(applied.accountId) && <Alert severity="warning" sx={{ mb: 2 }}
      action={<Button color="inherit" size="small" onClick={() => choose(null)}>Tüm sisteme dön</Button>}>
      Müşteri bağlantısı geçersiz. Listeden bir müşteri seçin.
    </Alert>}
    <AuditFilters key={query} initial={applied} actions={q.data?.pages[0].actions ?? {}} apply={apply} />
    <ErrorAlert error={q.error} />
    {!invalidQuery && (q.isPending ? <Loading /> : !rows.length ? !q.error && <Alert severity="info">Bu filtrelerle eşleşen kayıt yok.</Alert> :
      <Card variant="outlined">
        <Stack divider={<Divider />}>
          {rows.map(row => <CardActionArea key={row.id} onClick={() => select({ id: row.id, query })} sx={{
            display: 'grid', gap: 1, p: 2, textAlign: 'left', overflowWrap: 'anywhere',
            gridTemplateColumns: { xs: 'minmax(0,1fr) 20px', md: '180px minmax(0,1fr) minmax(0,2fr) 20px' },
          }}>
            <Typography variant="body2" color="text.secondary">{stamp.format(new Date(row.createdAt))}</Typography>
            <Box sx={{ gridColumn: { xs: 1, md: 2 } }}>
              <Typography fontWeight={600} variant="body2">{row.actor.fullName}</Typography>
              <Typography variant="caption" color="text.secondary">{row.actor.email}</Typography>
            </Box>
            <Box sx={{ gridColumn: { xs: 1, md: 3 } }}>
              <Stack direction="row" gap={1} alignItems="center" flexWrap="wrap" useFlexGap>
                <Typography variant="body2" fontWeight={600}>{row.label}</Typography>
                {row.action.endsWith('.denied') && <Chip size="small" color="warning" label="Reddedildi" />}
              </Stack>
              {row.reason && <Typography variant="body2" color="text.secondary">{row.reason}</Typography>}
              {!applied.accountId && row.accountId && <Typography variant="caption" color="primary" component="div"
                sx={{ display: 'flex', alignItems: 'center', gap: 0.5, mt: 0.25 }}>
                <StorefrontRounded sx={{ fontSize: 14 }} />{row.accountName ?? 'Silinmiş veya bulunamayan hesap'}
              </Typography>}
            </Box>
            <ChevronRightRounded color="action" sx={{ gridArea: { xs: '1 / 2 / 4 / 3', md: '1 / 4 / 2 / 5' } }} />
          </CardActionArea>)}
        </Stack>
        {q.hasNextPage && <Button fullWidth sx={{ py: 1.5 }} onClick={() => void q.fetchNextPage()} disabled={q.isFetching}>
          Daha eski kayıtlar
        </Button>}
      </Card>
    )}
    </>}
    {selected && <AuditDetail row={selected} close={() => select(undefined)} filter={patch => apply({ ...empty, ...patch })} />}
  </>;
}
