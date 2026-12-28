import { Alert, Box, Button, Checkbox, Chip, Divider, FormControlLabel, MenuItem, Stack, TextField, Typography } from '@mui/material';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router-dom';

import type { NotificationCategoryPref, NotificationPreferences } from '../../../api/types';
import { ErrorAlert, Loading } from '../../../components/common';
import { NotificationSettingsDialog } from '../../../components/NotificationSettings';
import { describeRange } from '../../../components/QuietHours';
import { SectionCard } from '../../../components/ui';
import { dateFormat, t } from '../../../i18n';
import { useAccountQuery } from '../../../lib/queries';
import { useSession } from '../../../lib/session';
import { SubscriptionsTab } from '../report-delivery/ReportDeliveryPage';

const PREFS_PATH = '/notifications/preferences';
const BRIEF = 'ASSISTANT_BRIEF';
const hours = Array.from({ length: 24 }, (_, i) => i);
const hourLabel = (hour: number) => String(hour).padStart(2, '0') + ':00';

type Schedule = NonNullable<NotificationPreferences['assistantBrief']>;
type Draft = Omit<Schedule, 'enabled'> & Pick<NotificationCategoryPref, 'email' | 'push'>;
type Change = { assistantBrief: Schedule; categories?: Pick<NotificationCategoryPref, 'code' | 'inApp' | 'push' | 'email'>[] };

export function AiNotificationsTab() {
  const { accountId } = useSession();
  const prefs = useAccountQuery<NotificationPreferences>('notification-prefs', PREFS_PATH);
  const category = prefs.data?.categories.find((item) => item.code === BRIEF);
  return (
    <Stack key={accountId} spacing={2.5}>
      <SectionCard title={t('Günlük şube özeti')} subtitle={t('Dünkü fiş sayısını ve ortalama hesabı görün, net ciroyu geçen haftanın aynı günüyle karşılaştırın. Özet kredi harcamaz.')}>
        {prefs.isLoading && <Loading />}
        <ErrorAlert error={prefs.error} onRetry={() => void prefs.refetch()} />
        {prefs.data && !prefs.error && (
          prefs.data.assistantBrief && category
            ? <BriefForm prefs={prefs.data} schedule={prefs.data.assistantBrief} category={category} />
            : <Alert severity="info">{t('Bu hesapta asistan özeti kullanılamıyor.')}</Alert>
        )}
      </SectionCard>
      {prefs.data?.assistantMonthly && !prefs.error && (
        <SectionCard title={t('Ay sonu önerisi')} subtitle={t('Ay kapanınca satışınızı önceki ayla karşılaştıran öneri hazırlanır ve asistanda sohbet olarak açılır.')}>
          <MonthlyForm prefs={prefs.data} schedule={prefs.data.assistantMonthly} />
        </SectionCard>
      )}
      <SectionCard title={t('Günlük ve haftalık e-posta raporları')}>
        <SubscriptionsTab />
      </SectionCard>
    </Stack>
  );
}

type Monthly = NonNullable<NotificationPreferences['assistantMonthly']>;

