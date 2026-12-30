/**
 * Önceden ödenen ürün paketleri ("10 kahve"): paket tanımı ve satılan
 * paketlerde müşterinin kalan hakkı. Paket kasada ürün olarak satılır.
 * Sözleşme: docs/sozlesme/urun-paketi.md.
 */
import AddIcon from '@mui/icons-material/Add';
import { Alert, Autocomplete, Box, Button, Card, CardActions, CardContent, Grid, MenuItem, Pagination, Stack, Tab, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Tabs, TextField, Typography } from '@mui/material';
import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';

import { ConfirmDialog, EmptyState, ErrorAlert, Loading, PageHeader } from '../../../components/common';
import { ResponsiveTable } from '../../../components/ResponsiveTable';
import { filterRowSx, StatusBadge } from '../../../components/ui';
import { t } from '../../../i18n';
import { fmtDate, fmtMoney, fmtNumber } from '../../../lib/format';
import { GRANT_STATE, type GrantFilter, type ItemPackage, type Named, type PackageGrant, PACKAGES_INVALIDATE, PACKAGES_ROOT, useItemPackages, usePackageGrants } from '../../../lib/itemPackages';
import { usePosMenu } from '../../../lib/posPanel';
import { useAccountMutation, useOnce } from '../../../lib/queries';
import { useDebounced } from '../../../lib/useDebounced';
import { DayField, todayKey } from '../finance/common';
import { FormDialog } from '../finance/gift/GroupDialogs';
import { MemberPicker, type PickedMember } from '../loyalty/MemberPicker';
import { BusinessPicker, NoUnits, usePosBusiness } from './common';
import { imageSrc } from '../../pos/CatalogPane';
import { PackageReport } from './PackageReport';

const NUM = { fontVariantNumeric: 'tabular-nums' } as const;
const touch = { minHeight: 44 };
const whole = (v: string, max: number) => /^\d+$/.test(v.trim()) && Number(v) >= 1 && Number(v) <= max;
type Pick = Named & { kind: 'category' | 'item' };

