import AddIcon from '@mui/icons-material/Add';
import DoneIcon from '@mui/icons-material/CheckCircle';
import TodoIcon from '@mui/icons-material/RadioButtonUnchecked';
import ArchiveIcon from '@mui/icons-material/ArchiveOutlined';
import EditIcon from '@mui/icons-material/EditOutlined';
import CopyIcon from '@mui/icons-material/ContentCopyOutlined';
import QuietIcon from '@mui/icons-material/NotificationsPausedOutlined';
import HoursIcon from '@mui/icons-material/ScheduleOutlined';
import PlaceIcon from '@mui/icons-material/PlaceOutlined';
import UnarchiveIcon from '@mui/icons-material/UnarchiveOutlined';
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Grid,
  IconButton,
  Link,
  MenuItem,
  Stack,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import { FormEvent, useMemo, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import type { Branch, BranchSalesTarget, Business, SalesSource } from '../../api/types';
import { ApiError } from '../../api/client';
import { ConfirmDialog, EmptyState, ErrorAlert, Loading, PageHeader } from '../../components/common';
import { Meter, StatTile } from '../../components/ui';
import { fmtDateTime, fmtLongDay } from '../../lib/format';
import { can, isOwner } from '../../lib/permissions';
import { useAccountMutation, useBranches, useBusinesses, useKiosks, useMembers } from '../../lib/queries';
import { useAccess, useSession } from '../../lib/session';
import { BranchCopyDialog } from './BranchCopyDialog';
import { BranchFields } from './BranchFields';
import { BranchQuietDialog } from './BranchQuietDialog';
import { BusinessModelDialog } from './BusinessModelSwitch';
import { hasBranches } from '../../lib/businessModel';
import { WorkingHoursDialog } from './settings/WorkingHoursDialog';
import { arrangeBranches, BRANCH_SORTS, branchReadiness, countDone, readinessPct, type BranchSort, type ReadinessCheck } from './branchInsights';
import { t as translate } from '../../i18n';

/** Şube sınırına takılınca sahibe abonelik bağlantısı gösterir; diğer hatalar olduğu gibi. */
export function BranchError({ error, owner }: { error: unknown; owner: boolean }) {
  if (error instanceof ApiError && error.code === 'BRANCH_LIMIT') {
    return (
      <Alert
        severity="warning"
        sx={{ mb: 2 }}
        action={
          owner ? (
            <Button color="inherit" size="small" component={RouterLink} to="/panel/abonelik">
              {translate('Aboneliğe git')}
            </Button>
          ) : undefined
        }
      >
        {error.message}
      </Alert>
    );
  }
  return <ErrorAlert error={error} />;
}

export type BranchForm = { businessId: string; name: string; address: string; latitude: string; longitude: string; geofenceRadiusM: string; city?: string; district?: string };

export function parseCoord(v: string): number | null | 'invalid' {
  const t = v.trim().replace(',', '.');
  if (!t) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : 'invalid';
}

export function validateBranch(f: BranchForm) {
  const errors: Partial<Record<keyof BranchForm, string>> = {};
  if (!f.businessId) errors.businessId = translate('İşletme seçin.');
  if (f.name.trim().length < 2) errors.name = translate('Şube adını yazın.');
  const lat = parseCoord(f.latitude);
  const lng = parseCoord(f.longitude);
  if (lat === 'invalid' || (typeof lat === 'number' && Math.abs(lat) > 90)) errors.latitude = translate('Enlem -90 ile 90 arasında olmalı.');
  if (lng === 'invalid' || (typeof lng === 'number' && Math.abs(lng) > 180)) errors.longitude = translate('Boylam -180 ile 180 arasında olmalı.');
  if ((lat === null) !== (lng === null)) errors.longitude = translate('Enlem ve boylamı birlikte girin.');
  if (f.geofenceRadiusM.trim()) {
    const r = Number(f.geofenceRadiusM);
    if (!Number.isInteger(r) || r < 10 || r > 5000) errors.geofenceRadiusM = translate('10 ile 5000 metre arasında bir tam sayı olmalı.');
  }
  return errors;
}

export function branchBody(f: BranchForm, editing: boolean) {
  const lat = parseCoord(f.latitude);
  const lng = parseCoord(f.longitude);
  const clear = editing ? null : undefined;
  return {
    ...(editing ? {} : { businessId: f.businessId }),
    name: f.name.trim(),
    address: f.address.trim() || clear,
    ...(f.city === undefined ? {} : { city: f.city.trim() || clear }),
    ...(f.district === undefined ? {} : { district: f.district.trim() || clear }),
    latitude: typeof lat === 'number' ? lat : clear,
    longitude: typeof lng === 'number' ? lng : clear,
    geofenceRadiusM: f.geofenceRadiusM.trim() ? Number(f.geofenceRadiusM) : clear,
  };
}

export function BranchesPage() {
  const { data: access } = useAccess();
  const businesses = useBusinesses(can(access, 'BUSINESS_VIEW'));
  const branches = useBranches();
  const [filter, setFilter] = useState('');
  const [editing, setEditing] = useState<Branch | 'new' | null>(null);
  const [archiving, setArchiving] = useState<Branch | null>(null);
  const [quiet, setQuiet] = useState<Branch | null>(null);
  const [copying, setCopying] = useState<Branch | null>(null);
  const [hoursOf, setHoursOf] = useState<string | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const { api, accountId } = useSession();
  const archived = useQuery({
    queryKey: ['branches', accountId, 'archived'],
    queryFn: () => api.get<Branch[]>('/branches?archived=true'),
    enabled: !!accountId && showArchived,
  });
  // Şehri tanıyan sunucu şube kopyalamayı ve kart özetini de bilir. Özet, seçicilerin ortak listesine karışmaz.
  const supportsCopy = !!branches.data?.some((b) => 'city' in b);
  const summary = useQuery({
    queryKey: ['branches', accountId, 'summary'],
    queryFn: () => api.get<Branch[]>('/branches?summary=true'),
    enabled: !!accountId && supportsCopy,
  });
  const summaryOf = (id: string) => summary.data?.find((b) => b.id === id);
  const nextPayment = summary.data?.find((b) => b.nextPaymentAt)?.nextPaymentAt;
  const archive = useAccountMutation<string>((a, id) => a.post(`/branches/${id}/archive`), ['branches', 'billing']);
  const restore = useAccountMutation<string>((a, id) => a.post(`/branches/${id}/restore`), ['branches', 'billing']);
  const owner = isOwner(access);
  const canCreate = can(access, 'BRANCH_CREATE');
  const canUpdate = can(access, 'BRANCH_UPDATE');
  // Tek işletmede ikinci şube: önce çok şubeliye geçiş onayı, sonra şube formu.
  const single = !hasBranches(access);
  const [switching, setSwitching] = useState<'new' | Branch | null>(null);
  const toMulti = useAccountMutation((a) => a.put('/account/business-model', { businessModel: 'MULTI_BRANCH', expected: 'SINGLE' }), ['access']);
  const bizName = (id: string) => businesses.data?.find((b) => b.id === id)?.name;
  // Hazırlık maddeleri: yetki ya da modül yoksa o kaynak hiç sorulmaz, madde de gösterilmez.
  const members = useMembers(can(access, 'MEMBER_VIEW'));
  const sources = useQuery({
    queryKey: ['sales-sources', accountId],
    queryFn: () => api.get<SalesSource[]>('/sales-sources'),
    enabled: !!accountId && can(access, 'SALES_MANAGE'),
  });
  const targets = useQuery({
    queryKey: ['sales-targets', accountId],
    queryFn: () => api.get<BranchSalesTarget[]>('/sales-targets'),
    enabled: !!accountId && can(access, 'SALES_VIEW'),
  });
  const kiosks = useKiosks(undefined, can(access, 'ATTENDANCE_MANAGE'));
  const ctx = {
    members: members.isSuccess ? members.data : undefined,
    sources: sources.isSuccess ? sources.data : undefined,
    targets: targets.isSuccess ? targets.data : undefined,
    kiosks: kiosks.isSuccess ? kiosks.data : undefined,
  };
  const [q, setQ] = useState('');
  const [sort, setSort] = useState<BranchSort>('name');
  const scoped = (branches.data ?? []).filter((b) => !filter || b.businessId === filter);
  const rows = useMemo(
    () =>
      scoped.map((branch) => {
        const checks = branchReadiness(branch, ctx);
        return { branch, checks, pct: readinessPct(checks) };
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [branches.data, filter, members.data, sources.data, targets.data, kiosks.data],
  );
  const list = arrangeBranches(rows, q, sort);

  return (
    <>
      <PageHeader
        title={translate('Şubeler')}
        subtitle={translate('Adres ve konum, personelin giriş-çıkışında kullanılacak.')}
        action={
          canCreate && (
            <Button variant="contained" startIcon={<AddIcon />} onClick={() => (single ? setSwitching('new') : setEditing('new'))}>
              {translate('Şube ekle')}
            </Button>
          )
        }
      />
      {switching && (
        <BusinessModelDialog
          to="MULTI_BRANCH"
          busy={toMulti.isPending}
          error={toMulti.error}
          onClose={() => { setSwitching(null); toMulti.reset(); }}
          onConfirm={() => {
            const next = () => {
              setSwitching(null);
              if (switching === 'new') setEditing('new');
              else setCopying(switching);
            };
            // Sahip türü hemen çevirir; diğer yetkililerde şube kaydedilince sunucu çevirir.
            if (owner) toMulti.mutate(undefined, { onSuccess: next });
            else next();
          }}
        />
      )}
      {(businesses.data?.length ?? 0) > 1 && (
        <TextField select label={translate('İşletme')} value={filter} onChange={(e) => setFilter(e.target.value)} sx={{ mb: 2, maxWidth: 320 }}>
          <MenuItem value="">{translate('Bütün işletmeler')}</MenuItem>
          {businesses.data!.map((b) => (
            <MenuItem key={b.id} value={b.id}>
              {b.name}
            </MenuItem>
          ))}
        </TextField>
      )}
      <ErrorAlert error={branches.error} />
      {rows.length > 0 && <BranchTiles rows={rows} businesses={new Set(rows.map((r) => r.branch.businessId)).size} />}
      {nextPayment && (
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          {translate('Sonraki abonelik ödemesi: {tarih}', { tarih: fmtLongDay(nextPayment) })}
        </Typography>
      )}
      {rows.length > 3 && (
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} sx={{ mb: 2 }} data-tour="c-sube-ara">
          <TextField size="small" label={translate('Şube ara')} value={q} onChange={(e) => setQ(e.target.value)} sx={{ minWidth: 220 }} />
          <TextField size="small" select label={translate('Sırala')} value={sort} onChange={(e) => setSort(e.target.value as BranchSort)} sx={{ minWidth: 200 }}>
            {BRANCH_SORTS.map((o) => (
              <MenuItem key={o.value} value={o.value}>
                {translate(o.label)}
              </MenuItem>
            ))}
          </TextField>
        </Stack>
      )}
      {branches.isPending ? (
        <Loading />
      ) : rows.length === 0 ? (
        <EmptyState title={translate('Şube yok')} text={canCreate ? translate('İlk şubenizi ekleyin.') : undefined} />
      ) : list.length === 0 ? (
        <EmptyState title={translate('Eşleşen şube yok')} text={translate('Aramayı değiştirin.')} />
      ) : (
        <Grid container spacing={2} data-tour="c-sube-kartlar">
          {list.map(({ branch: b, checks, pct }) => (
            <Grid key={b.id} size={{ xs: 12, sm: 6, lg: 4 }}>
              <Card sx={{ height: '100%' }}>
                <CardContent>
                  {/* Uzun adda düğmeler alt satıra iner; dar sütunda üst üste yığılmaz. */}
                  <Stack direction="row" flexWrap="wrap" justifyContent="space-between" alignItems="flex-start">
                    <Box sx={{ minWidth: 0 }}>
                      <Typography variant="h6" component="h2">
                        {b.name}
                      </Typography>
                      {bizName(b.businessId) && (
                        <Typography variant="body2" color="text.secondary">
                          {bizName(b.businessId)}
                        </Typography>
                      )}
                    </Box>
                    {(canUpdate || (canCreate && supportsCopy)) && (
                      <Stack direction="row" sx={{ marginInlineStart: 'auto' }}>
                        {canCreate && supportsCopy && (
                          <Tooltip title={translate('Kopyala')}>
                            <IconButton size="small" onClick={() => (single ? setSwitching(b) : setCopying(b))} aria-label={translate('{name} şubesini kopyala', { name: b.name })}>
                              <CopyIcon fontSize="small" />
                            </IconButton>
                          </Tooltip>
                        )}
                        {canUpdate && (<>
                        <Tooltip title={translate('Düzenle')}>
                          <IconButton size="small" onClick={() => setEditing(b)} aria-label={translate('{name} düzenle', { name: b.name })}>
                            <EditIcon fontSize="small" />
                          </IconButton>
                        </Tooltip>
                        <Tooltip title={translate('Çalışma saatleri|şube')}>
                          <IconButton size="small" onClick={() => setHoursOf(b.id)} aria-label={translate('{name} çalışma saatleri', { name: b.name })}>
                            <HoursIcon fontSize="small" />
                          </IconButton>
                        </Tooltip>
                        <Tooltip title={translate('Sessiz saatler')}>
                          <IconButton size="small" onClick={() => setQuiet(b)} aria-label={translate('{name} sessiz saatler', { name: b.name })}>
                            <QuietIcon fontSize="small" />
                          </IconButton>
                        </Tooltip>
                        <Tooltip title={translate('Arşivle')}>
                          <IconButton size="small" onClick={() => setArchiving(b)} aria-label={translate('{name} arşivle', { name: b.name })}>
                            <ArchiveIcon fontSize="small" />
                          </IconButton>
                        </Tooltip>
                        </>)}
                      </Stack>
                    )}
                  </Stack>
                  <Stack direction="row" spacing={1} alignItems="flex-start" sx={{ mt: 1.5 }}>
                    <PlaceIcon fontSize="small" color={b.address ? 'action' : 'disabled'} />
                    <Typography variant="body2" color={b.address ? 'text.primary' : 'text.secondary'}>
                      {b.address ?? translate('Adres girilmedi')}
                      {(b.district || b.city) && ` · ${[b.district, b.city].filter(Boolean).join(', ')}`}
                      {b.latitude != null && b.geofenceRadiusM ? ` · ${translate('{metre} m çember', { metre: b.geofenceRadiusM })}` : ''}
                    </Typography>
                  </Stack>
                  {summaryOf(b.id)?.lastSaleAt !== undefined && (
                    <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
                      {translate('Son satış')}: {summaryOf(b.id)!.lastSaleAt ? fmtDateTime(summaryOf(b.id)!.lastSaleAt!) : translate('Henüz satış yok')}
                    </Typography>
                  )}
                  <Readiness name={b.name} checks={checks} pct={pct} onLocate={canUpdate ? () => setEditing(b) : undefined} />
                </CardContent>
              </Card>
            </Grid>
          ))}
        </Grid>
      )}
      {canUpdate && (
        <Stack sx={{ mt: 3 }} spacing={1.5}>
          <Button sx={{ alignSelf: 'flex-start' }} onClick={() => setShowArchived(!showArchived)}>
            {showArchived ? translate('Arşivi gizle') : translate('Arşivdeki şubeler')}
          </Button>
          {showArchived && (
            <>
              <BranchError error={restore.error} owner={owner} />
              {archived.isPending ? (
                <Loading />
              ) : (archived.data ?? []).length === 0 ? (
                <Typography color="text.secondary">{translate('Arşivde şube yok.')}</Typography>
              ) : (
                archived.data!.map((b) => (
                  <Card key={b.id} variant="outlined">
                    <CardContent sx={{ display: 'flex', alignItems: 'center', gap: 2, '&:last-child': { pb: 2 } }}>
                      <Typography sx={{ flex: 1 }}>
                        {b.name}
                        {bizName(b.businessId) ? ` · ${bizName(b.businessId)}` : ''}
                      </Typography>
                      <Button startIcon={<UnarchiveIcon />} disabled={restore.isPending} onClick={() => restore.mutate(b.id)}>
                        {translate('Geri aç')}
                      </Button>
                    </CardContent>
                  </Card>
                ))
              )}
            </>
          )}
        </Stack>
      )}
      <ConfirmDialog
        open={!!archiving}
        title={translate('Şubeyi arşivle')}
        text={translate('{sube} arşive alınacak. Kayıtları silinmez; şube listelerde görünmez ve şube sınırına sayılmaz. İstediğiniz zaman geri açabilirsiniz.', { sube: archiving?.name ?? '' })}
        confirmLabel={translate('Arşivle')}
        busy={archive.isPending}
        error={archive.error}
        onConfirm={() => archive.mutate(archiving!.id, { onSuccess: () => setArchiving(null) })}
        onClose={() => {
          archive.reset();
          setArchiving(null);
        }}
      />
      {copying && <BranchCopyDialog source={copying} owner={owner} onClose={() => setCopying(null)} />}
      {quiet && <BranchQuietDialog branch={quiet} onClose={() => setQuiet(null)} />}
      {hoursOf && <WorkingHoursDialog branchId={hoursOf} onClose={() => setHoursOf(null)} />}
      {editing && (
        <BranchDialog
          owner={owner}
          places={editing === 'new' ? supportsCopy : 'city' in editing}
          branch={editing === 'new' ? null : editing}
          businesses={businesses.data ?? []}
          defaultBusinessId={filter || (businesses.data?.length === 1 ? businesses.data[0].id : '')}
          onClose={() => setEditing(null)}
        />
      )}
    </>
  );
}

/** Üstteki kartlar: şube sayısı ve hazırlık maddelerini tamamlayan şube sayıları. */
function BranchTiles({ rows, businesses }: { rows: { checks: ReadinessCheck[]; pct: number }[]; businesses: number }) {
  const all = rows.map((r) => r.checks);
  const ready = rows.filter((r) => r.pct === 100).length;
  const tiles: { label: string; key: ReadinessCheck['key']; note: string }[] = [
    { label: translate('Konumla giriş-çıkış'), key: 'location', note: translate('konumu ve çemberi tanımlı şube') },
    { label: translate('Personeli olan'), key: 'staff', note: translate('en az bir kişinin bağlı olduğu şube') },
    { label: translate('Satış verisi gelen'), key: 'sales', note: translate('kasadan ya da dosyadan satış gelen şube') },
  ];
  return (
    <Grid container spacing={1.5} sx={{ mb: 2 }}>
      <Grid size={{ xs: 6, md: 3 }}>
        <StatTile
          label={translate('Şube')}
          value={rows.length}
          trend={ready < rows.length ? 'bad' : 'good'}
          note={`${businesses > 1 ? `${translate('{n} işletmede', { n: businesses })} · ` : ''}${ready === rows.length ? translate('hepsi hazır') : translate('{n} şubede eksik var', { n: rows.length - ready })}`}
        />
      </Grid>
      {tiles.map((t) => {
        const c = countDone(all, t.key);
        if (!c) return null;
        return (
          <Grid key={t.key} size={{ xs: 6, md: 3 }}>
            <StatTile label={t.label} value={`${c.done}/${c.of}`} trend={c.done < c.of ? 'bad' : 'neutral'} note={t.note} />
          </Grid>
        );
      })}
    </Grid>
  );
}

/** Şube kartındaki hazırlık: oran çubuğu ve madde madde ne eksik. */
function Readiness({ name, checks, pct, onLocate }: { name: string; checks: ReadinessCheck[]; pct: number; onLocate?: () => void }) {
  return (
    <Box sx={{ mt: 2 }}>
      <Stack direction="row" justifyContent="space-between" sx={{ mb: 0.5 }}>
        <Typography variant="body2" fontWeight={600}>
          {translate('Hazırlık')}
        </Typography>
        <Typography variant="body2" color="text.secondary">
          %{pct}
        </Typography>
      </Stack>
      <Meter value={pct} max={100} label={translate('{name} hazırlık', { name })} height={6} />
      <Box component="ul" aria-label={translate('{name} hazırlık maddeleri', { name })} sx={{ listStyle: 'none', m: 0, p: 0, mt: 1.25 }}>
        {checks.map((c) => (
          <Box component="li" key={c.key} sx={{ display: 'flex', alignItems: 'flex-start', gap: 1, py: 0.4 }}>
            {c.done ? <DoneIcon fontSize="small" color="success" /> : <TodoIcon fontSize="small" color="disabled" />}
            <Typography variant="body2" sx={{ flex: 1 }}>
              <Box component="span" fontWeight={600}>
                {c.label}:
              </Box>{' '}
              <Box component="span" color={c.done ? 'text.primary' : 'text.secondary'}>
                {c.text}
              </Box>
            </Typography>
            {!c.done && c.key === 'location' && onLocate && (
              <Link component="button" type="button" variant="body2" onClick={onLocate}>
                {translate('Konum ekle')}
              </Link>
            )}
            {!c.done && c.link && (
              <Link component={RouterLink} to={c.link} variant="body2">
                {translate('Aç')}
              </Link>
            )}
          </Box>
        ))}
      </Box>
    </Box>
  );
}

function BranchDialog({ branch, businesses, defaultBusinessId, owner, places, onClose }: { /** Sunucu şehir ve ilçeyi tanıyor. */ places: boolean; branch: Branch | null; businesses: Business[]; defaultBusinessId: string; owner: boolean; onClose(): void }) {
  const [f, setF] = useState<BranchForm>(
    branch
      ? {
          businessId: branch.businessId,
          name: branch.name,
          address: branch.address ?? '',
          latitude: branch.latitude?.toString() ?? '',
          longitude: branch.longitude?.toString() ?? '',
          geofenceRadiusM: branch.geofenceRadiusM?.toString() ?? '',
          ...(places ? { city: branch.city ?? '', district: branch.district ?? '' } : {}),
        }
      : { businessId: defaultBusinessId, name: '', address: '', latitude: '', longitude: '', geofenceRadiusM: '100', ...(places ? { city: '', district: '' } : {}) },
  );
  const [touched, setTouched] = useState(false);
  const errors = validateBranch(f);
  const show = (k: keyof BranchForm) => (touched ? errors[k] : undefined);
  const save = useAccountMutation<BranchForm>(
    (api, form) => (branch ? api.patch(`/branches/${branch.id}`, branchBody(form, true)) : api.post('/branches', branchBody(form, false))),
    ['branches', 'access'],
  );
  const set = (k: keyof BranchForm) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });

  function submit(e: FormEvent) {
    e.preventDefault();
    setTouched(true);
    if (Object.keys(errors).length) return;
    save.mutate(f, { onSuccess: onClose });
  }

  return (
    <Dialog open onClose={save.isPending ? undefined : onClose} fullWidth maxWidth="sm">
      <form onSubmit={submit} noValidate>
        <DialogTitle>{branch ? translate('Şubeyi düzenle') : translate('Yeni şube')}</DialogTitle>
        <DialogContent>
          <BranchError error={save.error} owner={owner} />
          <Stack spacing={2} sx={{ pt: 1 }}>
            {!branch && (
              <TextField select label={translate('İşletme')} value={f.businessId} onChange={set('businessId')} error={!!show('businessId')} helperText={show('businessId')}>
                {businesses.map((b) => (
                  <MenuItem key={b.id} value={b.id}>
                    {b.name}
                  </MenuItem>
                ))}
              </TextField>
            )}
            <BranchFields f={f} setF={setF} error={show} places={places} />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose} disabled={save.isPending}>{translate('Vazgeç')}</Button>
          <Button type="submit" variant="contained" disabled={save.isPending}>
            {translate('Kaydet')}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