function MonthlyForm({ prefs, schedule }: { prefs: NotificationPreferences; schedule: Monthly }) {
  const { api, accountId } = useSession();
  const client = useQueryClient();
  const [edits, setEdits] = useState<Partial<Omit<Monthly, 'enabled'>>>({});
  const branches = prefs.assistantBriefBranches ?? [];
  const branchId = edits.branchId ?? schedule.branchId ?? (branches.length === 1 ? branches[0].id : null);
  const branch = branches.find((b) => b.id === branchId);
  const comment = edits.comment ?? schedule.comment;
  const muted = !prefs.categories.find((c) => c.code === 'ASSISTANT_REPLIES')?.inApp || prefs.mutedKinds?.some((k) => k.kind === 'AI_REPLY_MONTHLY');
  const active = schedule.enabled && !!branches.find((b) => b.id === schedule.branchId);
  const changed = branchId !== schedule.branchId || comment !== schedule.comment;
  const save = useMutation({
    mutationFn: (assistantMonthly: Monthly) => api.put<NotificationPreferences>(PREFS_PATH, { assistantMonthly }),
    onSuccess: async (data) => {
      await client.cancelQueries({ queryKey: ['notification-prefs', accountId] });
      client.setQueryData(['notification-prefs', accountId], data);
      setEdits({});
    },
  });
  const edit = (patch: typeof edits) => { save.reset(); setEdits((prev) => ({ ...prev, ...patch })); };
  return (
    <Stack spacing={2}>
      <Stack direction="row" useFlexGap alignItems="center" flexWrap="wrap" spacing={1}>
        <Chip size="small" label={active && !muted ? t('Etkin') : schedule.enabled ? t('Duraklatıldı') : t('Kapalı|anahtar')} color={active && !muted ? 'success' : 'default'} />
        {active && !muted && !changed && branch && prefs.assistantMonthlyNextAt && (
          <Typography variant="body2">
            {t('Sıradaki öneri {tarih}', { tarih: dateFormat({ day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', timeZone: branch.timezone }).format(new Date(prefs.assistantMonthlyNextAt)) })}
          </Typography>
        )}
      </Stack>
      {(!branches.length || (branchId && !branch)) && <Alert severity="warning">{t('Özet için aynı şubede asistan ve satış görüntüleme yetkisi gerekir.')}</Alert>}
      {branches.length > 0 && (
        <>
          <TextField select fullWidth label={t('Şube')} value={branch?.id ?? ''} disabled={save.isPending} onChange={(e) => edit({ branchId: e.target.value })}>
            {branches.map((b) => <MenuItem key={b.id} value={b.id}>{b.businessName} · {b.name}</MenuItem>)}
          </TextField>
          <Box>
            <FormControlLabel control={<Checkbox checked={comment} disabled={save.isPending} onChange={(e) => edit({ comment: e.target.checked })} />} label={t('Yapay zekâ yorumu ekle')} />
            <Typography variant="body2" color="text.secondary">
              {comment ? t('Yorum ayda bir kez kredi harcar.') : t('Öneri yalnız raporlarınızdaki sayılardan hazırlanır, kredi harcamaz.')}
            </Typography>
          </Box>
        </>
      )}
      {schedule.enabled && muted && <Alert severity="warning">{t('Asistan yanıtları bildirimi kapalı olduğu için öneri hazırlanmaz. Bildirim ayarlarından açın.')}</Alert>}
      <ErrorAlert error={save.error} />
      {save.isSuccess && <Alert severity="success" role="status">{t('Bildirim tercihleri kaydedildi.')}</Alert>}
      <Stack direction={{ xs: 'column', sm: 'row' }} useFlexGap flexWrap="wrap" spacing={1}>
        {branches.length > 0 && (
          <Button variant="contained" disabled={!branch || save.isPending || (active && !changed)} onClick={() => branch && save.mutate({ enabled: true, branchId: branch.id, comment })}>
            {active ? t('Öneri ayarını kaydet') : t('Öneriyi etkinleştir')}
          </Button>
        )}
        {schedule.enabled && <Button variant="outlined" disabled={save.isPending} onClick={() => save.mutate({ ...schedule, enabled: false })}>{t('Öneriyi durdur')}</Button>}
      </Stack>
    </Stack>
  );
}

function BriefForm({ prefs, schedule, category }: {
  prefs: NotificationPreferences;
  schedule: Schedule;
  category: NotificationCategoryPref;
}) {
  const { api, accountId, user } = useSession();
  const client = useQueryClient();
  const [settings, setSettings] = useState(false);
  const [edits, setEdits] = useState<Partial<Draft>>({});
  const branches = prefs.assistantBriefBranches ?? [];
  // Yetkisi kalkan bir şubenin yerine sessizce başka bir şube seçmeyin.
  const branchId = edits.branchId ?? schedule.branchId ?? (branches.length === 1 ? branches[0].id : null);
  const branch = branches.find((b) => b.id === branchId);
  const cutoff = branch?.cutoffHour ?? 0;
  const sendHour = Math.max(edits.sendHour ?? schedule.sendHour, cutoff);
  const risksOnly = edits.risksOnly ?? schedule.risksOnly;
  const email = edits.email ?? category.email;
  const push = edits.push ?? category.push;
  const muted = prefs.mutedKinds?.some((kind) => kind.kind === BRIEF);
  const quiet = prefs.quietHours;
  const savedBranch = branches.find((b) => b.id === schedule.branchId);
  const active = schedule.enabled && category.inApp && !muted && !!savedBranch;
  const changed = branchId !== schedule.branchId || sendHour !== schedule.sendHour || risksOnly !== schedule.risksOnly ||
    email !== category.email || push !== category.push;

  const save = useMutation({
    mutationFn: (body: Change) => api.put<NotificationPreferences>(PREFS_PATH, body),
    onSuccess: async (data) => {
      // Ayarlar penceresinden veya yeniden odaklanmadan gelen eski GET yanıtı bu kaydı ezmesin.
      await client.cancelQueries({ queryKey: ['notification-prefs', accountId] });
      client.setQueryData(['notification-prefs', accountId], data);
      setEdits({});
    },
  });

  function edit(patch: Partial<Draft>) {
    save.reset();
    setEdits((prev) => ({ ...prev, ...patch }));
  }

  function enable() {
    if (!branch || muted || save.isPending) return;
    save.mutate({
      assistantBrief: { enabled: true, branchId: branch.id, sendHour, risksOnly },
      categories: [{ code: BRIEF, inApp: true, email, push }],
    });
  }

  return (
    <Stack spacing={2}>
      <Stack direction="row" useFlexGap alignItems="center" flexWrap="wrap" spacing={1}>
        <Chip size="small" label={active ? t('Etkin') : schedule.enabled ? t('Duraklatıldı') : t('Kapalı|anahtar')} color={active ? 'success' : 'default'} />
        {active && savedBranch && changed && (
          <Typography variant="body2" color="text.secondary">
            {savedBranch.businessName} · {savedBranch.name} · {hourLabel(Math.max(schedule.sendHour, savedBranch.cutoffHour))} · {savedBranch.timezone}
          </Typography>
        )}
        {active && !changed && branch && prefs.assistantBriefNextAt && (
          <Typography variant="body2">
            {t('Sonraki kontrol {tarih}', {
              tarih: dateFormat({ day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', timeZone: branch.timezone })
                .format(new Date(prefs.assistantBriefNextAt)),
            })} · {branch.timezone}
          </Typography>
        )}
      </Stack>
      {(!branches.length || (branchId && !branch)) && (
        <Alert severity="warning">{t('Özet için aynı şubede asistan ve satış görüntüleme yetkisi gerekir.')}</Alert>
      )}
      {branches.length > 0 && (
        <>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <TextField
              select fullWidth label={t('Şube')} value={branch?.id ?? ''} disabled={save.isPending}
              onChange={(e) => edit({ branchId: e.target.value })}
              helperText={branch ? branch.timezone : t('Şube seçin')}
            >
              {branches.map((b) => <MenuItem key={b.id} value={b.id}>{b.businessName} · {b.name}</MenuItem>)}
            </TextField>
            <TextField
              select fullWidth label={t('Gönderim saati')} value={sendHour} disabled={!branch || save.isPending}
              onChange={(e) => edit({ sendHour: Number(e.target.value) })}
              helperText={cutoff > 0 ? t('Satış günü {saat} itibarıyla kapanır.', { saat: hourLabel(cutoff) }) : undefined}
            >
              {hours.map((hour) => <MenuItem key={hour} value={hour} disabled={hour < cutoff}>{hourLabel(hour)}</MenuItem>)}
            </TextField>
          </Stack>
          <Box>
            <FormControlLabel
              control={<Checkbox checked={risksOnly} disabled={save.isPending} onChange={(e) => edit({ risksOnly: e.target.checked })} />}
              label={t('Yalnızca risk varsa bildir')}
            />
            <Typography variant="body2" color="text.secondary">
              {t('Geçen haftanın aynı gününe göre satış durduğunda veya net ciro en az %30 düştüğünde uyarır. İptal oranı en az 3 iptalle %10’a ulaştığında da uyarır.')}
            </Typography>
          </Box>
          <Divider />
          <Box>
            <Typography variant="subtitle2">{t('Bildirim kanalları')}</Typography>
            <Stack direction={{ xs: 'column', sm: 'row' }} useFlexGap flexWrap="wrap">
              <FormControlLabel control={<Checkbox checked disabled />} label={t('Uygulamada')} />
              <FormControlLabel
                control={<Checkbox checked={email} disabled={save.isPending} onChange={(e) => edit({ email: e.target.checked })} />}
                label={t('E-posta')}
              />
              <FormControlLabel
                control={<Checkbox checked={push} disabled={save.isPending} onChange={(e) => edit({ push: e.target.checked })} />}
                label={t('Telefonda')}
              />
            </Stack>
            {email && <Typography variant="body2" color="text.secondary" sx={{ overflowWrap: 'anywhere' }}>{user?.email}</Typography>}
          </Box>
          {!category.inApp && <Alert severity="info">{t('Özeti açtığınızda uygulama içi bildirimler de bu özet için açılır.')}</Alert>}
          {email && !prefs.emailEnabled && (
            <Alert severity="info">{t('E-posta bildirimleri bu sunucuda henüz açılmadı. Seçimleriniz saklanır, açıldığında geçerli olur.')}</Alert>
          )}
          {push && !prefs.pushEnabled && (
            <Alert severity="info">{t('Telefon bildirimleri bu sunucuda henüz açılmadı. Seçimleriniz saklanır, açıldığında geçerli olur.')}</Alert>
          )}
          {push && prefs.pushEnabled && prefs.devices === 0 && (
            <Alert severity="info">{t('Telefon bildirimi için mobil uygulamaya giriş yapıp bildirim iznini verin.')}</Alert>
          )}
          {(email || push) && quiet.enabled && (
            <Typography variant="body2" color="text.secondary">
              {t('{describeRange} arasında telefona ve e-postaya bildirim gelmez. Uygulamada yine görünür.', {
                describeRange: describeRange(quiet.start, quiet.end) + ' (' + quiet.timeZone + ')',
              })} {quiet.mode === 'DIGEST' ? t('Bitince toplu gönderilsin') : t('Hiç gönderilmesin')}
            </Typography>
          )}
          {muted && <Alert severity="warning">{t('Özet sessizde. Bildirim ayarlarından sessizi kaldırın.')}</Alert>}
        </>
      )}
      <ErrorAlert error={save.error} />
      {save.isSuccess && <Alert severity="success" role="status">{t('Bildirim tercihleri kaydedildi.')}</Alert>}
      <Stack direction={{ xs: 'column', sm: 'row' }} useFlexGap flexWrap="wrap" spacing={1}>
        {branches.length > 0 && (
          <Button variant="contained" disabled={!branch || !!muted || save.isPending || (active && !changed)} onClick={enable}>
            {active ? t('Değişiklikleri kaydet') : t('Özeti etkinleştir')}
          </Button>
        )}
        {schedule.enabled && (
          <Button variant="outlined" disabled={save.isPending} onClick={() => save.mutate({ assistantBrief: { ...schedule, enabled: false } })}>
            {t('Özeti durdur')}
          </Button>
        )}
        <Button disabled={save.isPending} onClick={() => { save.reset(); setSettings(true); }}>{t('Bildirim ayarları')}</Button>
        <Button component={Link} to="/panel/bildirimler">{t('Bildirimlere git')}</Button>
      </Stack>
      {settings && <NotificationSettingsDialog onClose={() => setSettings(false)} />}
    </Stack>
  );
}