function PackageDialog({ pack: p, packages, businessId, onClose }: { pack: ItemPackage | null; packages: ItemPackage[]; businessId: string; onClose(): void }) {
  const menu = usePosMenu(businessId);
  const [item, setItem] = useState<Named | null>(p ? { id: p.menuItemId, name: p.name } : null);
  const [picks, setPicks] = useState<Pick[]>(p ? [...p.categories.map((c) => ({ ...c, kind: 'category' as const })), ...p.items.map((i) => ({ ...i, kind: 'item' as const }))] : []);
  const [quantity, setQuantity] = useState(p ? String(p.quantity) : '');
  const [daily, setDaily] = useState(p?.dailyLimit ? String(p.dailyLimit) : '');
  const [days, setDays] = useState(p?.validDays ? String(p.validDays) : '');
  const save = useAccountMutation((api, body: object) => (p ? api.put(`${PACKAGES_ROOT}/${p.id}`, body) : api.post(PACKAGES_ROOT, body)), PACKAGES_INVALIDATE);
  const once = useOnce(save);
  const sold = new Set(packages.map((x) => x.menuItemId));
  const items = (menu.data?.items ?? []).filter((i) => !i.archived).map((i) => ({ id: i.id, name: i.name }));
  const options: Pick[] = [...(menu.data?.categories ?? []).filter((c) => !c.archived).map((c) => ({ kind: 'category' as const, id: c.id, name: c.name })), ...items.filter((i) => i.id !== item?.id && !sold.has(i.id)).map((i) => ({ kind: 'item' as const, ...i }))];
  const problem = !item ? t('Paketin satılacağı ürünü seçin.')
    : !picks.length ? t('Paketle alınacak ürünü ya da kategoriyi seçin.')
      : !whole(quantity, 1000) ? t('Hak sayısı 1 ile 1000 arasında olmalı.')
        : daily.trim() && !whole(daily, 1000) ? t('Günlük sınır 1 ile 1000 arasında olmalı.')
          : days.trim() && !whole(days, 3650) ? t('Geçerlilik süresi 1 ile 3650 gün arasında olmalı.') : null;
  const ids = (kind: Pick['kind']) => picks.filter((x) => x.kind === kind).map((x) => x.id);
  const numeric = { htmlInput: { inputMode: 'numeric' as const, maxLength: 4 } };
  return (
    <FormDialog title={p ? t('Paketi düzenle') : t('Ürün paketi ekle')} submitLabel={t('Kaydet')} busy={save.isPending} disabled={!!problem} error={save.error ?? menu.error} onClose={onClose}
      onSubmit={() => once({ businessId, menuItemId: item!.id, itemIds: ids('item'), categoryIds: ids('category'), quantity: Number(quantity), dailyLimit: daily.trim() ? Number(daily) : null, validDays: days.trim() ? Number(days) : null }, onClose)}>
      <Autocomplete
        options={items.filter((i) => i.id === p?.menuItemId || !sold.has(i.id))} value={item} onChange={(_, v) => { setItem(v); if (v) setPicks((x) => x.filter((o) => o.id !== v.id)); }} loading={menu.isPending}
        getOptionLabel={(o) => o.name} getOptionKey={(o) => o.id} isOptionEqualToValue={(a, b) => a.id === b.id} noOptionsText={t('Ürün bulunamadı.')} loadingText={t('Yükleniyor…')}
        renderInput={(params) => <TextField {...params} required label={t('Satılan ürün')} helperText={t('Menüde "10 kahve" gibi ayrı bir ürün açın; paketin fiyatı ve görseli bu ürününkidir.')} />}
      />
      <Autocomplete
        multiple disableCloseOnSelect options={options} value={picks} onChange={(_, v) => setPicks(v)} loading={menu.isPending} groupBy={(o) => (o.kind === 'category' ? t('Kategoriler') : t('Ürünler'))}
        getOptionLabel={(o) => o.name} getOptionKey={(o) => o.kind + o.id} isOptionEqualToValue={(a, b) => a.kind === b.kind && a.id === b.id} noOptionsText={t('Ürün bulunamadı.')} loadingText={t('Yükleniyor…')}
        renderInput={(params) => <TextField {...params} label={t('Paketle alınanlar')} helperText={t('Kategori, alt kategorilerini de kapsar.')} />}
      />
      <TextField required label={t('Hak sayısı')} value={quantity} onChange={(e) => setQuantity(e.target.value)} slotProps={numeric} />
      <TextField label={t('Geçerlilik süresi (gün)')} value={days} onChange={(e) => setDays(e.target.value)} helperText={t('Boş bırakırsanız paket süresizdir.')} slotProps={numeric} />
      <TextField label={t('Günde en çok')} value={daily} onChange={(e) => setDaily(e.target.value)} helperText={t('Müşteri bir günde en çok bu kadar hak kullanır. Boş: sınır yok.')} slotProps={numeric} />
      {p && p.sold > 0 && <Alert severity="info">{t('Değişiklik bundan sonra satılan paketlerde geçer; satılmış paketler aynı kalır.')}</Alert>}
      {problem && <Typography variant="body2" color="text.secondary">{problem}</Typography>}
    </FormDialog>
  );
}

function PackageCard({ pack: p, onEdit, onArchive, onGrants }: { pack: ItemPackage; onEdit(): void; onArchive(): void; onGrants(): void }) {
  const rules = [
    t('{n} hak', { n: fmtNumber(p.quantity) }), p.validDays ? t('{n} gün geçerli', { n: fmtNumber(p.validDays) }) : t('Süresiz'),
    p.dailyLimit && t('Günde en çok {n}', { n: fmtNumber(p.dailyLimit) }),
  ].filter(Boolean).join(' · ');
  const stat = (label: string, value: string) => <Box key={label}><Typography variant="body2" color="text.secondary">{label}</Typography><Typography sx={NUM}>{value}</Typography></Box>;
  return (
    <Card variant="outlined" component="article" aria-label={p.name} sx={{ height: '100%', display: 'flex', flexDirection: 'column' }}>
      {p.imageUrl && <Box component="img" src={imageSrc(p.imageUrl)} alt="" loading="lazy" sx={{ width: '100%', height: 140, objectFit: 'cover' }} />}
      <CardContent sx={{ flex: 1 }}>
        <Stack direction="row" justifyContent="space-between" spacing={1}>
          <Typography component="h2" fontWeight={600} sx={{ overflowWrap: 'anywhere' }}>{p.name}</Typography>
          {p.archived ? <StatusBadge status="locked" label={t('Satışı kapalı')} /> : p.itemArchived && <StatusBadge status="critical" label={t('Ürünü menüde yok')} />}
        </Stack>
        <Typography variant="body2" color="text.secondary">{rules}</Typography>
        <Typography variant="body2" sx={{ my: 1, overflowWrap: 'anywhere' }}>{[...p.categories, ...p.items].map((x) => x.name).join(', ') || t('Seçilen ürünler menüden kalkmış')}</Typography>
        <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 1 }}>
          {stat(t('Fiyat'), p.price === null ? '–' : fmtMoney(p.price))}
          {!!p.separately && stat(t('Tek tek alınsa'), fmtMoney(p.separately))}
          {stat(t('Satılan'), fmtNumber(p.sold))}
          {stat(t('Kullanımda'), fmtNumber(p.activeCount))}
          {stat(t('Kalan hak'), fmtNumber(p.leftTotal))}
        </Box>
      </CardContent>
      <CardActions disableSpacing sx={{ flexWrap: 'wrap' }}>
        <Button sx={touch} onClick={onGrants} aria-label={t('{ad} paketini alanlar', { ad: p.name })}>{t('Alanlar')}</Button>
        {!p.archived && <Button sx={touch} onClick={onEdit}>{t('Düzenle')}</Button>}
        <Button sx={touch} color={p.archived ? 'primary' : 'error'} onClick={onArchive}>{p.archived ? t('Satışa aç') : t('Satışı kapat')}</Button>
      </CardActions>
    </Card>
  );
}

