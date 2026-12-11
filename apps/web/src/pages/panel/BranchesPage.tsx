import AddIcon from '@mui/icons-material/Add';
import ArchiveIcon from '@mui/icons-material/ArchiveOutlined';
import EditIcon from '@mui/icons-material/EditOutlined';
import MyLocationIcon from '@mui/icons-material/MyLocation';
import QuietIcon from '@mui/icons-material/NotificationsPausedOutlined';
import PlaceIcon from '@mui/icons-material/PlaceOutlined';
import UnarchiveIcon from '@mui/icons-material/UnarchiveOutlined';
import {
  Alert,
  Button,
  Card,
  CardContent,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Grid,
  IconButton,
  InputAdornment,
  MenuItem,
  Stack,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import { FormEvent, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import type { Branch, Business } from '../../api/types';
import { ApiError } from '../../api/client';
import { ConfirmDialog, EmptyState, ErrorAlert, Loading, PageHeader } from '../../components/common';
import { can, isOwner } from '../../lib/permissions';
import { useAccountMutation, useBranches, useBusinesses } from '../../lib/queries';
import { useAccess, useSession } from '../../lib/session';
import { BranchQuietDialog } from './BranchQuietDialog';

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
              Aboneliğe git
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

type Form = { businessId: string; name: string; address: string; latitude: string; longitude: string; geofenceRadiusM: string };

export function parseCoord(v: string): number | null | 'invalid' {
  const t = v.trim().replace(',', '.');
  if (!t) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : 'invalid';
}

export function validateBranch(f: Form) {
  const errors: Partial<Record<keyof Form, string>> = {};
  if (!f.businessId) errors.businessId = 'İşletme seçin.';
  if (f.name.trim().length < 2) errors.name = 'Şube adını yazın.';
  const lat = parseCoord(f.latitude);
  const lng = parseCoord(f.longitude);
  if (lat === 'invalid' || (typeof lat === 'number' && Math.abs(lat) > 90)) errors.latitude = 'Enlem -90 ile 90 arasında olmalı.';
  if (lng === 'invalid' || (typeof lng === 'number' && Math.abs(lng) > 180)) errors.longitude = 'Boylam -180 ile 180 arasında olmalı.';
  if ((lat === null) !== (lng === null)) errors.longitude = 'Enlem ve boylamı birlikte girin.';
  if (f.geofenceRadiusM.trim()) {
    const r = Number(f.geofenceRadiusM);
    if (!Number.isInteger(r) || r < 10 || r > 5000) errors.geofenceRadiusM = '10 ile 5000 metre arasında bir tam sayı olmalı.';
  }
  return errors;
}

export function branchBody(f: Form, editing: boolean) {
  const lat = parseCoord(f.latitude);
  const lng = parseCoord(f.longitude);
  const clear = editing ? null : undefined;
  return {
    ...(editing ? {} : { businessId: f.businessId }),
    name: f.name.trim(),
    address: f.address.trim() || clear,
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
  const [showArchived, setShowArchived] = useState(false);
  const { api, accountId } = useSession();
  const archived = useQuery({
    queryKey: ['branches', accountId, 'archived'],
    queryFn: () => api.get<Branch[]>('/branches?archived=true'),
    enabled: !!accountId && showArchived,
  });
  const archive = useAccountMutation<string>((a, id) => a.post(`/branches/${id}/archive`), ['branches', 'billing']);
  const restore = useAccountMutation<string>((a, id) => a.post(`/branches/${id}/restore`), ['branches', 'billing']);
  const owner = isOwner(access);
  const canCreate = can(access, 'BRANCH_CREATE');
  const canUpdate = can(access, 'BRANCH_UPDATE');
  const bizName = (id: string) => businesses.data?.find((b) => b.id === id)?.name;
  const list = (branches.data ?? []).filter((b) => !filter || b.businessId === filter);

  return (
    <>
      <PageHeader
        title="Şubeler"
        subtitle="Adres ve konum, personelin giriş-çıkışında kullanılacak."
        action={
          canCreate && (
            <Button variant="contained" startIcon={<AddIcon />} onClick={() => setEditing('new')}>
              Şube ekle
            </Button>
          )
        }
      />
      {(businesses.data?.length ?? 0) > 1 && (
        <TextField select label="İşletme" value={filter} onChange={(e) => setFilter(e.target.value)} sx={{ mb: 2, maxWidth: 320 }}>
          <MenuItem value="">Bütün işletmeler</MenuItem>
          {businesses.data!.map((b) => (
            <MenuItem key={b.id} value={b.id}>
              {b.name}
            </MenuItem>
          ))}
        </TextField>
      )}
      <ErrorAlert error={branches.error} />
      {branches.isPending ? (
        <Loading />
      ) : list.length === 0 ? (
        <EmptyState title="Şube yok" text={canCreate ? 'İlk şubenizi ekleyin.' : undefined} />
      ) : (
        <Grid container spacing={2}>
          {list.map((b) => (
            <Grid key={b.id} size={{ xs: 12, sm: 6, lg: 4 }}>
              <Card sx={{ height: '100%' }}>
                <CardContent>
                  <Stack direction="row" justifyContent="space-between" alignItems="flex-start">
                    <div>
                      <Typography variant="h6" component="h2">
                        {b.name}
                      </Typography>
                      {bizName(b.businessId) && (
                        <Typography variant="body2" color="text.secondary">
                          {bizName(b.businessId)}
                        </Typography>
                      )}
                    </div>
                    {canUpdate && (
                      <Stack direction="row">
                        <Tooltip title="Düzenle">
                          <IconButton size="small" onClick={() => setEditing(b)} aria-label={`${b.name} düzenle`}>
                            <EditIcon fontSize="small" />
                          </IconButton>
                        </Tooltip>
                        <Tooltip title="Sessiz saatler">
                          <IconButton size="small" onClick={() => setQuiet(b)} aria-label={`${b.name} sessiz saatler`}>
                            <QuietIcon fontSize="small" />
                          </IconButton>
                        </Tooltip>
                        <Tooltip title="Arşivle">
                          <IconButton size="small" onClick={() => setArchiving(b)} aria-label={`${b.name} arşivle`}>
                            <ArchiveIcon fontSize="small" />
                          </IconButton>
                        </Tooltip>
                      </Stack>
                    )}
                  </Stack>
                  <Stack direction="row" spacing={1} alignItems="flex-start" sx={{ mt: 1.5 }}>
                    <PlaceIcon fontSize="small" color={b.address ? 'action' : 'disabled'} />
                    <Typography variant="body2" color={b.address ? 'text.primary' : 'text.secondary'}>
                      {b.address ?? 'Adres girilmedi'}
                      {b.latitude != null && b.geofenceRadiusM ? ` · ${b.geofenceRadiusM} m çember` : ''}
                    </Typography>
                  </Stack>
                </CardContent>
              </Card>
            </Grid>
          ))}
        </Grid>
      )}
      {canUpdate && (
        <Stack sx={{ mt: 3 }} spacing={1.5}>
          <Button sx={{ alignSelf: 'flex-start' }} onClick={() => setShowArchived(!showArchived)}>
            {showArchived ? 'Arşivi gizle' : 'Arşivdeki şubeler'}
          </Button>
          {showArchived && (
            <>
              <BranchError error={restore.error} owner={owner} />
              {archived.isPending ? (
                <Loading />
              ) : (archived.data ?? []).length === 0 ? (
                <Typography color="text.secondary">Arşivde şube yok.</Typography>
              ) : (
                archived.data!.map((b) => (
                  <Card key={b.id} variant="outlined">
                    <CardContent sx={{ display: 'flex', alignItems: 'center', gap: 2, '&:last-child': { pb: 2 } }}>
                      <Typography sx={{ flex: 1 }}>
                        {b.name}
                        {bizName(b.businessId) ? ` · ${bizName(b.businessId)}` : ''}
                      </Typography>
                      <Button startIcon={<UnarchiveIcon />} disabled={restore.isPending} onClick={() => restore.mutate(b.id)}>
                        Geri aç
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
        title="Şubeyi arşivle"
        text={`${archiving?.name ?? ''} arşive alınacak. Kayıtları silinmez; şube listelerde görünmez ve şube sınırına sayılmaz. İstediğiniz zaman geri açabilirsiniz.`}
        confirmLabel="Arşivle"
        busy={archive.isPending}
        error={archive.error}
        onConfirm={() => archive.mutate(archiving!.id, { onSuccess: () => setArchiving(null) })}
        onClose={() => {
          archive.reset();
          setArchiving(null);
        }}
      />
      {quiet && <BranchQuietDialog branch={quiet} onClose={() => setQuiet(null)} />}
      {editing && (
        <BranchDialog
          owner={owner}
          branch={editing === 'new' ? null : editing}
          businesses={businesses.data ?? []}
          defaultBusinessId={filter || (businesses.data?.length === 1 ? businesses.data[0].id : '')}
          onClose={() => setEditing(null)}
        />
      )}
    </>
  );
}

function BranchDialog({ branch, businesses, defaultBusinessId, owner, onClose }: { branch: Branch | null; businesses: Business[]; defaultBusinessId: string; owner: boolean; onClose(): void }) {
  const [f, setF] = useState<Form>(
    branch
      ? {
          businessId: branch.businessId,
          name: branch.name,
          address: branch.address ?? '',
          latitude: branch.latitude?.toString() ?? '',
          longitude: branch.longitude?.toString() ?? '',
          geofenceRadiusM: branch.geofenceRadiusM?.toString() ?? '',
        }
      : { businessId: defaultBusinessId, name: '', address: '', latitude: '', longitude: '', geofenceRadiusM: '100' },
  );
  const [touched, setTouched] = useState(false);
  const [geoError, setGeoError] = useState('');
  const errors = validateBranch(f);
  const show = (k: keyof Form) => (touched ? errors[k] : undefined);
  const save = useAccountMutation<Form>(
    (api, form) => (branch ? api.patch(`/branches/${branch.id}`, branchBody(form, true)) : api.post('/branches', branchBody(form, false))),
    ['branches'],
  );
  const set = (k: keyof Form) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });

  function fillMyLocation() {
    setGeoError('');
    if (!('geolocation' in navigator)) {
      setGeoError('Tarayıcınız konum vermiyor.');
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => setF((cur) => ({ ...cur, latitude: pos.coords.latitude.toFixed(6), longitude: pos.coords.longitude.toFixed(6) })),
      () => setGeoError('Konum alınamadı. Tarayıcının konum iznini kontrol edin.'),
      { enableHighAccuracy: true, timeout: 10_000 },
    );
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    setTouched(true);
    if (Object.keys(errors).length) return;
    save.mutate(f, { onSuccess: onClose });
  }

  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="sm">
      <form onSubmit={submit} noValidate>
        <DialogTitle>{branch ? 'Şubeyi düzenle' : 'Yeni şube'}</DialogTitle>
        <DialogContent>
          <BranchError error={save.error} owner={owner} />
          <Stack spacing={2} sx={{ pt: 1 }}>
            {!branch && (
              <TextField select label="İşletme" value={f.businessId} onChange={set('businessId')} error={!!show('businessId')} helperText={show('businessId')}>
                {businesses.map((b) => (
                  <MenuItem key={b.id} value={b.id}>
                    {b.name}
                  </MenuItem>
                ))}
              </TextField>
            )}
            <TextField label="Şube adı" value={f.name} onChange={set('name')} error={!!show('name')} helperText={show('name')} autoFocus />
            <TextField label="Adres" value={f.address} onChange={set('address')} multiline minRows={2} />
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
              <TextField label="Enlem" value={f.latitude} onChange={set('latitude')} error={!!show('latitude')} helperText={show('latitude')} inputProps={{ inputMode: 'decimal' }} />
              <TextField label="Boylam" value={f.longitude} onChange={set('longitude')} error={!!show('longitude')} helperText={show('longitude')} inputProps={{ inputMode: 'decimal' }} />
            </Stack>
            <Button startIcon={<MyLocationIcon />} onClick={fillMyLocation} sx={{ alignSelf: 'flex-start' }}>
              Şu anki konumumu kullan
            </Button>
            {geoError && <Alert severity="warning">{geoError}</Alert>}
            <TextField
              label="Giriş-çıkış çemberi"
              value={f.geofenceRadiusM}
              onChange={set('geofenceRadiusM')}
              error={!!show('geofenceRadiusM')}
              helperText={show('geofenceRadiusM') ?? 'Personel bu mesafe içindeyse giriş-çıkış yapabilecek.'}
              InputProps={{ endAdornment: <InputAdornment position="end">metre</InputAdornment> }}
              inputProps={{ inputMode: 'numeric' }}
            />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose}>Vazgeç</Button>
          <Button type="submit" variant="contained" disabled={save.isPending}>
            Kaydet
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
