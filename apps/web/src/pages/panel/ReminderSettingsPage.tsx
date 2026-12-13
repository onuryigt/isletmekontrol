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

type Item = ReminderSettings['items'][number];
type NumKey = { [K in keyof ReminderPolicy]: ReminderPolicy[K] extends number ? K : never }[keyof ReminderPolicy];
type BoolKey = { [K in keyof ReminderPolicy]: ReminderPolicy[K] extends boolean ? K : never }[keyof ReminderPolicy];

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
        title="Otomatik hatırlatmalar"
        subtitle="Vardiya, giriş-çıkış ve görev hatırlatmaları kendiliğinden gider. Saatler işletmenin saatine göredir; telefon ve e-posta bildirimleri sessiz saatlere uyar."
        action={
          <Button component={RouterLink} to={LATE_PATH} variant="outlined">
            Bugün geç kalanlar
          </Button>
        }
      />
      <ErrorAlert error={settings.error} onRetry={() => void settings.refetch()} />
      {settings.isPending ? (
        <Loading />
      ) : items.length === 0 ? (
        !settings.error && <EmptyState title="Ayar görülebilecek işletme yok" />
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
    if (!Number.isInteger(n) || n < min || n > max) problems.push(`${FIELD_LABEL[k]} ${min} ile ${max} arasında olmalı.`);
  }
  const eveningMinute = hmToMinute(evening);
  const digestMinute = hmToMinute(digest);
  if (eveningMinute === null) problems.push('Akşam hatırlatma saatini SS:DD biçiminde yazın.');
  if (digestMinute === null) problems.push('Görev özeti saatini SS:DD biçiminde yazın.');
  if (form.clockOutEscalateMinutes <= form.clockOutMinutes) problems.push('Yöneticiye bildirim, çalışana hatırlatmadan sonra gitmeli.');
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
  const num = (k: NumKey, label: string, unit = 'dakika', disabled = false) => (
    <TextField
      size="small"
      type="number"
      label={label}
      value={Number.isFinite(form[k]) ? form[k] : ''}
      onChange={(e) => set(k, e.target.value === '' ? NaN : Number(e.target.value))}
      disabled={ro || disabled}
      slotProps={{ input: { endAdornment: <Typography variant="body2" color="text.secondary">{unit}</Typography> }, htmlInput: { min: LIMITS[k]?.[0], max: LIMITS[k]?.[1] } }}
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
          Saat dilimi: {item.timeZone}
          {item.updatedAt ? ` · Son değişiklik ${fmtDateTime(item.updatedAt)}${item.updatedByName ? `, ${item.updatedByName}` : ''}` : ' · Varsayılan ayarlar'}
        </Typography>
      </Stack>
      {ro && (
        <Alert severity="info" sx={{ mt: 1.5 }}>
          Bu ayarları yalnızca işletmeyi düzenleme yetkisi olan kişiler değiştirebilir.
        </Alert>
      )}

      <Group title="Vardiya hatırlatmaları">
        {toggle('shiftEveningEnabled', 'Akşamdan, ertesi günün vardiyasını hatırlat')}
        <TextField size="small" label="Akşam hatırlatma saati" value={evening} onChange={(e) => { setSaved(false); setEvening(e.target.value); }} disabled={ro || !form.shiftEveningEnabled} placeholder="20:00" sx={{ width: 230 }} />
        {toggle('shiftBeforeEnabled', 'Vardiya başlamadan önce hatırlat')}
        {num('shiftBeforeMinutes', 'Başlamadan önce', 'dakika', !form.shiftBeforeEnabled)}
        {toggle('remindUnconfirmed', 'Onaylanmamış vardiyalar için de hatırlat', 'Kapalıysa yalnızca çalışanın uygulamadan onayladığı vardiyalar hatırlatılır.')}
      </Group>

      <Group title="Geç kalma">
        {num('lateToleranceMinutes', 'Geç sayılma eşiği')}
        {toggle('notStartedEnabled', 'Vardiya başladığı halde giriş yapılmadıysa çalışana ve yöneticiye bildir')}
        {num('notStartedMinutes', 'Vardiya başladıktan sonra', 'dakika', !form.notStartedEnabled)}
        {toggle('lateArrivalEnabled', 'Geç giriş yapıldığında yöneticiye bildir')}
        {num('lateArrivalMinutes', 'En az gecikme', 'dakika', !form.lateArrivalEnabled)}
      </Group>

      <Group title="Çıkışı unutma">
        {toggle('clockOutEnabled', 'Vardiya bittiği halde çıkış yapılmadıysa hatırlat', 'Vardiyası olmayan girişlerde bitiş, girişten 10 saat sonrası sayılır.')}
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
          {num('clockOutMinutes', 'Çalışana, bitişten sonra', 'dakika', !form.clockOutEnabled)}
          {num('clockOutEscalateMinutes', 'Yöneticiye, bitişten sonra', 'dakika', !form.clockOutEnabled)}
        </Stack>
      </Group>

      <Group title="Görevler">
        {toggle('taskDueEnabled', 'Son zamanı yaklaşan görevi hatırlat')}
        {num('taskDueMinutes', 'Son zamandan önce', 'dakika', !form.taskDueEnabled)}
        {toggle('taskOverdueEnabled', 'Süresi geçen görevi bir kez hatırlat', 'Acil görevlerde görevleri yöneten kişilere de bildirim gider.')}
        {toggle('taskDigestEnabled', 'Yöneticilere akşam görev özeti gönder', 'Yalnızca geciken ya da değerlendirme bekleyen görev varsa gider.')}
        <TextField size="small" label="Görev özeti saati" value={digest} onChange={(e) => { setSaved(false); setDigest(e.target.value); }} disabled={ro || !form.taskDigestEnabled} placeholder="19:00" sx={{ width: 230 }} />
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
              Ayarlar kaydedildi.
            </Alert>
          )}
          <Stack direction="row" spacing={1}>
            <Button
              variant="contained"
              disabled={!dirty || problems.length > 0 || save.isPending}
              onClick={() =>
                save.mutate({ ...form, shiftEveningMinute: eveningMinute!, taskDigestMinute: digestMinute! }, { onSuccess: () => setSaved(true) })
              }
            >
              Kaydet
            </Button>
            <Button
              disabled={!dirty || save.isPending}
              onClick={() => {
                setForm(item.policy);
                setEvening(minuteToHm(item.policy.shiftEveningMinute));
                setDigest(minuteToHm(item.policy.taskDigestMinute));
              }}
            >
              Vazgeç
            </Button>
          </Stack>
        </>
      )}
    </Card>
  );
}

const FIELD_LABEL: Record<NumKey, string> = {
  shiftEveningMinute: 'Akşam hatırlatma saati',
  shiftBeforeMinutes: 'Vardiyadan önce hatırlatma',
  lateToleranceMinutes: 'Geç sayılma eşiği',
  notStartedMinutes: 'Giriş yapılmadı bildirimi',
  lateArrivalMinutes: 'Geç giriş eşiği',
  clockOutMinutes: 'Çıkış hatırlatması',
  clockOutEscalateMinutes: 'Yöneticiye çıkış bildirimi',
  taskDueMinutes: 'Görev hatırlatması',
  taskDigestMinute: 'Görev özeti saati',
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
