import { Alert, Autocomplete, Box, Button, Checkbox, Chip, Divider, FormControlLabel, MenuItem, Stack, TextField, Typography } from '@mui/material';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';

import type { NotificationCategoryPref, NotificationPreferences } from '../../../api/types';
import { ConfirmDialog, ErrorAlert, Loading } from '../../../components/common';
import { NotificationSettingsDialog } from '../../../components/NotificationSettings';
import { describeRange } from '../../../components/QuietHours';
import { SectionCard } from '../../../components/ui';
import { dateFormat, t } from '../../../i18n';
import { AI_INVALIDATE, AI_PATH } from '../../../lib/ai';
import { useAccountQuery } from '../../../lib/queries';
import { useSession } from '../../../lib/session';
import { SubscriptionsTab } from '../report-delivery/ReportDeliveryPage';
import { heldRequestId, type PastMonth, releaseRequestId } from './pastMonthRequest';

const PREFS_PATH = '/notifications/preferences';
const BRIEF = 'ASSISTANT_BRIEF';
const hours = Array.from({ length: 24 }, (_, i) => i);
const hourLabel = (hour: number) => String(hour).padStart(2, '0') + ':00';

type Schedule = NonNullable<NotificationPreferences['assistantBrief']>;
type Branch = NonNullable<NotificationPreferences['assistantBriefBranches']>[number];
type Draft = Omit<Schedule, 'enabled'> & Pick<NotificationCategoryPref, 'email' | 'push'>;
type Change = { assistantBrief: Schedule; categories?: Pick<NotificationCategoryPref, 'code' | 'inApp' | 'push' | 'email'>[] };
const branchLabel = (branch: Branch) => branch.businessName + ' · ' + branch.name;

// Sunucunun hesapladığı anı, gece yarısını da kapsayabilen kişisel aralığa çevir.
function inQuietHours(next: Date, quiet: NotificationPreferences['quietHours']) {
  try {
    const format = dateFormat({ hour: '2-digit', minute: '2-digit', hourCycle: 'h23', numberingSystem: 'latn', timeZone: quiet.timeZone });
    const parts = Object.fromEntries(format.formatToParts(next).map(({ type, value }) => [type, value]));
    const time = parts.hour + ':' + parts.minute;
    return quiet.start > quiet.end ? time >= quiet.start || time < quiet.end : time >= quiet.start && time < quiet.end;
  } catch {
    return false;
  }
}

export function AiNotificationsTab({ openingBranchId }: { openingBranchId?: string }) {
  const { accountId } = useSession();
  const prefs = useAccountQuery<NotificationPreferences>('notification-prefs', PREFS_PATH);
  return (
    <Stack key={JSON.stringify([accountId, openingBranchId])} spacing={2.5}>
      <SectionCard title={t('Günlük şube özeti')} subtitle={t('Dünkü fiş sayısını ve ortalama hesabı görün, net ciroyu geçen haftanın aynı günüyle karşılaştırın. Özet kredi harcamaz.')}>
        <DailyBrief prefs={prefs} openingBranchId={openingBranchId} />
      </SectionCard>
      {prefs.data?.assistantMonthly && !prefs.error && (
        <SectionCard title={t('Ay sonu önerisi')} subtitle={t('Ay kapanınca satışınızı önceki ayla karşılaştıran öneri hazırlanır ve asistanda sohbet olarak açılır.')}>
          <MonthlyForm prefs={prefs.data} schedule={prefs.data.assistantMonthly} />
        </SectionCard>
      )}
      {!!prefs.data?.assistantMonthlyChoices?.length && !prefs.error && (
        <SectionCard title={t('Geçmiş bir ay için öneri')} subtitle={t('Seçtiğiniz ayı bir önceki ayla karşılaştıran öneri şimdi hazırlanır ve asistanda sohbet olarak açılır.')}>
          <PastMonthForm branches={prefs.data.assistantBriefBranches ?? []} choices={prefs.data.assistantMonthlyChoices} />
        </SectionCard>
      )}
      <SectionCard title={t('Günlük ve haftalık e-posta raporları')}>
        <SubscriptionsTab />
      </SectionCard>
    </Stack>
  );
}