function GrantDialog({ grant: g, businessId, onClose }: { grant: PackageGrant; businessId: string; onClose(): void }) {
  const [until, setUntil] = useState(g.expiresOn ?? '');
  const [members, setMembers] = useState<PickedMember[]>([]);
  const [note, setNote] = useState('');
  const save = useAccountMutation((api, body: object) => api.patch(`${PACKAGES_ROOT}/grants/${g.id}`, body), PACKAGES_INVALIDATE);
  const once = useOnce(save);
  const body = { ...(until !== (g.expiresOn ?? '') ? { expiresOn: until || null } : {}), ...(members[0] ? { memberId: members[0].id } : {}) };
  const ends = !!until && until < todayKey();
  return (
    <FormDialog title={`${g.name} · ${g.member?.name ?? t('Müşterisi yok')}`} submitLabel={ends ? t('Paketi sonlandır') : t('Kaydet')} busy={save.isPending} disabled={!Object.keys(body).length || note.trim().length < 2} error={save.error} onClose={onClose}
      onSubmit={() => once({ ...body, note: note.trim() }, onClose)}>
      <Typography>{t('{left} hak kaldı, {used} hak kullanıldı.', { left: fmtNumber(g.left), used: fmtNumber(g.used) })}</Typography>
      <Stack direction="row" spacing={1} alignItems="center" useFlexGap flexWrap="wrap">
        <DayField label={t('Son gün')} value={until} onChange={setUntil} />
        {until ? <Button onClick={() => setUntil('')}>{t('Süresiz yap')}</Button> : <Typography variant="body2" color="text.secondary">{t('Süresiz')}</Typography>}
      </Stack>
      <Typography variant="body2" color="text.secondary">{t('Paketi sonlandırmak için geçmiş bir gün seçin. Kalan hakkın parası buradan ödenmez; kasada fişsiz iade yapın.')}</Typography>
      {ends && <Alert severity="warning">{t('Kaydedince müşteri kalan {n} hakkı kullanamaz.', { n: fmtNumber(g.left) })}</Alert>}
      {g.used === 0
        ? <MemberPicker businessId={businessId} value={members} onChange={setMembers} max={1} label={g.member ? t('Başka müşteriye geçir') : t('Müşteriyi seç')} />
        : <Typography variant="body2" color="text.secondary">{t('Hakkı kullanılmış paket başka müşteriye geçirilemez.')}</Typography>}
      <TextField required label={t('Neden')} value={note} onChange={(e) => setNote(e.target.value)} slotProps={{ htmlInput: { maxLength: 200 } }} />
    </FormDialog>
  );
}

const State = ({ g }: { g: PackageGrant }) => (g.member ? <StatusBadge status={GRANT_STATE[g.state].status} label={t(GRANT_STATE[g.state].label)} /> : <StatusBadge status="critical" label={t('Müşterisi yok')} />);
const lastDay = (g: PackageGrant) => (!g.expiresOn ? t('Süresiz') : g.state === 'ACTIVE' && g.daysLeft !== null ? `${fmtDate(g.expiresOn)} · ${g.daysLeft === 0 ? t('Bugün son gün') : t('{n} gün kaldı', { n: fmtNumber(g.daysLeft) })}` : fmtDate(g.expiresOn));

