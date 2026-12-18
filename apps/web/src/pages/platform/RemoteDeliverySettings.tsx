import { Alert, Button, FormControlLabel, Stack, Switch, TextField, Typography } from '@mui/material';
import { useMutation } from '@tanstack/react-query';
import { useEffect, useState } from 'react';

import { ApiError } from '../../api/client';
import { ConfirmDialog, ErrorAlert, Loading } from '../../components/common';
import { fmtDateTime } from '../../lib/format';
import { usePlatform, usePlatformQuery } from './platformApi';

const fields = [
  ['phone', 'Telefon siparişi'],
  ['scheduledOrders', 'Teslim saati seçimi'],
  ['requireMinutes', 'Onayda hazırlama süresini sor'],
  ['printOnAccept', 'Onaydan sonra paket çıktısı'],
  ['assign', 'Kendi kuryesine atama'],
] as const;
type Settings = Record<typeof fields[number][0], boolean>;
interface Branch {
  branchId: string;
  businessName: string;
  name: string;
  expiresAt: string | null;
  settings: Settings | null;
  revision: string | null;
}

export function RemoteDeliverySettings({ accountId }: { accountId: string }) {
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState('');
  const [saved, setSaved] = useState('');
  const [blocked, setBlocked] = useState('');
  const path = '/platform/accounts/' + accountId + '/delivery-settings';
  const query = usePlatformQuery<{ branches: Branch[] }>(['delivery-settings', accountId], path, open);
  const branches = query.data?.branches ?? [];
  const branch = branches.find(b => b.branchId === selected);

  return (
    <Stack spacing={1.5}>
      <Typography variant="body2" color="text.secondary">
        Müşteri, kurulum ekranındaki Paket ve kurye adımında Uzaktan teslimat ayarları bölümünden şubeye süreli izin verebilir.
        Bu izin yalnızca paket servis seçeneklerini kapsar. Entegrasyonlar ve kurye listesi değişmez.
        Onay fişi için işletmede de yazdırma açık olmalıdır. İptal fişleri ayrı yönetilir.
      </Typography>
      <Button sx={{ alignSelf: 'flex-start' }} variant="outlined" disabled={query.isFetching} onClick={() => {
        setSaved('');
        setBlocked('');
        if (open) void query.refetch();
        else setOpen(true);
      }}>{open ? 'İzinleri yenile' : 'Şube izinlerini kontrol et'}</Button>
      {saved && <Alert severity="success">{saved} için paket servis ayarları kaydedildi.</Alert>}
      {open && <ErrorAlert error={query.error} />}
      {open && query.isFetching && <Loading />}
      {blocked && <Alert severity="warning">{blocked}</Alert>}
      {open && !blocked && query.isSuccess && !query.isFetching && (
        <>
          {!branches.length ? <Typography>Aktif şube bulunamadı.</Typography> : (
            <TextField select label="Paket servis şubesi" value={branch?.branchId ?? ''}
              slotProps={{ select: { native: true }, inputLabel: { shrink: true } }}
              onChange={e => { setSelected(e.target.value); setSaved(''); }}>
              <option value="">Şube seçin</option>
              {branches.map(b => (
                <option key={b.branchId} value={b.branchId}>{b.businessName} · {b.name}{b.settings ? '' : ' (izin yok)'}</option>
              ))}
            </TextField>
          )}
          {branch && (branch.revision && branch.expiresAt && branch.settings && fields.every(([key]) => typeof branch.settings?.[key] === 'boolean') ? (
            <Editor key={branch.branchId + ':' + branch.revision}
              path={path + '/' + encodeURIComponent(branch.branchId)} name={branch.businessName + ' · ' + branch.name}
              revision={branch.revision} expiresAt={branch.expiresAt} settings={branch.settings}
              onBlocked={setBlocked} onChanging={() => setSaved('')}
              onSaved={name => { setSaved(name); void query.refetch(); }} />
          ) : <Alert severity="info">Bu şube için aktif müşteri izni yok.</Alert>)}
        </>
      )}
    </Stack>
  );
}

function Editor({ path, name, revision, expiresAt, settings, onSaved, onBlocked, onChanging }: {
  path: string; name: string; revision: string; expiresAt: string; settings: Settings; onSaved(name: string): void;
  onBlocked(message: string): void; onChanging(): void;
}) {
  const p = usePlatform();
  const [draft, setDraft] = useState<Settings>(() =>
    Object.fromEntries(fields.map(([key]) => [key, settings[key]])) as Settings);
  const [reason, setReason] = useState('');
  const [confirm, setConfirm] = useState(false);
  const [expired, setExpired] = useState(false);
  const until = Date.parse(expiresAt);
  useEffect(() => {
    const timer = setTimeout(() => setExpired(true), Math.max(0, until - Date.now()));
    return () => clearTimeout(timer);
  }, [until]);
  const changes = fields.filter(([key]) => settings[key] !== draft[key]);
  const save = useMutation({
    mutationFn: () => p.put<{ ok: true }>(path, { revision, reason: reason.trim(), settings: draft }),
    onSuccess: () => onSaved(name),
    onError: error => {
      if (error instanceof ApiError && error.status === 403) onBlocked('Şube izni geçerli değil. Müşteri izin verdikten sonra izinleri yenileyin.');
      if (error instanceof ApiError && error.status === 409) onBlocked('Şube ayarları değişti. İzinleri yenileyip güncel ayarları kontrol edin.');
    },
    onSettled: () => setConfirm(false),
  });
  if (expired || !(until > Date.now())) {
    return <Alert severity="warning">Şube izni geçerli değil. Müşteri izin verdikten sonra izinleri yenileyin.</Alert>;
  }
  const valid = changes.length > 0 && reason.trim().length >= 10 && reason.length <= 300;
  return (
    <Stack spacing={1}>
      <Typography variant="body2">İzin bitişi · {fmtDateTime(expiresAt)}</Typography>
      {fields.map(([key, label]) => (
        <FormControlLabel key={key} label={label} control={
          <Switch checked={draft[key]} disabled={save.isPending} onChange={(_, checked) => { onChanging(); setDraft({ ...draft, [key]: checked }); }} />
        } />
      ))}
      <TextField label="Değişiklik nedeni" helperText="10–300 karakter. İşlem kaydında görünür." value={reason}
        disabled={save.isPending} onChange={e => setReason(e.target.value)} slotProps={{ htmlInput: { maxLength: 300 } }} />
      <ErrorAlert error={save.error} />
      <Button sx={{ alignSelf: 'flex-start' }} variant="contained" disabled={!valid || save.isPending} onClick={() => setConfirm(true)}>
        Değişiklikleri incele
      </Button>
      <ConfirmDialog open={confirm} title={name + ' ayarları değiştirilsin mi?'}
        text={changes.map(([key, label]) => label + (draft[key] ? ' açılacak.' : ' kapatılacak.')).join(' ')}
        confirmLabel="Şubeye uygula" busy={save.isPending}
        onClose={() => { if (!save.isPending) setConfirm(false); }}
        onConfirm={() => {
          if (until <= Date.now()) setExpired(true);
          else if (valid && !save.isPending) save.mutate();
        }} />
    </Stack>
  );
}
