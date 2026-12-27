/**
 * D1b (A·P-129, §7.1): satış ekranı PIN'i kişi eklenirken (davette) atanır;
 * kişi kendi Hesabım sayfasından PIN'ini değiştirir. PIN hiçbir yerde açık
 * gösterilmez; alanlar gizli yazılır, sunucu yalnız özetini saklar.
 */
import { Alert, Button, Stack, TextField, Typography } from '@mui/material';
import { useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import type { Role } from '../../../api/types';
import { ErrorAlert, Loading } from '../../../components/common';
import { SectionCard, StatusBadge } from '../../../components/ui';
import { fmtDateTime } from '../../../lib/format';
import { can } from '../../../lib/permissions';
import { pinProblem, POS_PATHS, useMyPin } from '../../../lib/posPanel';
import { useAccountMutation } from '../../../lib/queries';
import { useAccess } from '../../../lib/session';
import { PinDialog } from './common';
import { t } from '../../../i18n';

/**
 * Davette PIN: satış ekranı modülü açık, davet eden PIN yönetebiliyor ve rolde satış yetkisi varsa sorulur (`field`).
 * Onay ya da kasa yönetimi yetkisi taşıyan rolde kişi PIN'ini kendisi belirler (`own`).
 */
export function useInvitePin(role: Role | undefined): 'field' | 'own' | null {
  const { data: access } = useAccess();
  const has = (...keys: string[]) => !!role?.permissions.some((p) => keys.includes(p.permission));
  if (access?.modules?.POS === false || !can(access, 'POS_MANAGE') || !has('POS_SELL')) return null;
  return has('POS_APPROVE', 'POS_MANAGE') ? 'own' : 'field';
}

/** Davet formunda isteğe bağlı satış ekranı PIN'i. Boşsa gönderilmez; kural istemcide anında söylenir. */
export function InvitePinField({ value, onChange }: { value: string; onChange(v: string): void }) {
  const problem = value ? pinProblem(value) : null;
  return (
    <TextField
      label={t('Satış ekranı PIN\'i (isteğe bağlı)')}
      type="password"
      autoComplete="new-password"
      value={value}
      onChange={(e) => onChange(e.target.value.replace(/\D/g, '').slice(0, 6))}
      error={!!problem}
      helperText={problem ?? t('4-6 rakam. Davet kabul edilince kişi satış ekranında bu PIN\'le girer; kendisi Hesabım sayfasından değiştirebilir.')}
      slotProps={{ htmlInput: { inputMode: 'numeric', maxLength: 6, pattern: '[0-9]*' } }}
    />
  );
}

export const invitePinInvalid = (pin: string) => !!pin && !!pinProblem(pin);

/** Hesabım sayfasında kişinin kendi satış ekranı PIN'i (satış ekranı yetkisi olanlara). */
export function MyPinCard() {
  const { data: access } = useAccess();
  const enabled = access?.modules?.POS !== false && can(access, 'POS_SELL');
  const pin = useMyPin(enabled);
  const [open, setOpen] = useState(false);
  const [saved, setSaved] = useState(false);
  const save = useAccountMutation((api, value: string) => api.put('/pos/me/pin', { pin: value }), ['pos-my-pin']);
  if (!enabled) return null;
  const d = pin.data;
  return (
    <SectionCard title={t('Satış ekranı PIN\'i')} subtitle={d?.qrOnly ? undefined : t('Satış ekranında adınıza dokunup bu PIN\'i girersiniz. PIN\'inizi kimseyle paylaşmayın; kimse göremez.')}>
      <ErrorAlert error={pin.error} />
      {saved && (
        <Alert severity="success" sx={{ mb: 2 }} onClose={() => setSaved(false)}>
          {t('PIN\'iniz kaydedildi. Açık terminal oturumlarınız kapandı; yeni PIN\'le giriş yapın.')}
        </Alert>
      )}
      {pin.isPending ? (
        <Loading rows={1} label={t('PIN durumu yükleniyor')} />
      ) : d?.qrOnly ? (
        <Alert severity="info">{t('Kasaya giriş ve onay için telefonunuzdan QR kodu okutun.')}</Alert>
      ) : d ? (
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems={{ sm: 'center' }} justifyContent="space-between">
          <Stack spacing={0.5} alignItems="flex-start">
            {d.locked ? <StatusBadge status="critical" label={t('Kilitli')} /> : d.hasPin ? <StatusBadge status="ahead" label={t('PIN belirlendi')} /> : <StatusBadge status="behind" label={t('PIN yok')} />}
            <Typography variant="body2" color="text.secondary">
              {d.hasPin
                ? [d.pinSetAt && t('Son değişiklik {tarih}', { tarih: fmtDateTime(d.pinSetAt) }), d.lastUsedAt ? t('son kullanım {tarih}', { tarih: fmtDateTime(d.lastUsedAt) }) : t('henüz kullanılmadı')].filter(Boolean).join(' · ')
                : t('Henüz PIN belirlemediniz; PIN olmadan satış ekranında giriş yapamazsınız.')}
              {d.locked ? t(' Yeni PIN belirleyince kilit açılır.') : ''}
            </Typography>
          </Stack>
          <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
            <Button
              variant={d.hasPin ? 'outlined' : 'contained'}
              onClick={() => {
                save.reset();
                setSaved(false);
                setOpen(true);
              }}
              sx={{ minHeight: 44 }}
            >
              {d.hasPin ? t('PIN\'imi değiştir') : t('PIN belirle')}
            </Button>
            <Button component={RouterLink} to={POS_PATHS.screen} sx={{ minHeight: 44 }}>
              {t('Satış ekranını aç')}
            </Button>
          </Stack>
        </Stack>
      ) : null}
      {open && !d?.qrOnly && (
        <PinDialog
          title={d?.hasPin ? t('PIN\'imi değiştir') : t('PIN belirle')}
          busy={save.isPending}
          error={save.error}
          onClose={() => setOpen(false)}
          onSubmit={(value) =>
            save.mutate(value, {
              onSuccess: () => {
                setOpen(false);
                setSaved(true);
              },
            })
          }
        />
      )}
    </SectionCard>
  );
}