function GrantsTab({ businessId, packages, packageId, onPackage }: { businessId: string; packages: ItemPackage[]; packageId: string; onPackage(id: string): void }) {
  const [state, setState] = useState<GrantFilter | ''>('');
  const [search, setSearch] = useState('');
  const [paging, setPaging] = useState({ key: '', page: 0 });
  const [open, setOpen] = useState<PackageGrant | null>(null);
  const filter = { businessId, packageId, state, q: useDebounced(search.trim(), 300) };
  const key = JSON.stringify(filter);
  const q = usePackageGrants({ ...filter, page: paging.key === key ? paging.page : 0 });
  const counts = q.data?.counts;
  const states: [GrantFilter | '', string][] = [
    ['', t('Hepsi')], ['ACTIVE', t('Kullanımda')], ['SOON', t('Süresi yaklaşan')], ['USED', t('Hakkı bitti')], ['EXPIRED', t('Süresi doldu')], ['UNASSIGNED', t('Müşterisi yok')], ['SUSPENDED', t('Askıda')],
  ];
  const left = (g: PackageGrant) => t('{left} / {total}', { left: fmtNumber(g.left), total: fmtNumber(g.total) });
  const pages = q.data ? Math.ceil(q.data.count / q.data.pageSize) : 0;
  const all = { select: { displayEmpty: true }, inputLabel: { shrink: true } };
  return (
    <>
      {!!counts?.UNASSIGNED && state !== 'UNASSIGNED' && (
        <Alert severity="warning" sx={{ mb: 2 }} action={<Button color="inherit" onClick={() => setState('UNASSIGNED')}>{t('Göster')}</Button>}>
          {t('{n} paketin müşterisi yok. İnternet yokken ya da telefondan üyesiz ödenmiş; müşterisini seçin.', { n: fmtNumber(counts.UNASSIGNED) })}
        </Alert>
      )}
      <Stack direction="row" spacing={1.5} useFlexGap flexWrap="wrap" sx={{ mb: 2, ...filterRowSx }} role="group" aria-label={t('Süzgeçler')}>
        <TextField select size="small" label={t('Durum')} value={state} onChange={(e) => setState(e.target.value as typeof state)} slotProps={all}>
          {states.map(([v, label]) => <MenuItem key={v} value={v}>{label}{counts ? ` (${fmtNumber(counts[v || 'ALL'])})` : ''}</MenuItem>)}
        </TextField>
        <TextField select size="small" label={t('Paket|ürünpaketi')} value={packages.some((p) => p.id === packageId) ? packageId : ''} onChange={(e) => onPackage(e.target.value)} slotProps={all}>
          <MenuItem value="">{t('Hepsi')}</MenuItem>
          {packages.map((p) => <MenuItem key={p.id} value={p.id}>{p.name}</MenuItem>)}
        </TextField>
        <TextField size="small" label={t('Müşteri ara')} placeholder={t('Ad, kart kodu ya da adisyon no')} value={search} onChange={(e) => setSearch(e.target.value)} slotProps={{ htmlInput: { maxLength: 60 } }} />
      </Stack>
      <ResponsiveTable
        label={t('Satılan paketler')} rows={q.data?.grants ?? []} rowKey={(g) => g.id} loading={q.isPending} error={q.error} onRetry={() => void q.refetch()}
        empty={<EmptyState title={state || packageId || search.trim() ? t('Süzgece uyan paket yok') : t('Henüz paket satılmadı')} text={t('Kasada müşteriyi ekleyip paketi ürün olarak satınca burada görünür.')} />}
        card={(g) => ({ label: `${g.name} ${g.member?.name ?? ''}`, title: g.member?.name ?? t('Müşterisi yok'), subtitle: g.name, amount: left(g), badge: <State g={g} />, fields: [{ label: t('Son gün'), value: lastDay(g) }, { label: t('Satış'), value: `${fmtDate(g.soldAt)} · #${g.ticketNumber}` }], onOpen: () => setOpen(g) })}
      >
        <TableContainer>
          <Table size="small" aria-label={t('Satılan paketler')}>
            <TableHead><TableRow><TableCell>{t('Müşteri')}</TableCell><TableCell>{t('Paket|ürünpaketi')}</TableCell><TableCell align="right">{t('Kalan hak')}</TableCell><TableCell>{t('Son gün')}</TableCell><TableCell>{t('Satış')}</TableCell><TableCell>{t('Durum')}</TableCell><TableCell /></TableRow></TableHead>
            <TableBody>
              {q.data?.grants.map((g) => (
                <TableRow key={g.id} hover>
                  <TableCell>{g.member?.name ?? '–'}</TableCell>
                  <TableCell>{g.name}</TableCell>
                  <TableCell align="right" sx={NUM}>{left(g)}</TableCell>
                  <TableCell>{lastDay(g)}</TableCell>
                  <TableCell>{fmtDate(g.soldAt)} · #{g.ticketNumber} · {g.branch.name}</TableCell>
                  <TableCell><State g={g} /></TableCell>
                  <TableCell align="right"><Button size="small" onClick={() => setOpen(g)} aria-label={t('{ad} paketini düzenle', { ad: `${g.member?.name ?? ''} ${g.name}`.trim() })}>{t('Düzenle')}</Button></TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      </ResponsiveTable>
      {pages > 1 && <Pagination sx={{ mt: 2 }} count={pages} page={q.data!.page + 1} onChange={(_, p) => setPaging({ key, page: p - 1 })} />}
      {open && <GrantDialog grant={open} businessId={businessId} onClose={() => setOpen(null)} />}
    </>
  );
}

export function ItemPackagesPage() {
  const { units, businessId, setBusinessId } = usePosBusiness();
  const [params, setParams] = useSearchParams();
  const packageId = params.get('paket') ?? '';
  const [editing, setEditing] = useState<ItemPackage | 'new' | null>(null);
  const [archiving, setArchiving] = useState<ItemPackage | null>(null);
  const list = useItemPackages(businessId);
  const asked = params.get('sekme');
  // Rapor ucu olmayan eski sunucuda sekme çıkmaz.
  const tab = asked === 'satilan' || (asked === 'rapor' && list.data?.report) ? asked : 'paketler';
  const archive = useAccountMutation((api, p: ItemPackage) => api.post(`${PACKAGES_ROOT}/${p.id}/archive`, { archived: !p.archived }), PACKAGES_INVALIDATE);
  const packages = list.data?.packages ?? [];
  const go = (sekme: string, paket = '') => setParams((old) => {
    const next = new URLSearchParams(old);
    next.set('sekme', sekme);
    if (paket) next.set('paket', paket); else next.delete('paket');
    return next;
  }, { replace: true });
  if (!businessId) return units.query.isPending ? <Loading /> : <NoUnits />;
  return (
    <>
      <PageHeader title={t('Ürün paketleri')} subtitle={t('Müşteri "10 kahve" gibi bir paketi baştan öder, sonraki gelişlerinde ürünü paketinden alır.')}
        action={<Button variant="contained" startIcon={<AddIcon />} onClick={() => setEditing('new')}>{t('Ürün paketi ekle')}</Button>} />
      <Box sx={{ mb: 2 }}><BusinessPicker businesses={units.businesses} value={businessId} onChange={(id) => { setBusinessId(id); go(tab); }} /></Box>
      <Tabs value={tab} onChange={(_, v: string) => go(v)} variant="scrollable" sx={{ mb: 2 }} aria-label={t('Ürün paketleri')} data-tour="pos-urun-paketi-sekmeler">
        <Tab value="paketler" label={t('Paketler|ürünpaketi')} />
        <Tab value="satilan" label={t('Satılan paketler')} />
        {list.data?.report && <Tab value="rapor" label={t('Rapor')} />}
      </Tabs>
      {tab === 'satilan' ? <GrantsTab key={businessId} businessId={businessId} packages={packages} packageId={packageId} onPackage={(id) => go('satilan', id)} />
        : tab === 'rapor' ? <PackageReport key={businessId} businessId={businessId} />
        : list.isPending ? <Loading />
          : !list.data ? <ErrorAlert error={list.error} onRetry={() => void list.refetch()} />
            : !packages.length ? <EmptyState title={t('Henüz ürün paketi yok')} text={t('Önce katalogda paketi ürün olarak açın, sonra burada kaç hak verdiğini seçin.')} />
              : (
                <Grid container spacing={2}>
                  {packages.map((p) => <Grid key={p.id} size={{ xs: 12, sm: 6, lg: 4 }}><PackageCard pack={p} onEdit={() => setEditing(p)} onArchive={() => setArchiving(p)} onGrants={() => go('satilan', p.id)} /></Grid>)}
                </Grid>
              )}
      {editing && <PackageDialog pack={editing === 'new' ? null : editing} packages={packages} businessId={businessId} onClose={() => setEditing(null)} />}
      {archiving && (
        <ConfirmDialog open title={archiving.archived ? t('Paket yeniden satılsın mı?') : t('Paketin satışı kapatılsın mı?')}
          text={archiving.archived ? t('Bundan sonra satılınca yeniden hak verir.') : t('Ürün menüde kalır ama satılınca hak vermez; ürünü katalogdan da kaldırın. Satılmış paketler süresine kadar kullanılır.')}
          confirmLabel={archiving.archived ? t('Satışa aç') : t('Satışı kapat')} busy={archive.isPending} error={archive.error} onConfirm={() => archive.mutate(archiving, { onSuccess: () => setArchiving(null) })} onClose={() => { archive.reset(); setArchiving(null); }} />
      )}
    </>
  );
}
