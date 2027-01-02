import {
  Alert,
  Box,
  Button,
  Checkbox,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  FormControlLabel,
  Stack,
  Switch,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Typography,
} from '@mui/material';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';

import type { NotificationCategoryPref, NotificationPreferences, QuietHours } from '../api/types';
import { fmtDateTime } from '../lib/format';
import { useSession } from '../lib/session';
import { ErrorAlert } from './common';
import { describeRange, QuietRangeFields, TimeZoneField } from './QuietHours';
import { currentLocale, t } from '../i18n';

type Choice = Pick<NotificationCategoryPref, 'code' | 'inApp' | 'push' | 'email'>;
type Field = 'inApp' | 'push' | 'email';

/** Kişinin hangi bildirimleri uygulamada, telefonda ve e-postada alacağı; sessiz saatleri. */
export function NotificationSettingsDialog({ onClose }: { onClose: () => void }) {
  const { api, accountId } = useSession();
  const qc = useQueryClient();
  const prefs = useQuery({
    queryKey: ['notification-prefs', accountId],
    queryFn: () => api.get<NotificationPreferences>('/notifications/preferences'),
    enabled: !!accountId,
  });
  const [choices, setChoices] = useState<Choice[] | null>(null);
  const [quiet, setQuiet] = useState<QuietHours | null>(null);
  useEffect(() => {
    if (prefs.data && !choices) setChoices(prefs.data.categories.map(({ code, inApp, push, email }) => ({ code, inApp, push, email })));
    if (prefs.data && !quiet) setQuiet(prefs.data.quietHours);
  }, [prefs.data, choices, quiet]);
  const save = useMutation({
    mutationFn: (body: { categories: Choice[]; quietHours: QuietHours }) => api.put<NotificationPreferences>('/notifications/preferences', body),
    onSuccess: (data) => {
      qc.setQueryData(['notification-prefs', accountId], data);
      onClose();
    },
  });

  const unmute = useMutation({
    mutationFn: (kind: string) => api.post<NotificationPreferences>('/notifications/unmute-kind', { kind }),
    onSuccess: (data) => qc.setQueryData(['notification-prefs', accountId], data),
  });

  const set = (code: Choice['code'], field: Field, value: boolean) =>
    setChoices((cs) => cs?.map((c) => (c.code === code ? { ...c, [field]: value } : c)) ?? cs);

  const data = prefs.data;
  const quietError = quiet?.enabled && quiet.start === quiet.end ? t('Başlangıç ve bitiş saati aynı olamaz.') : null;
  const columns: { field: Field; label: string }[] = [
    { field: 'inApp', label: t('Uygulamada') },
    { field: 'push', label: t('Telefonda') },
    { field: 'email', label: t('E-postada') },
  ];
  return (
    <Dialog open onClose={save.isPending || unmute.isPending ? undefined : onClose} fullWidth maxWidth="sm">
      <DialogTitle>{t('Bildirim ayarları')}</DialogTitle>
      <DialogContent>
        <ErrorAlert error={prefs.error ?? save.error ?? unmute.error} />
        {!data || !choices || !quiet ? (
          <Box sx={{ display: 'grid', placeItems: 'center', py: 4 }}>
            <CircularProgress size={24} aria-label={t('Yükleniyor')} />
          </Box>
        ) : (
          <>
            {!data.pushEnabled ? (
              <Alert severity="info" sx={{ mb: 2 }}>
                {t('Telefon bildirimleri bu sunucuda henüz açılmadı. Seçimleriniz saklanır, açıldığında geçerli olur.')}
              </Alert>
            ) : data.devices === 0 ? (
              <Alert severity="info" sx={{ mb: 2 }}>
                {t('Telefon bildirimi için mobil uygulamaya giriş yapıp bildirim iznini verin.')}
              </Alert>
            ) : null}
            {!data.emailEnabled && (
              <Alert severity="info" sx={{ mb: 2 }}>
                {t('E-posta bildirimleri bu sunucuda henüz açılmadı. Seçimleriniz saklanır, açıldığında geçerli olur.')}
              </Alert>
            )}
            <TableContainer>
            <Table size="small" aria-label={t('Bildirim türleri')}>
              <TableHead>
                <TableRow>
                  <TableCell>{t('Bildirim')}</TableCell>
                  {columns.map((col) => (
                    <TableCell key={col.field} align="center">
                      {col.label}
                    </TableCell>
                  ))}
                </TableRow>
              </TableHead>
              <TableBody>
                {data.categories.map((cat) => {
                  const c = choices.find((x) => x.code === cat.code) ?? cat;
                  const label = cat.code === 'REPORTS' ? t('Rapor dosyaları') : t(cat.label);
                  const description = cat.code === 'REPORTS'
                    ? t('Rapor dosyanız hazır olduğunda veya hazırlanamadığında haber alın.')
                    : t(cat.description);
                  return (
                    <TableRow key={cat.code}>
                      <TableCell>
                        <Typography variant="body2" fontWeight={600}>
                          {label}
                        </Typography>
                        <Typography variant="caption" color="text.secondary">
                          {cat.locked ? t('{description} Kapatılamaz.', { description }) : description}
                        </Typography>
                      </TableCell>
                      {columns.map((col) => (
                        <TableCell key={col.field} align="center">
                          <Checkbox
                            checked={c[col.field]}
                            disabled={cat.locked}
                            onChange={(e) => set(cat.code, col.field, e.target.checked)}
                            slotProps={{ input: { 'aria-label': `${label}: ${col.label.toLocaleLowerCase(currentLocale())}` } }}
                          />
                        </TableCell>
                      ))}
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
            </TableContainer>
            {!!data.mutedKinds?.length && (
              <>
                <Divider sx={{ my: 2 }} />
                <Typography variant="subtitle2" component="h3" gutterBottom>
                  {t('Sessize alınan bildirim türleri')}
                </Typography>
                <Stack component="ul" spacing={1} aria-label={t('Sessize alınan bildirim türleri')} sx={{ listStyle: 'none', m: 0, p: 0 }}>
                  {data.mutedKinds.map((m) => {
                    const name = m.sample ?? m.kind;
                    return (
                      <Stack component="li" key={m.kind} direction="row" alignItems="center" spacing={1} flexWrap="wrap" useFlexGap>
                        <Box sx={{ flex: '1 1 200px', minWidth: 0 }}>
                          <Typography variant="body2" sx={{ overflowWrap: 'anywhere' }}>
                            {name}
                          </Typography>
                          <Typography variant="caption" color="text.secondary">
                            {m.until ? t('{date} tarihine kadar sessiz', { date: fmtDateTime(m.until) }) : t('Süresiz sessiz')}
                          </Typography>
                        </Box>
                        <Button size="small" disabled={unmute.isPending} onClick={() => unmute.mutate(m.kind)} aria-label={`${t('Sessizi kaldır')}: ${name}`}>
                          {t('Sessizi kaldır')}
                        </Button>
                      </Stack>
                    );
                  })}
                </Stack>
              </>
            )}
            <Divider sx={{ my: 2 }} />
            <Stack spacing={1.5}>
              <FormControlLabel
                control={<Switch checked={quiet.enabled} onChange={(e) => setQuiet({ ...quiet, enabled: e.target.checked })} />}
                label={t('Sessiz saatler')}
              />
              <Typography variant="body2" color="text.secondary">
                {quiet.enabled
                  ? t('{describeRange} arasında telefona ve e-postaya bildirim gelmez. Uygulamada yine görünür.', { describeRange: describeRange(quiet.start, quiet.end) })
                  : t('Açarsanız seçtiğiniz saatlerde telefona ve e-postaya bildirim gelmez. Uygulamada yine görünür.')}
              </Typography>
              {quiet.enabled && (
                <>
                  <QuietRangeFields start={quiet.start} end={quiet.end} mode={quiet.mode} onChange={(v) => setQuiet({ ...quiet, ...v })} />
                  <TimeZoneField value={quiet.timeZone} onChange={(timeZone) => setQuiet({ ...quiet, timeZone })} />
                  {quietError && <Alert severity="error">{quietError}</Alert>}
                </>
              )}
            </Stack>
          </>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={save.isPending || unmute.isPending}>{t('Vazgeç')}</Button>
        <Button
          variant="contained"
          disabled={!choices || !quiet || !!quietError || save.isPending}
          onClick={() =>
            choices &&
            quiet &&
            save.mutate({ categories: choices.filter((c) => !data?.categories.find((x) => x.code === c.code)?.locked), quietHours: quiet })
          }
        >
          {t('Kaydet')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
