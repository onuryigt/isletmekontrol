/**
 * Otomatik hatırlatma ayarları (42. aşama), işletme başına: vardiya
 * hatırlatmaları, geç kalma ve çıkış unutma bildirimleri, görev
 * hatırlatmaları. Saatler işletmenin saat dilimine göredir; telefona ve
 * e-postaya giden bildirimler kişinin ve şubenin sessiz saatlerine uyar.
 */
import {
  Alert,
  Box,
  Button,
  Card,
  Divider,
  FormControlLabel,
  Stack,
  Switch,
  TextField,
  Typography,
} from '@mui/material';
import { type ReactNode, useEffect, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import { EmptyState, ErrorAlert, Loading, PageHeader } from '../../components/common';
import { fmtDateTime } from '../../lib/format';
import { hmToMinute, LATE_PATH, minuteToHm, type ReminderPolicy, type ReminderSettings, useReminderSettings } from '../../lib/notices';
import { useAccountMutation } from '../../lib/queries';
import { t, tx } from '../../i18n';

type Item = ReminderSettings['items'][number];
type NumKey = { [K in keyof ReminderPolicy]-?: ReminderPolicy[K] extends number ? K : never }[keyof ReminderPolicy];
type BoolKey = { [K in keyof ReminderPolicy]-?: ReminderPolicy[K] extends boolean ? K : never }[keyof ReminderPolicy];

const LIMITS: Partial<Record<NumKey, [number, number]>> = {
  shiftBeforeMinutes: [5, 720],
  lateToleranceMinutes: [0, 120],
  notStartedMinutes: [1, 240],
  lateArrivalMinutes: [1, 240],
  clockOutMinutes: [5, 720],
  clockOutEscalateMinutes: [5, 1440],
  taskDueMinutes: [5, 1440],
};

export function ReminderSettingsPage() {
  const settings = useReminderSettings();
  const items = settings.data?.items ?? [];
  return (
    <>
      <PageHeader
        title={t('Otomatik hatırlatmalar')}
        subtitle={t('Vardiya, giriş-çıkış ve görev hatırlatmaları kendiliğinden gider. Saatler işletmenin saatine göredir; telefon ve e-posta bildirimleri sessiz saatlere uyar.')}
        action={
          <Button component={RouterLink} to={LATE_PATH} variant="outlined">
            {t('Bugün geç kalanlar')}
          </Button>
        }
      />
      <ErrorAlert error={settings.error} onRetry={() => void settings.refetch()} />
      {settings.isPending ? (
        <Loading />
      ) : items.length === 0 ? (
        !settings.error && <EmptyState title={t('Ayar görülebilecek işletme yok')} />
      ) : (
        <Stack spacing={3}>
          {items.map((it) => (
            <PolicyCard key={it.businessId} item={it} />
          ))}
        </Stack>
      )}
    </>
  );
}

function PolicyCard({ item }: { item: Item }) {
  const [form, setForm] = useState<ReminderPolicy>(item.policy);
  const [evening, setEvening] = useState(minuteToHm(item.policy.shiftEveningMinute));
  const [digest, setDigest] = useState(minuteToHm(item.policy.taskDigestMinute));
  const [saved, setSaved] = useState(false);
  const save = useAccountMutation((api, body: Partial<ReminderPolicy>) => api.put(`/reminder-settings/${item.businessId}`, body), ['reminder-settings', 'late-list']);
  useEffect(() => {
    setForm(item.policy);
    setEvening(minuteToHm(item.policy.shiftEveningMinute));
    setDigest(minuteToHm(item.policy.taskDigestMinute));
  }, [item.policy]);
  const ro = !item.canEdit;
  const set = <K extends keyof ReminderPolicy>(k: K, v: ReminderPolicy[K]) => {
    setSaved(false);
    setForm((f) => ({ ...f, [k]: v }));
  };

  const problems: string[] = [];
  for (const [k, [min, max]] of Object.entries(LIMITS) as [NumKey, [number, number]][]) {
    const n = form[k];
    if (!Number.isInteger(n) || n < min || n > max) problems.push(t('{alan} {min} ile {max} arasında olmalı.', { alan: t(FIELD_LABEL[k]), min, max }));
  }
  const eveningMinute = hmToMinute(evening);
  const digestMinute = hmToMinute(digest);
  if (eveningMinute === null) problems.push(t('Akşam hatırlatma saatini SS:DD biçiminde yazın.'));
  if (digestMinute === null) problems.push(t('Görev özeti saatini SS:DD biçiminde yazın.'));
  if (form.clockOutEscalateMinutes <= form.clockOutMinutes) problems.push(t('Yöneticiye bildirim, çalışana hatırlatmadan sonra gitmeli.'));
  const dirty =
    JSON.stringify({ ...form, shiftEveningMinute: eveningMinute, taskDigestMinute: digestMinute }) !== JSON.stringify(item.policy);

  const toggle = (k: BoolKey, label: string, help?: string) => (
    <Box>
      <FormControlLabel control={<Switch checked={form[k]} onChange={(e) => set(k, e.target.checked)} disabled={ro} />} label={label} />
      {help && (
        <Typography variant="body2" color="text.secondary" sx={{ ml: 6, mt: -0.5 }}>
          {help}
        </Typography>
      )}
    </Box>
  );
  const num = (k: NumKey, label: string, unit: string = tx('dakika'), disabled = false) => (
    <TextField
      size="small"
      type="number"
      label={label}
      value={Number.isFinite(form[k]) ? form[k] : ''}
      onChange={(e) => set(k, e.target.value === '' ? NaN : Number(e.target.value))}
      disabled={ro || disabled}
      slotProps={{ input: { endAdornment: <Typography variant="body2" color="text.secondary">{t(unit)}</Typography> }, htmlInput: { min: LIMITS[k]?.[0], max: LIMITS[k]?.[1] } }}
      sx={{ width: 230 }}
    />
  );

  return (
    <Card component="section" aria-label={item.businessName} sx={{ p: 2.5 }}>
      <Stack direction="row" alignItems="baseline" spacing={1} flexWrap="wrap" useFlexGap>
        <Typography variant="h6" component="h2">
          {item.businessName}
        </Typography>
        <Typography variant="body2" color="text.secondary">
          {t('Saat dilimi: {dilim}', { dilim: item.timeZone })}
          {' · '}{item.updatedAt ? t('Son değişiklik {zaman}', { zaman: fmtDateTime(item.updatedAt) }) + (item.updatedByName ? `, ${item.updatedByName}` : '') : t('Varsayılan ayarlar')}
        </Typography>
      </Stack>
      {ro && (
        <Alert severity="info" sx={{ mt: 1.5 }}>
          {t('Bu ayarları yalnızca işletmeyi düzenleme yetkisi olan kişiler değiştirebilir.')}
        </Alert>
      )}

      <Group title={t('Vardiya hatırlatmaları')}>
        {toggle('shiftEveningEnabled', t('Akşamdan, ertesi günün vardiyasını hatırlat'))}
        <TextField size="small" label={t('Akşam hatırlatma saati')} value={evening} onChange={(e) => { setSaved(false); setEvening(e.target.value); }} disabled={ro || !form.shiftEveningEnabled} placeholder="20:00" sx={{ width: 230 }} />
        {toggle('shiftBeforeEnabled', t('Vardiya başlamadan önce hatırlat'))}
        {num('shiftBeforeMinutes', t('Başlamadan önce'), 'dakika', !form.shiftBeforeEnabled)}
        {toggle('remindUnconfirmed', t('Onaylanmamış vardiyalar için de hatırlat'), t('Kapalıysa yalnızca çalışanın uygulamadan onayladığı vardiyalar hatırlatılır.'))}
      </Group>

      <Group title={t('Geç kalma')}>
        {num('lateToleranceMinutes', t('Geç sayılma eşiği'))}
        {toggle('notStartedEnabled', t('Vardiya başladığı halde giriş yapılmadıysa çalışana ve yöneticiye bildir'))}
        {num('notStartedMinutes', t('Vardiya başladıktan sonra'), 'dakika', !form.notStartedEnabled)}
        {form.noShowEnabled !== undefined && (
          <Box>
            <FormControlLabel control={<Switch checked={form.noShowEnabled} onChange={(e) => set('noShowEnabled', e.target.checked)} disabled={ro} />} label={t('Gün bittiğinde mesaiye hiç gelmeyenleri yöneticiye bildir')} />
            <Typography variant="body2" color="text.secondary" sx={{ ml: 6, mt: -0.5 }}>
              {t('Şubede giriş-çıkış kullanılmaya başlayınca kendiliğinden gider. İzinli olanlar yazılmaz.')}
            </Typography>
          </Box>
        )}
        {toggle('lateArrivalEnabled', t('Geç giriş yapıldığında yöneticiye bildir'))}
        {num('lateArrivalMinutes', t('En az gecikme'), 'dakika', !form.lateArrivalEnabled)}
      </Group>

      <Group title={t('Çıkışı unutma')}>
        {toggle('clockOutEnabled', t('Vardiya bittiği halde çıkış yapılmadıysa hatırlat'), t('Vardiyası olmayan girişlerde bitiş, girişten 10 saat sonrası sayılır.'))}
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
          {num('clockOutMinutes', t('Çalışana, bitişten sonra'), 'dakika', !form.clockOutEnabled)}
          {num('clockOutEscalateMinutes', t('Yöneticiye, bitişten sonra'), 'dakika', !form.clockOutEnabled)}
        </Stack>
      </Group>

      <Group title={t('Görevler')}>
        {toggle('taskDueEnabled', t('Son zamanı yaklaşan görevi hatırlat'))}
        {num('taskDueMinutes', t('Son zamandan önce'), 'dakika', !form.taskDueEnabled)}
        {toggle('taskOverdueEnabled', t('Süresi geçen görevi bir kez hatırlat'), t('Acil görevlerde görevleri yöneten kişilere de bildirim gider.'))}
        {toggle('taskDigestEnabled', t('Yöneticilere akşam görev özeti gönder'), t('Yalnızca geciken ya da değerlendirme bekleyen görev varsa gider.'))}
        <TextField size="small" label={t('Görev özeti saati')} value={digest} onChange={(e) => { setSaved(false); setDigest(e.target.value); }} disabled={ro || !form.taskDigestEnabled} placeholder="19:00" sx={{ width: 230 }} />
      </Group>

      {!ro && (
        <>
          <Divider sx={{ my: 2 }} />
          {problems.length > 0 && dirty && (
            <Alert severity="warning" sx={{ mb: 1.5 }}>
              {problems[0]}
            </Alert>
          )}
          <ErrorAlert error={save.error} />
          {saved && (
            <Alert severity="success" sx={{ mb: 1.5 }}>
              {t('Ayarlar kaydedildi.')}
            </Alert>
          )}
          <Stack direction="row" spacing={1}>
            <Button
              variant="contained"
              disabled={!dirty || problems.length > 0 || save.isPending}
              onClick={() => {
                const { noShowEnabled, ...rest } = form;
                save.mutate(
                  // Bu anahtar bir kez gönderilince "giriş yapılmadı" ayarını izlemeyi bırakır; dokunulmadıysa gönderilmez.
                  { ...rest, ...(noShowEnabled !== item.policy.noShowEnabled ? { noShowEnabled } : {}), shiftEveningMinute: eveningMinute!, taskDigestMinute: digestMinute! },
                  { onSuccess: () => setSaved(true) },
                );
              }}
            >
              {t('Kaydet')}
            </Button>
            <Button
              disabled={!dirty || save.isPending}
              onClick={() => {
                setForm(item.policy);
                setEvening(minuteToHm(item.policy.shiftEveningMinute));
                setDigest(minuteToHm(item.policy.taskDigestMinute));
              }}
            >
              {t('Vazgeç')}
            </Button>
          </Stack>
        </>
      )}
    </Card>
  );
}

const FIELD_LABEL: Record<NumKey, string> = {
  shiftEveningMinute: tx('Akşam hatırlatma saati'),
  shiftBeforeMinutes: tx('Vardiyadan önce hatırlatma'),
  lateToleranceMinutes: tx('Geç sayılma eşiği'),
  notStartedMinutes: tx('Giriş yapılmadı bildirimi'),
  lateArrivalMinutes: tx('Geç giriş eşiği'),
  clockOutMinutes: tx('Çıkış hatırlatması'),
  clockOutEscalateMinutes: tx('Yöneticiye çıkış bildirimi'),
  taskDueMinutes: tx('Görev hatırlatması'),
  taskDigestMinute: tx('Görev özeti saati'),
};

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Box sx={{ mt: 2.5 }}>
      <Typography component="h3" fontWeight={600} sx={{ mb: 1 }}>
        {title}
      </Typography>
      <Stack spacing={1.25} alignItems="flex-start">
        {children}
      </Stack>
    </Box>
  );
}
