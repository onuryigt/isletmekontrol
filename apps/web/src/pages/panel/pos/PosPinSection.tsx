/**
 * D1-9 (A·P-129): kişi kartının Hesap sekmesinde "Satış ekranı PIN'i".
 * Durum (PIN var / yok / kilitli, ne zaman ve kim belirledi, son kullanım)
 * ve "PIN belirle / yenile", "PIN'i kaldır" (var olan uçlarla). PIN yalnız
 * özetiyle saklanır; hiçbir yerde açık gösterilmez, alanlar gizli yazılır.
 */
import { Alert, Button, Stack, Typography } from '@mui/material';
import { useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import { ConfirmDialog, ErrorAlert, Loading } from '../../../components/common';
import { SectionCard, StatusBadge } from '../../../components/ui';
import { fmtDateTime } from '../../../lib/format';
import { can } from '../../../lib/permissions';
import { POS_PIN_STATUS_INVALIDATE, usePinStatus } from '../../../lib/posD1b';
import { POS_PATHS } from '../../../lib/posPanel';
import { useAccountMutation } from '../../../lib/queries';
import { useAccess } from '../../../lib/session';
import { PinDialog } from './common';
import { t } from '../../../i18n';

export function PosPinSection({ membershipId, name, self, active }: { membershipId: string; name: string; self: boolean; active: boolean }) {
  const { data: access } = useAccess();
  const enabled = active && access?.modules?.POS !== false && can(access, 'POS_MANAGE');
  const q = usePinStatus(membershipId, enabled);
  const [setting, setSetting] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const setPin = useAccountMutation((api, pin: string) => api.put(`/pos/staff/${membershipId}/pin`, { pin }), POS_PIN_STATUS_INVALIDATE);
  const clear = useAccountMutation((api) => api.delete(`/pos/staff/${membershipId}/pin`), POS_PIN_STATUS_INVALIDATE);
  if (!enabled) return null;
  const s = q.data;
  return (
    <SectionCard title={t('Satış ekranı PIN\'i')} subtitle={t('Satış ekranında (terminalde) adına dokunup girdiği 4–6 haneli PIN. PIN gizlidir; kimse göremez, yalnız yenilenir.')}>
      <ErrorAlert error={q.error} onRetry={() => void q.refetch()} />
      {done && (
        <Alert severity="success" sx={{ mb: 2 }} onClose={() => setDone(null)}>
          {done}
        </Alert>
      )}
      {q.isPending ? (
        <Loading rows={1} label={t('PIN durumu yükleniyor')} />
      ) : !s ? null : !s.eligible ? (
        <Typography variant="body2" color="text.secondary">
          {t('Bu kişinin satış ekranı yetkisi yok. Rolüne "Satış ekranında satış yap" izni verilince PIN belirlenebilir.')}
        </Typography>
      ) : !s.canManage ? (
        <Typography variant="body2" color="text.secondary">
          {t('Bu kişinin satış yaptığı şubelerde PIN yönetme yetkiniz yok.')}
        </Typography>
      ) : (
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems={{ sm: 'center' }} justifyContent="space-between">
          <Stack spacing={0.5}>
            <Stack direction="row" spacing={1} alignItems="center">
              {s.locked ? (
                <StatusBadge status="critical" label={s.lockedUntil ? t('Kilitli ({tarih} zamanına kadar)', { tarih: fmtDateTime(s.lockedUntil) }) : t('Kilitli')} />
              ) : s.hasPin ? (
                <StatusBadge status="ahead" label={t('PIN var')} />
              ) : (
                <StatusBadge status="behind" label={t('PIN yok')} />
              )}
              <Typography component="span" aria-hidden sx={{ letterSpacing: 4, color: 'text.secondary' }}>
                {s.hasPin ? '••••' : ''}
              </Typography>
            </Stack>
            <Typography variant="body2" color="text.secondary">
              {s.hasPin
                ? [s.pinSetAt && (s.setByName ? t('Belirlendi: {tarih}, {kisi}', { tarih: fmtDateTime(s.pinSetAt), kisi: s.setByName }) : t('Belirlendi: {tarih}', { tarih: fmtDateTime(s.pinSetAt) })), s.lastUsedAt ? t('son kullanım {tarih}', { tarih: fmtDateTime(s.lastUsedAt) }) : t('henüz kullanılmadı')].filter(Boolean).join(' · ')
                : t('PIN belirlenmeden satış ekranında giriş yapamaz.')}
              {s.locked ? t(' PIN\'i yenileyince kilit açılır.') : ''}
            </Typography>
          </Stack>
          <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
            <Button
              variant={s.hasPin ? 'outlined' : 'contained'}
              onClick={() => {
                setPin.reset();
                setSetting(true);
              }}
              sx={{ minHeight: 44 }}
            >
              {s.hasPin ? t("PIN'i yenile") : t('PIN belirle')}
            </Button>
            {s.hasPin && (
              <Button color="error" onClick={() => setClearing(true)} sx={{ minHeight: 44 }}>
                {t('PIN\'i kaldır')}
              </Button>
            )}
            {self && (
              <Button component={RouterLink} to={POS_PATHS.myPin} sx={{ minHeight: 44 }}>
                {t('PIN\'im sayfası')}
              </Button>
            )}
          </Stack>
        </Stack>
      )}
      {setting && s && (
        <PinDialog
          title={`${name}: ${s.hasPin ? t('PIN\'i yenile') : t('PIN belirle')}`}
          intro={s.locked ? t('PIN çok fazla hatalı deneme yüzünden kilitli. Yeni PIN kaydedilince kilit açılır.') : t('Yeni PIN\'i kişiye kendiniz iletin. PIN değişince kişinin terminallerdeki açık oturumları kapanır.')}
          busy={setPin.isPending}
          error={setPin.error}
          onClose={() => setSetting(false)}
          onSubmit={(pin) =>
            setPin.mutate(pin, {
              onSuccess: () => {
                setDone(t('{name} için PIN kaydedildi.', { name }));
                setSetting(false);
              },
            })
          }
        />
      )}
      <ConfirmDialog
        open={clearing}
        title={t('PIN\'i kaldır')}
        text={t('{name} kişisinin PIN\'i kaldırılsın mı? Yeni PIN belirlenene kadar terminalde satış yapamaz.', { name })}
        confirmLabel={t('PIN\'i kaldır')}
        danger
        busy={clear.isPending}
        error={clear.error}
        onClose={() => setClearing(false)}
        onConfirm={() =>
          clear.mutate(undefined, {
            onSuccess: () => {
              setClearing(false);
              setDone(t('{name} için PIN kaldırıldı.', { name }));
            },
          })
        }
      />
    </SectionCard>
  );
}
