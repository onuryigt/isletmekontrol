import MyLocationIcon from '@mui/icons-material/MyLocation';
import { Alert, Button, InputAdornment, Stack, TextField } from '@mui/material';
import { useState, type Dispatch, type SetStateAction } from 'react';

import { t } from '../../i18n';
import type { BranchForm } from './BranchesPage';

/** Şube adı, adres, şehir, konum ve giriş-çıkış çemberi: ekleme, düzenleme ve kopyalama aynı alanları kullanır. */
export function BranchFields({ f, setF, error, places, disabled }: { f: BranchForm; setF: Dispatch<SetStateAction<BranchForm>>; error(k: keyof BranchForm): string | undefined; /** Sunucu şehir ve ilçeyi tanıyor. */ places: boolean; disabled?: boolean }) {
  const [geoError, setGeoError] = useState('');
  const field = (k: keyof BranchForm) => ({
    value: f[k] ?? '',
    onChange: (e: { target: { value: string } }) => setF((cur) => ({ ...cur, [k]: e.target.value })),
    error: !!error(k),
    helperText: error(k),
    disabled,
  });

  function fillMyLocation() {
    setGeoError('');
    if (!('geolocation' in navigator)) {
      setGeoError(t('Tarayıcınız konum vermiyor.'));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => setF((cur) => ({ ...cur, latitude: pos.coords.latitude.toFixed(6), longitude: pos.coords.longitude.toFixed(6) })),
      () => setGeoError(t('Konum alınamadı. Tarayıcının konum iznini kontrol edin.')),
      { enableHighAccuracy: true, timeout: 10_000 },
    );
  }

  return (
    <>
      <TextField label={t('Şube adı')} {...field('name')} autoFocus slotProps={{ htmlInput: { maxLength: 120 } }} />
      <TextField label={t('Adres')} {...field('address')} multiline minRows={2} />
      {places && (
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
          <TextField label={t('Şehir')} {...field('city')} fullWidth slotProps={{ htmlInput: { maxLength: 60 } }} />
          <TextField label={t('İlçe')} {...field('district')} fullWidth slotProps={{ htmlInput: { maxLength: 60 } }} />
        </Stack>
      )}
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
        <TextField label={t('Enlem')} {...field('latitude')} slotProps={{ htmlInput: { inputMode: 'decimal' } }} />
        <TextField label={t('Boylam')} {...field('longitude')} slotProps={{ htmlInput: { inputMode: 'decimal' } }} />
      </Stack>
      <Button startIcon={<MyLocationIcon />} onClick={fillMyLocation} disabled={disabled} sx={{ alignSelf: 'flex-start' }}>
        {t('Şu anki konumumu kullan')}
      </Button>
      {geoError && <Alert severity="warning">{geoError}</Alert>}
      <TextField
        label={t('Giriş-çıkış çemberi')}
        {...field('geofenceRadiusM')}
        helperText={error('geofenceRadiusM') ?? t('Personel bu mesafe içindeyse giriş-çıkış yapabilecek.')}
        slotProps={{ input: { endAdornment: <InputAdornment position="end">{t('metre')}</InputAdornment> }, htmlInput: { inputMode: 'numeric' } }}
      />
    </>
  );
}
