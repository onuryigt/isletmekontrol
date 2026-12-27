/**
 * PIN'im (POS-1): kişi satış ekranında kullanacağı PIN'i kendisi belirler.
 */
import { Alert, Button, Stack, Typography } from '@mui/material';
import { useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import { ErrorAlert, Loading, PageHeader } from '../../../components/common';
import { SectionCard, StatusBadge } from '../../../components/ui';
import { fmtDateTime } from '../../../lib/format';
import { POS_PATHS, useMyPin } from '../../../lib/posPanel';
import { useAccountMutation } from '../../../lib/queries';
import { PinDialog } from './common';
import { t } from '../../../i18n';

export function PosMyPinPage() {
  const pin = useMyPin();
  const [open, setOpen] = useState(false);
  const [saved, setSaved] = useState(false);
  const save = useAccountMutation((api, value: string) => api.put('/pos/me/pin', { pin: value }), ['pos-my-pin']);
  const d = pin.data;
  return (
    <>
      <PageHeader title={t('PIN\'im')} subtitle={t('Satış ekranında adınıza dokunup bu PIN\'i girerek satış yaparsınız. PIN\'inizi kimseyle paylaşmayın.')} />
      <ErrorAlert error={pin.error} />
      {saved && (
        <Alert severity="success" sx={{ mb: 2 }} onClose={() => setSaved(false)}>
          {t('PIN\'iniz kaydedildi. Açık terminal oturumlarınız kapandı; yeni PIN\'le giriş yapın.')}
        </Alert>
      )}
      {pin.isPending ? (
        <Loading rows={1} />
      ) : d?.qrOnly ? (
        <Alert severity="info">{t('Kasaya giriş ve onay için telefonunuzdan QR kodu okutun.')}</Alert>
      ) : d ? (
        <SectionCard title={t('Satış ekranı PIN\'i')} padding={2.5}>
          <Stack spacing={1.5} alignItems="flex-start" data-tour="g-pinim-durum">
            {d.locked ? <StatusBadge status="critical" label={t('Kilitli')} /> : d.hasPin ? <StatusBadge status="ahead" label={t('PIN belirlendi')} /> : <StatusBadge status="behind" label={t('PIN yok')} />}
            <Typography color="text.secondary">
              {d.hasPin
                ? [d.pinSetAt && t('Son değişiklik {tarih}', { tarih: fmtDateTime(d.pinSetAt) }), d.lastUsedAt ? t('son kullanım {tarih}', { tarih: fmtDateTime(d.lastUsedAt) }) : t('henüz kullanılmadı')].filter(Boolean).join(' · ')
                : t('Henüz PIN belirlemediniz. PIN olmadan satış ekranında giriş yapamazsınız.')}
            </Typography>
            {d.locked && <Alert severity="warning">{t('Çok fazla hatalı deneme yüzünden PIN\'iniz geçici olarak kilitli. Yeni PIN belirleyince kilit açılır.')}</Alert>}
            <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
              <Button
                variant="contained"
                onClick={() => {
                  save.reset();
                  setSaved(false);
                  setOpen(true);
                }}
              >
                {d.hasPin ? t('PIN\'imi değiştir') : t('PIN belirle')}
              </Button>
              <Button component={RouterLink} to={POS_PATHS.screen}>
                {t('Satış ekranını aç')}
              </Button>
            </Stack>
          </Stack>
        </SectionCard>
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
    </>
  );
}
