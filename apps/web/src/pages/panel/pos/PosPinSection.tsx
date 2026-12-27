import { QrOnlyButton } from './QrOnlyButton';
/**
 * D1-9 (A·P-129): kişi kartının Hesap sekmesinde "Satış ekranı PIN'i".
 * Durum (PIN var / yok / kilitli, ne zaman ve kim belirledi, son kullanım)
 * ve "PIN belirle / yenile", "PIN'i kaldır" (var olan uçlarla). PIN yalnız
 * özetiyle saklanır; hiçbir yerde açık gösterilmez, alanlar gizli yazılır.
 */
import { Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle, Stack, Typography } from '@mui/material';
import { useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Link as RouterLink } from 'react-router-dom';

import { ConfirmDialog, ErrorAlert, Loading } from '../../../components/common';
import { SectionCard, StatusBadge } from '../../../components/ui';
import { fmtDateTime } from '../../../lib/format';
import { can } from '../../../lib/permissions';
import { POS_PIN_STATUS_INVALIDATE, usePinStatus } from '../../../lib/posD1b';
import { POS_PATHS } from '../../../lib/posPanel';
import { useAccountMutation } from '../../../lib/queries';
import { useAccess, useSession } from '../../../lib/session';
import { ApiError } from '../../../api/client';
import { OneTimePin } from '../TillStaff';
import { PinDialog } from './common';
import { t } from '../../../i18n';

export function PosPinSection({ membershipId, name, self, active, till }: { membershipId: string; name: string; self: boolean; active: boolean; till?: boolean }) {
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
    <SectionCard title={t('Satış ekranı PIN\'i')} subtitle={s?.qrOnly ? undefined : t('Satış ekranında (terminalde) adına dokunup girdiği 4–6 haneli PIN. PIN gizlidir; kimse göremez, yalnız yenilenir.')}>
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
      ) : s.qrOnly ? (
        <Stack spacing={1} alignItems="flex-start">
          <StatusBadge status="ahead" label={t('Yalnız QR ile giriş')} />
          <QrOnlyButton key={membershipId} membershipId={membershipId} name={name} enabled />
        </Stack>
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
            <QrOnlyButton key={membershipId} membershipId={membershipId} name={name} enabled={s.qrOnly} />
            {till && <GeneratePin membershipId={membershipId} name={name} />}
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
      {setting && s && !s.qrOnly && (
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
        open={clearing && !s?.qrOnly}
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

function GeneratePin({ membershipId, name }: { membershipId: string; name: string }) {
  const { api, accountId } = useSession();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [pin, setPin] = useState('');
  const [error, setError] = useState<Error | null>(null);
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  function close() { setPin(''); setError(null); setOpen(false); }
  async function generate() {
    if (lock.current || pin) return;
    lock.current = true;
    setBusy(true);
    setError(null);
    try {
      const result = await api.put<{ pin: string }>('/pos/staff/' + membershipId + '/pin', { generate: true });
      if (typeof result?.pin !== 'string' || !/^\d{6}$/.test(result.pin)) throw new Error();
      setPin(result.pin);
    } catch (err) {
      setError(err instanceof ApiError && err.status >= 400 && err.status < 500 && err.status !== 408 ? err
        : new ApiError(0, t('PIN değişmiş olabilir. Kişi kartından durumunu kontrol edin.')));
    } finally {
      lock.current = false;
      setBusy(false);
      for (const key of POS_PIN_STATUS_INVALIDATE) void qc.invalidateQueries({ queryKey: [key, accountId] });
    }
  }
  return (
    <>
      <Button onClick={() => setOpen(true)} sx={{ minHeight: 44 }}>{t('Yeni PIN üret')}</Button>
      {open && (
        <Dialog open onClose={busy ? undefined : close} fullWidth maxWidth="xs" aria-labelledby="pin-generate">
          <DialogTitle id="pin-generate">{name} · {t('Yeni PIN üret')}</DialogTitle>
          <DialogContent>
            {pin ? <OneTimePin value={pin} clear={close} /> : error ? <ErrorAlert error={error} />
              : <Alert severity="warning">{t('Eski PIN iptal edilir ve açık kasa oturumları kapanır.')}</Alert>}
          </DialogContent>
          <DialogActions>
            <Button onClick={close} disabled={busy}>{pin || error ? t('Kapat') : t('Vazgeç')}</Button>
            {!pin && !error && <Button variant="contained" onClick={generate} disabled={busy}>{t('Yeni PIN üret')}</Button>}
          </DialogActions>
        </Dialog>
      )}
    </>
  );
}