/** YYYY-AA ayları, yeniden eskiye. */
function monthsBetween(from: string, to: string) {
  const out: string[] = [];
  let [y, m] = to.split('-').map(Number);
  for (let key = to; key >= from; key = `${y}-${String(m).padStart(2, '0')}`) {
    out.push(key);
    if (--m === 0) { m = 12; y--; }
  }
  return out;
}

function PastMonthForm({ branches, choices }: { branches: Branch[]; choices: NonNullable<NotificationPreferences['assistantMonthlyChoices']> }) {
  const { api, accountId, view } = useSession();
  const client = useQueryClient();
  const navigate = useNavigate();
  const usable = branches.filter((b) => choices.some((c) => c.branchId === b.id));
  const [picked, setPicked] = useState<{ branchId?: string; month?: string }>({});
  const [comment, setComment] = useState(false);
  const branchId = picked.branchId ?? (usable.length === 1 ? usable[0].id : '');
  const range = choices.find((c) => c.branchId === branchId) ?? choices[0];
  const months = monthsBetween(range.from, range.to);
  const month = picked.month && months.includes(picked.month) ? picked.month : months[0];
  const shown = useRef(false);
  useEffect(() => {
    shown.current = true;
    return () => { shown.current = false; };
  }, []);
  const prepare = useMutation({
    mutationFn: async (choice: PastMonth) => {
      const requestId = heldRequestId(accountId, choice);
      return { requestId, ...(await api.post<{ conversationId: string }>('/ai/monthly-advice', { requestId, ...choice })) };
    },
    onSuccess: async ({ conversationId, requestId }, choice) => {
      releaseRequestId(accountId, choice, requestId);
      await Promise.all(AI_INVALIDATE.map((k) => client.invalidateQueries({ queryKey: [k] })));
      // Kişi bu arada başka sekmeye ya da hesaba geçtiyse oradan alınmaz; öneri sohbet listesinde durur.
      if (shown.current) navigate(`${AI_PATH}?sekme=asistan&sohbet=${conversationId}`);
    },
  });
  const change = (patch: typeof picked) => { prepare.reset(); setPicked((p) => ({ ...p, ...patch })); };
  const monthName = (key: string) => dateFormat({ month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${key}-01T00:00:00Z`));
  return (
    <Stack spacing={2}>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
        <TextField select fullWidth label={t('Şube')} value={branchId} disabled={prepare.isPending} onChange={(e) => change({ branchId: e.target.value })}>
          {usable.map((b) => <MenuItem key={b.id} value={b.id}>{branchLabel(b)}</MenuItem>)}
        </TextField>
        <TextField select fullWidth label={t('Ay')} value={month} disabled={prepare.isPending} onChange={(e) => change({ month: e.target.value })}>
          {months.map((key) => <MenuItem key={key} value={key}>{monthName(key)}</MenuItem>)}
        </TextField>
      </Stack>
      <Box>
        <FormControlLabel control={<Checkbox checked={comment} disabled={prepare.isPending} onChange={(e) => { prepare.reset(); setComment(e.target.checked); }} />} label={t('Yapay zekâ yorumu ekle')} />
        <Typography variant="body2" color="text.secondary">
          {comment ? t('Yorum bu öneri için bir kez kredi harcar.') : t('Öneri yalnız raporlarınızdaki sayılardan hazırlanır, kredi harcamaz.')}
        </Typography>
      </Box>
      <ErrorAlert error={prepare.error} />
      <Box>
        <Button variant="outlined" disabled={!branchId || prepare.isPending || !!view} onClick={() => prepare.mutate({ branchId, month, comment })}>
          {prepare.isPending ? t('Hazırlanıyor…') : t('Öneriyi hazırla')}
        </Button>
      </Box>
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

// Rapor abonelikleri şube kapsamını ayrıca denetler. Asistanın durumu onları etkilemez.
function DailyBrief({ openingBranchId, prefs }: { openingBranchId?: string; prefs: ReturnType<typeof useAccountQuery<NotificationPreferences>> }) {
  if (prefs.isPending || (openingBranchId !== undefined && prefs.isFetching && !prefs.isFetchedAfterMount)) return <Loading />;
  if (prefs.error) return <ErrorAlert error={prefs.error} onRetry={() => void prefs.refetch()} />;
  const category = prefs.data?.categories.find((item) => item.code === BRIEF);
  const opening = prefs.data?.assistantBriefBranches?.find((b) => b.id === openingBranchId);
  if (openingBranchId !== undefined && (!opening || !category || !prefs.data?.assistantBrief)) {
    return <Alert severity="warning">{t('Kurulum şubesi doğrulanamadı. Şube ve özet yetkilerinizi kontrol edin.')}</Alert>;
  }
  if (!prefs.data?.assistantBrief || !category) return <Alert severity="info">{t('Bu hesapta asistan özeti kullanılamıyor.')}</Alert>;
  return <BriefForm prefs={prefs.data} schedule={prefs.data.assistantBrief} category={category} opening={opening} />;
}

function BriefForm({ prefs, schedule, category, opening }: {
  prefs: NotificationPreferences;
  schedule: Schedule;
  category: NotificationCategoryPref;
  opening?: Branch;
}) {
  const { api, accountId, user } = useSession();
  const client = useQueryClient();
  const [settings, setSettings] = useState<NotificationCategoryPref | null>(null);
  const paused = prefs.assistantBriefPaused === true;
  const [edits, setEdits] = useState<Partial<Draft>>(() =>
    !paused && opening && !schedule.enabled && !schedule.branchId ? { branchId: opening.id, email: true } : {},
  );
  const [confirmation, setConfirmation] = useState<{ from: string | null; to: string } | null>(null);
  const branches = prefs.assistantBriefBranches ?? [];
  // Yetkisi kalkan bir şubenin yerine sessizce başka bir şube seçmeyin.
  const branchId = edits.branchId ?? (paused ? null : schedule.branchId ?? opening?.id ?? (branches.length === 1 ? branches[0].id : null));
  const branch = branches.find((b) => b.id === branchId);
  // Aynı özette yalnız aynı saat dilimindeki şubeler olabilir; ana şube değişince ötekiler ona göre süzülür.
  const multi = !!schedule.moreBranchIds;
  const addable = multi && branch ? branches.filter((b) => b.id !== branch.id && b.timezone === branch.timezone) : [];
  const wantedMore = edits.moreBranchIds ?? schedule.moreBranchIds ?? [];
  const more = addable.filter((b) => wantedMore.includes(b.id));
  const maxMore = (prefs.assistantBriefMax ?? 50) - 1;
  const cutoff = Math.max(0, ...[branch, ...more].map((b) => b?.cutoffHour ?? 0));
  const requestedHour = edits.sendHour ?? schedule.sendHour;
  const sendHour = Math.max(requestedHour, cutoff);
  const risksOnly = edits.risksOnly ?? schedule.risksOnly;
  const email = edits.email ?? category.email;
  const push = edits.push ?? category.push;
  const muted = prefs.mutedKinds?.some((kind) => kind.kind === BRIEF);
  const quiet = prefs.quietHours;
  const savedBranch = branches.find((b) => b.id === schedule.branchId);
  const active = !paused && schedule.enabled && category.inApp && !muted && !!savedBranch;
  const savedMore = branches.filter((b) => schedule.moreBranchIds?.includes(b.id));
  // Eski ana şube yeni özetin içinde kalıyorsa hiçbir özet durmaz, onay gerekmez.
  const moving = branch && (paused || (schedule.enabled && savedBranch && branch.id !== savedBranch.id && !more.some((b) => b.id === savedBranch.id)));
  const previousId = paused ? null : savedBranch?.id ?? null;
  const confirmMove = moving && confirmation?.from === previousId && confirmation.to === branch.id;
  const channelChange = email !== category.email || push !== category.push;
  const savedHour = Math.max(schedule.sendHour, ...[savedBranch, ...savedMore].map((b) => b?.cutoffHour ?? 0));
  const timeChange = branchId !== schedule.branchId || sendHour !== savedHour;
  const moreChange = more.length !== savedMore.length || more.some((b) => !savedMore.includes(b));
  const changed = timeChange || moreChange || risksOnly !== schedule.risksOnly || channelChange;
  const next = active && !timeChange && prefs.assistantBriefNextAt && Number.isFinite(Date.parse(prefs.assistantBriefNextAt))
    ? new Date(prefs.assistantBriefNextAt) : null;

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
    setConfirmation(null);
    setEdits((prev) => ({ ...prev, ...patch }));
  }

  function enable() {
    if (!branch || muted || save.isPending || (schedule.enabled && !savedBranch)) return;
    if (moving && !confirmMove) {
      setConfirmation({ from: previousId, to: branch.id });
      return;
    }
    setConfirmation(null);
    save.mutate({
      assistantBrief: { enabled: true, branchId: branch.id, sendHour: timeChange || !schedule.enabled ? sendHour : schedule.sendHour, risksOnly, ...(multi ? { moreBranchIds: more.map((b) => b.id) } : {}) },
      ...(!category.inApp || channelChange || !schedule.enabled ? { categories: [{ code: BRIEF, inApp: true, email, push }] } : {}),
    });
  }

  function closeSettings() {
    // Ortak ayarlarda kaydedilen kanal tercihini eski taslakla geri alma.
    const latest = client.getQueryData<NotificationPreferences>(['notification-prefs', accountId])?.categories.find(c => c.code === BRIEF);
    if (latest && settings) {
      setEdits((prev) => ({
        ...prev,
        email: latest.email === settings.email ? prev.email : undefined,
        push: latest.push === settings.push ? prev.push : undefined,
      }));
    }
    setSettings(null);
  }

  const target = [branch, ...more].filter((b) => !!b).map(branchLabel).join(', ');

  if (schedule.enabled && !savedBranch) return <Alert severity="warning">{t('Özet için aynı şubede asistan ve satış görüntüleme yetkisi gerekir.')}</Alert>;

  return (
    <Stack spacing={2}>
      <Stack direction="row" useFlexGap alignItems="center" flexWrap="wrap" spacing={1}>
        <Chip size="small" label={active ? t('Etkin') : paused || schedule.enabled ? t('Duraklatıldı') : t('Kapalı|anahtar')} color={active ? 'success' : 'default'} />
        {schedule.enabled && savedBranch && timeChange && (
          <Typography variant="body2" color="text.secondary">
            {branchLabel(savedBranch)}{savedMore.length > 0 && ` +${savedMore.length}`} · {hourLabel(savedHour)} · {savedBranch.timezone}
          </Typography>
        )}
        {next && branch && (
          <Typography variant="body2">
            {t('Sonraki kontrol {tarih}', {
              tarih: dateFormat({ day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', timeZone: branch.timezone })
                .format(next),
            })} · {branch.timezone}
          </Typography>
        )}
      </Stack>
      {opening && savedBranch && opening.id !== savedBranch.id && !moving && (
        <Alert severity="info" sx={{ overflowWrap: 'anywhere' }}>
          {t('Kayıtlı özetiniz {kayitli} için. Kurulum yaptığınız şube {hedef}.', {
            kayitli: branchLabel(savedBranch), hedef: branchLabel(opening),
          })}
          <Button size="small" disabled={save.isPending} onClick={() => edit({ branchId: opening.id })}>
            {t('{sube} şubesini seç', { sube: opening.name })}
          </Button>
        </Alert>
      )}
      {paused && <Alert severity="warning">{t('Kayıtlı şubeye şu an erişemediğiniz için özet duraklatıldı. Şube seçiminiz korunuyor.')}</Alert>}
      {!paused && (!branches.length || (branchId && !branch)) && (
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
              helperText={requestedHour < cutoff
                ? t('Satış günü kapanışı nedeniyle {istenen} yerine {saat} seçildi.', { istenen: hourLabel(requestedHour), saat: hourLabel(cutoff) })
                : cutoff > 0 ? t('Satış günü {saat} itibarıyla kapanır.', { saat: hourLabel(cutoff) }) : undefined}
            >
              {hours.map((hour) => <MenuItem key={hour} value={hour} disabled={hour < cutoff}>{hourLabel(hour)}</MenuItem>)}
            </TextField>
          </Stack>
          {addable.length > 0 && (
            <Box>
              <Autocomplete
                multiple disableCloseOnSelect limitTags={4}
                options={addable} value={more} disabled={save.isPending}
                isOptionEqualToValue={(a, b) => a.id === b.id}
                getOptionKey={(b) => b.id}
                getOptionLabel={branchLabel}
                getOptionDisabled={(b) => more.length >= maxMore && !more.includes(b)}
                onChange={(_, chosen) => edit({ moreBranchIds: chosen.slice(0, maxMore).map((b) => b.id) })}
                noOptionsText={t('Şube bulunamadı')}
                renderInput={(params) => (
                  <TextField
                    {...params} label={t('Özete eklenecek diğer şubeler')}
                    helperText={more.length
                      ? t('Tek bildirimde {n} şubenin toplamı ve şube şube net ciro yazar; uyarısı olan şube üstte durur.', { n: more.length + 1 })
                      : t('İsteğe bağlı. Eklerseniz tek bildirimde toplam ve şube şube net ciro gelir.')}
                  />
                )}
              />
              {addable.length > 1 && more.length < Math.min(addable.length, maxMore) && (
                <Button size="small" disabled={save.isPending} onClick={() => edit({ moreBranchIds: addable.slice(0, maxMore).map((b) => b.id) })}>
                  {t('Tüm şubeleri ekle')}
                </Button>
              )}
            </Box>
          )}
          {!!prefs.assistantBriefMissing && (
            <Alert severity="info">
              {t('Eklediğiniz {n} şube şu an özete giremiyor. Yetkiniz kalkmış, şube arşivlenmiş ya da saat dilimi değişmiş olabilir. Düzelince özete yeniden girer.', { n: prefs.assistantBriefMissing })}
            </Alert>
          )}
          <Box>
            <FormControlLabel
              control={<Checkbox checked={risksOnly} disabled={!branch || save.isPending} onChange={(e) => edit({ risksOnly: e.target.checked })} />}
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
                control={<Checkbox checked={email} disabled={!branch || save.isPending} onChange={(e) => edit({ email: e.target.checked })} />}
                label={t('E-posta')}
              />
              <FormControlLabel
                control={<Checkbox checked={push} disabled={!branch || save.isPending} onChange={(e) => edit({ push: e.target.checked })} />}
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
          {(email || push) && (
            <Box>
              {quiet.enabled && (
                <Typography variant="body2">
                  {t('Sessiz saatler')} · {describeRange(quiet.start, quiet.end)} ({quiet.timeZone})
                </Typography>
              )}
              {quiet.enabled && next && inQuietHours(next, quiet) && (
                <Alert severity="warning" sx={{ my: 1 }}>
                  {quiet.mode === 'SKIP'
                    ? t('Sonraki kontrol sessiz saatlerinize denk geliyor. Bu kontrolde e-posta ve telefon bildirimleri atlanır.')
                    : t('Sonraki kontrol sessiz saatlerinize denk geliyor. Bildirimler bu süre bittikten sonra toplu gönderilebilir.')}
                </Alert>
              )}
              <Typography variant="body2" color="text.secondary">
                {t('Şubenin sessiz saatleri de teslimatı etkileyebilir.')}
              </Typography>
            </Box>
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
        {schedule.enabled && !moving && (
          <Button variant="outlined" disabled={save.isPending} onClick={() => save.mutate({ assistantBrief: { ...schedule, enabled: false } })}>
            {t('Özeti durdur')}
          </Button>
        )}
        <Button disabled={save.isPending} onClick={() => { save.reset(); setSettings(category); }}>{t('Bildirim ayarları')}</Button>
        <Button component={Link} to="/panel/bildirimler">{t('Bildirimlere git')}</Button>
      </Stack>
      {settings && <NotificationSettingsDialog onClose={closeSettings} />}
      {confirmMove && branch && (
        <ConfirmDialog
          open
          title={t('Özet şubesi değişsin mi?')}
          text={paused || !savedBranch
            ? t('Kayıtlı şube seçiminiz değişecek. Yeni özet yalnızca {hedef} için hazırlanacak.', { hedef: target })
            : t('{kayitli} için günlük özet duracak. Yeni özet yalnızca {hedef} için hazırlanacak.', { kayitli: branchLabel(savedBranch), hedef: target })}
          confirmLabel={t('Şubeyi değiştir')}
          onClose={() => { setConfirmation(null); setEdits((prev) => ({ ...prev, branchId: previousId })); }}
          onConfirm={enable}
        />
      )}
    </Stack>
  );
}
