/**
 * Müşteri uygulamasının ayarları tek yerde. Kayıt yerleri değişmez: bahşiş ve
 * yükleme tutarları işletmenin satış ekranı ayarında; gel-al, eve servis ve görsel şubenin
 * uygulama menüsünde durur; burada aynı uçlardan okunup yazılır.
 */
import { Alert, Button, FormControlLabel, MenuItem, Stack, Switch, TextField, Typography } from '@mui/material';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';

import { ErrorAlert, Loading } from '../../../components/common';
import { SectionCard, StatusBadge } from '../../../components/ui';
import { t } from '../../../i18n';
import { MOBILE_TIP_KEYS, type PosSettingsAdmin, type SettingKey, TOP_UP_KEYS } from '../../../lib/posFloor';
import { POS_PATHS, POS_SETTINGS_INVALIDATE, usePosSettings } from '../../../lib/posPanel';
import { useAccountMutation, useAccountQuery } from '../../../lib/queries';
import { SettingsEditor, useTipDraft } from '../pos/SettingsEditor';
import { changedKeys, type Layer, sameLayer } from '../pos/settingsLayers';

const KEYS: readonly SettingKey[] = ['mobileTips', ...MOBILE_TIP_KEYS, 'tipPresets', ...TOP_UP_KEYS];
const touch = { minHeight: 44 };

function MoneyChoices({ data, onDirty }: { data: PosSettingsAdmin; onDirty(dirty: boolean): void }) {
  const tips = useTipDraft();
  // Açılıştaki hâl: yalnız bu ekranda değiştirilen anahtarlar gönderilir, başkasının değiştirdiği geri dönmez.
  const [base, setBase] = useState<Layer>(data.settings);
  const [layer, setLayer] = useState<Layer>(data.settings);
  const save = useAccountMutation((api, changes: Record<string, unknown>) => api.put<PosSettingsAdmin>('/pos/settings', { businessId: data.business.id, changes }), POS_SETTINGS_INVALIDATE);
  const dirty = !!tips.problem || !sameLayer(layer, base);
  useEffect(() => onDirty(dirty), [dirty, onDirty]);
  useEffect(() => () => onDirty(false), [onDirty]);
  const submit = () => save.mutate(changedKeys(KEYS, layer, base), { onSuccess: (r) => { tips.setText(undefined); setBase(r.settings); setLayer(r.settings); } });
  return (
    <SectionCard title={t('Bahşiş ve bakiye yükleme')} subtitle={t('İşletmenin bütün şubelerinde geçer. Yükleme tutarları kasada müşteri hesabına para yüklerken düğme olarak çıkar.')}>
      <SettingsEditor only={KEYS} tips={tips} layer={layer} inherited={data.defaults} parent="default" keys={data.keys} onChange={setLayer} disabled={save.isPending} />
      <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" justifyContent="flex-end" alignItems="center" sx={{ mt: 2 }}>
        <ErrorAlert error={save.error} />
        {dirty ? <StatusBadge status="behind" label={t('Kaydedilmemiş değişiklik var')} /> : save.isSuccess && <Typography role="status" variant="body2">{t('Kaydedildi.')}</Typography>}
        <Button variant="contained" sx={touch} disabled={!dirty || !!tips.problem || save.isPending} onClick={submit}>{save.isPending ? t('Kaydediliyor…') : t('Kaydet')}</Button>
      </Stack>
    </SectionCard>
  );
}

interface BranchApp { pickup: boolean; /** Eski sunucuda yoktur; satır gösterilmez. */ delivery?: boolean; hideImages: boolean }

function BranchChoices({ branches }: { branches: { id: string; name: string }[] }) {
  const [picked, setPicked] = useState('');
  const branch = branches.find((b) => b.id === picked) ?? branches[0]!;
  const path = `/pos/delivery/${branch.id}/app`;
  // Sorgu adı QR menü ayarlarındakiyle aynı: biri değişince öteki de tazelenir.
  const q = useAccountQuery<BranchApp>('pos-app-menu', path, true, [branch.id]);
  const save = useAccountMutation((api, v: { path: string; body: Partial<BranchApp> }) => api.put(v.path, v.body), ['pos-app-menu']);
  const row = (label: string, checked: boolean, body: Partial<BranchApp>) => (
    <FormControlLabel sx={touch} label={label} control={<Switch checked={checked} disabled={save.isPending} onChange={() => save.mutate({ path, body })} />} />
  );
  return (
    <SectionCard title={t('Şubenin uygulama menüsü')} subtitle={t('Seçimler hemen geçer; QR menü ve kiosk değişmez.')}>
      <Stack spacing={1} alignItems="flex-start">
        {branches.length > 1 && (
          <TextField select size="small" label={t('Şube')} value={branch.id} disabled={save.isPending} onChange={(e) => { save.reset(); setPicked(e.target.value); }} sx={{ minWidth: 'min(100%, 260px)', maxWidth: '100%', mb: 1 }}>
            {branches.map((b) => <MenuItem key={b.id} value={b.id}>{b.name}</MenuItem>)}
          </TextField>
        )}
        {q.isPending && <Loading />}
        <ErrorAlert error={q.error ?? save.error} />
        {q.data && <>
          {row(t('Uygulamadan gel-al siparişi al'), q.data.pickup, { pickup: !q.data.pickup })}
          {q.data.delivery !== undefined && <>
            {row(t('Uygulamadan eve servis siparişi al'), q.data.delivery, { delivery: !q.data.delivery })}
            {q.data.delivery && <Typography variant="body2" color="text.secondary">{t('Teslimat bölgeleri, ücretleri ve en az sepet paket servisten gelir. Uygulamadaki gel-al indirimi eve serviste geçmez.')} <Link to="/panel/satis-ekrani/paket/bolgeler">{t('Teslimat bölgeleri')}</Link></Typography>}
          </>}
          {row(t('Uygulamada görselleri göster'), !q.data.hideImages, { hideImages: !q.data.hideImages })}
        </>}
      </Stack>
    </SectionCard>
  );
}

export function AppSettingsTab({ businessId, branches, onDirty }: { businessId: string; branches: { id: string; name: string }[]; onDirty(dirty: boolean): void }) {
  const q = usePosSettings(businessId);
  const links = [
    [POS_PATHS.settings, t('Bütün satış ekranı ayarları')],
    ['/panel/satis-ekrani/paket/menu', t('Uygulama fiyatı ve gel-al indirimi')],
    ['/panel/sadakat/kasa', t('Puan oranı, kart görünümü ve QR ile yükleme')],
    ['/panel/finans/hediye-kartlari', t('Yükleme bonusu (hediye kartı grubu)')],
  ];
  return (
    <Stack spacing={2} data-tour="k-mobil-ayarlar">
      {q.isPending && <Loading />}
      <ErrorAlert error={q.error} />
      {q.data && q.data.business.id === businessId && <MoneyChoices key={businessId} data={q.data} onDirty={onDirty} />}
      {branches.length ? <BranchChoices key={`b-${businessId}`} branches={branches} /> : <Alert severity="info">{t('Bu işletmede yönetebildiğiniz şube yok.')}</Alert>}
      <SectionCard title={t('Uygulamayı etkileyen öteki ayarlar')}>
        <Stack direction="row" useFlexGap flexWrap="wrap" spacing={1}>
          {links.map(([to, label]) => <Button key={to} component={Link} to={to!} variant="outlined" sx={touch}>{label}</Button>)}
        </Stack>
      </SectionCard>
    </Stack>
  );
}
