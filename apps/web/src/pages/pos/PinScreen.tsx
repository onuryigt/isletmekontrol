/** Personel seçimi ve PIN girişi (4–6 hane, dokunmatik tuş takımı ve fiziksel klavye). */
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import BackspaceOutlinedIcon from '@mui/icons-material/BackspaceOutlined';
import LockIcon from '@mui/icons-material/Lock';
import CloudOffOutlinedIcon from '@mui/icons-material/CloudOffOutlined';
import CheckCircleOutlineIcon from '@mui/icons-material/CheckCircleOutline';
import { Alert, Box, Button, ButtonBase, Link, Stack, Typography, useMediaQuery } from '@mui/material';
import { useCallback, useEffect, useRef, useState } from 'react';

import AccessTimeIcon from '@mui/icons-material/AccessTime';
import { AttendanceCode } from './AttendancePanel';
import { LanguagePicker } from './LanguagePicker';
import type { Destination } from './TerminalTools';
import { TerminalQr } from './TerminalQr';
import { useLanguage } from './terminalLanguage';
import { VersionBanner } from './VersionBanner';
import type { PosApi } from './posApi';
import { ApiError } from '../../api/client';
import { errorText } from '../../components/common';
import { useDs } from '../../design/ds';
import { FONT_DISPLAY } from '../../design/tokens';
import { fmtLongDay, timeOf } from '../../lib/format';
import type { StaffSession, TerminalHome } from '../../lib/pos';
import { useClock } from './hooks';
import { NO_RECORD_TEXT, type OfflineAvailability } from './offline/offlinePin';
import { MoreMenu, PANEL_HELP, shellNav } from './PosShell';
import { SUPPORT_PHONE } from '../../config';
import { displayNumberSx, Initials, useFocusRing } from './ui';

export const PIN_MIN = 4;
export const PIN_MAX = 6;

type Staff = TerminalHome['staff'][number];

/** POS-10a: çevrimdışı giriş bilgisi. */
export interface PinOfflineInfo {
  /** Sunucuya ulaşılamıyor: giriş cihazdaki kayıtla yapılır. */
  active: boolean;
  /** Kimin çevrimdışı girebileceği (kaydı olmayan listede yok). */
  available: Record<string, OfflineAvailability>;
}

/** PIN hatasını ekranda gösterilecek metne çevirir. */
export function pinErrorText(err: unknown, t = (tr: string, _en: string) => tr): string {
  if (err instanceof ApiError) {
    // POS-10a: cihazdaki çevrimdışı giriş kaydının hataları kendi metnini taşır.
    if (err.code?.startsWith('POS_OFFLINE_')) return err.message;
    const d = (err.details ?? {}) as { attemptsLeft?: number; lockedUntil?: string };
    if (err.code === 'POS_PIN_INVALID') {
      if (typeof d.attemptsLeft === 'number') return t(`PIN hatalı. ${d.attemptsLeft} deneme hakkınız kaldı.`, 'Incorrect PIN. Attempts left: {n}').replace('{n}', String(d.attemptsLeft));
      return t('Bu kişi bu terminalde satış yapamaz.', 'No sales access');
    }
    const time = d.lockedUntil ? timeOf(d.lockedUntil) : '';
    const suffix = time ? ' · ' + time : '';
    if (err.code === 'POS_DIRECT_PIN_LOCKED') {
      const until = d.lockedUntil ? ` ${timeOf(d.lockedUntil)}'e kadar` : '';
      return t(`Çok fazla hatalı PIN: doğrudan giriş${until} kapalı. Adınızı seçerek girin.`, 'Select your name{time}').replace('{time}', suffix);
    }
    if (err.code === 'POS_PIN_LOCKED' || err.status === 423) {
      const until = d.lockedUntil ? ` ${timeOf(d.lockedUntil)}'e kadar` : '';
      return t(`Çok fazla hatalı deneme: PIN${until} kilitli. Yöneticiniz panelden PIN'i yenileyerek kilidi açabilir.`, 'PIN locked{time}').replace('{time}', suffix);
    }
  }
  return errorText(err);
}

/** D1-11: bütün personelin PIN hane sayısı biliniyor ve aynıysa o sayı (doğrudan girişte son hanede kendiliğinden girer). */
export function commonPinLength(staff: { pinLength?: number | null }[]): number | null {
  const lens = new Set(staff.map((s) => s.pinLength ?? null));
  if (lens.size !== 1) return null;
  const [len] = [...lens];
  return typeof len === 'number' && len >= PIN_MIN && len <= PIN_MAX ? len : null;
}

export function PinScreen({
  api,
  home,
  login,
  directLogin,
  onSession,
  onFatal,
  offline,
}: {
  api?: PosApi;
  home: TerminalHome;
  login(membershipId: string, pin: string): Promise<StaffSession>;
  /** D1-11: ad seçmeden PIN'le giriş (verilmezse yalnız adla giriş). */
  directLogin?(pin: string): Promise<StaffSession>;
  onSession(s: StaffSession, destination?: Destination): void;
  /** Genel hatalar (eşleme düştü, modül kapalı): true dönerse ele alındı. */
  onFatal(err: unknown): boolean;
  /** POS-10a: çevrimdışı giriş. */
  offline?: PinOfflineInfo;
}) {
  const ds = useDs();
  const now = useClock();
  const { t } = useLanguage();
  const [target, setTarget] = useState<Destination>();
  const next = useRef<Destination | undefined>(undefined);
  const enter = useCallback((s: StaffSession) => onSession(s, next.current), [onSession]);
  const destinations = {
    floor: t('Masalar', 'Tables'), tasks: t('Görevler', 'Tasks'), shift: t('QR mesai', 'QR attendance'),
    delivery: t('Paket servis', 'Delivery'), cash: t('Kasa ve vardiya', 'Register and shift'),
    expense: t('Giderler', 'Expenses'), kitchen: t('Mutfak ekranı', 'Kitchen display'),
  };
  function choose(key: Destination) {
    next.current = next.current === key ? undefined : key;
    setTarget(next.current);
  }
  let recent: string[] = [];
  try { recent = JSON.parse(localStorage.getItem('ik.pos.recent.' + home.terminal.id) ?? '[]'); } catch { /* İlk kullanım. */ }
  const [selected, setSelected] = useState<Staff | null>(() => (home.staff.length === 1 ? home.staff[0] : null));
  const direct = !!directLogin && home.staff.length > 1;

  return (
    <Box component="main" sx={{ minHeight: '100dvh', display: 'flex', flexDirection: 'column', bgcolor: ds.bg, color: ds.ink }}>
      <VersionBanner occupied={false} minimum={home.minimumVersion} />
      <Box component="header" sx={{ display: 'flex', alignItems: 'center', gap: { xs: 1, sm: 2 }, px: { xs: 1.5, sm: 4 }, py: { xs: 1, sm: 2 }, borderBottom: `1px solid ${ds.line}`, bgcolor: ds.surface }}>
        <Box component="img" src="/icons/icon.svg" alt={t("Satış terminali", "Sales terminal")} width={40} height={40} />
        <Box sx={{ minWidth: 0, flex: 1 }}>
          <Typography component="h1" sx={{ fontFamily: FONT_DISPLAY, fontWeight: 700, fontSize: 20, lineHeight: 1.2 }} noWrap>
            {home.terminal.businessName}
          </Typography>
          <Typography variant="body2" color="text.secondary" noWrap>
            {home.terminal.branchName} · {home.terminal.name}
          </Typography>
        </Box>
        <LanguagePicker />
        <Box sx={{ textAlign: 'right', display: { xs: 'none', sm: 'block' } }}>
          <Typography sx={{ ...displayNumberSx, fontSize: 26, lineHeight: 1 }} aria-label={t('Saat', 'Clock')}>
            {timeOf(now)}
          </Typography>
          <Typography variant="caption" color="text.secondary">
            {fmtLongDay(now)}
          </Typography>
        </Box>
        <MoreMenu locked extra={(['cash', 'expense', 'kitchen'] as const).map(key => ({
          key, label: destinations[key], hint: t('PIN gerekli', 'PIN required'), icon: <AccessTimeIcon />, run: () => choose(key),
        }))} />
      </Box>
      {offline?.active && (
        <Alert severity="warning" icon={<CloudOffOutlinedIcon />} role="status" sx={{ borderRadius: 0, alignItems: 'center' }}>
          <b>{t('Çevrimdışı giriş.', 'Offline sign-in')}</b> {t('Sunucuya ulaşılamıyor; yalnız bu cihazda daha önce internet varken PIN ile giriş yapmış personel girebilir. Satış sürer, işlemler kuyruğa yazılır.', 'Only previous users of this device can sign in. Sales will be queued.')}
        </Alert>
      )}
      {target && <Alert severity="info" onClose={() => choose(target)}>{destinations[target]} · {t('PIN gerekli', 'PIN required')}</Alert>}
      {api && target === 'shift' && <AttendanceCode api={api} />}
      <Box sx={{ flex: 1, display: 'grid', placeItems: 'center', p: { xs: 2, sm: 2, lg: 4 } }}>
        {home.settings?.role === 'KDS' && <Button href="/mutfak" variant="contained" sx={{ minHeight: 48 }}>{t('Mutfak ekranını aç', 'Kitchen display')}</Button>}
        {!selected && recent.length > 0 && <Stack alignItems="center">
          <Typography>{t('Son kullanıcılar', 'Recent users')}</Typography>
          <Stack direction="row" flexWrap="wrap">{recent.map(id => {
            const person = home.staff.find(m => m.membershipId === id);
            return person && <Button key={id} sx={{ minHeight: 48 }} aria-label={t('Hızlı geçiş ', 'Switch to ') + person.name} onClick={() => setSelected(person)}>{person.name}</Button>;
          })}</Stack>
        </Stack>}
        {selected ? (
          <PinPad
            staff={selected}
            onBack={home.staff.length > 1 ? () => setSelected(null) : undefined}
            submitPin={(pin) => login(selected.membershipId, pin)}
            autoLength={selected.pinLength ?? null}
            onSession={enter}
            onFatal={onFatal}
            offline={offline}
          />
        ) : direct && !offline?.active ? (
          <Box sx={{ width: '100%', maxWidth: 1180, display: 'grid', gap: { xs: 4, md: 5 }, gridTemplateColumns: { xs: '1fr', md: 'minmax(0,1fr) 360px' }, alignItems: 'start' }}>
            <Box sx={{ order: { xs: 2, md: 1 } }}>
              <StaffPicker staff={home.staff} onPick={setSelected} offline={offline} />
            </Box>
            <Box component="section" aria-label={t('PIN ile doğrudan giriş', 'Direct PIN sign-in')} sx={{ order: { xs: 1, md: 2 }, justifySelf: 'center', width: '100%', maxWidth: 380, bgcolor: ds.surface, border: `1px solid ${ds.line}`, borderRadius: '18px', p: { xs: 2, sm: 2.5 } }}>
              <PinPad title={t("PIN'inizi girin", 'Enter your PIN')} subtitle={t('Adınızı seçmeden girebilirsiniz.', 'You can sign in without choosing your name.')} submitPin={directLogin!} autoLength={commonPinLength(home.staff)} onSession={enter} onFatal={onFatal} />
            </Box>
          </Box>
        ) : (
          <StaffPicker staff={home.staff} onPick={setSelected} offline={offline} />
        )}
        {api && target !== 'shift' && <TerminalQr api={api} onSession={enter} />}
      </Box>
      <HelpFooter />
      <Box component="nav" aria-label="Terminal" sx={{ position: 'sticky', bottom: 0, bgcolor: ds.surface, display: 'grid', gridTemplateColumns: 'repeat(4,minmax(0,1fr))', borderTop: '1px solid ' + ds.line }}>
        {(['floor', 'tasks', 'shift', 'delivery'] as const).map(key =>
          <Button key={key} disabled={key === 'delivery' && offline?.active} aria-pressed={target === key} variant={target === key ? 'contained' : 'text'} sx={{ minHeight: 48, minWidth: 0, lineHeight: 1.15, overflowWrap: 'anywhere' }} onClick={() => choose(key)}>{destinations[key]}</Button>)}
      </Box>
    </Box>
  );
}

/** D1-11: PIN ekranında yardım ve destek. */
function HelpFooter() {
  const { t } = useLanguage();
  const ds = useDs();
  return (
    <Stack component="footer" direction="row" spacing={2} justifyContent="center" alignItems="center" flexWrap="wrap" useFlexGap sx={{ px: 2, py: 1.25, borderTop: `1px solid ${ds.line}`, color: ds.ink2 }}>
      <Typography variant="body2">{t("PIN'inizi mi unuttunuz? Yöneticiniz panelden yeniler.", 'Forgot your PIN? Your manager can reset it in the panel.')}</Typography>
      <Link
        component="button"
        variant="body2"
        onClick={() => shellNav.go(PANEL_HELP)}
        sx={{ minHeight: 44, fontWeight: 600 }}
      >
        {t('Yardım ve destek', 'Help and support')}
      </Link>
      {SUPPORT_PHONE && (
        <Link href={`tel:${SUPPORT_PHONE.replace(/\s+/g, '')}`} variant="body2" sx={{ minHeight: 44, display: 'inline-flex', alignItems: 'center', fontWeight: 600 }}>
          Destek: {SUPPORT_PHONE}
        </Link>
      )}
    </Stack>
  );
}

function StaffPicker({ staff, onPick, offline }: { staff: Staff[]; onPick(s: Staff): void; offline?: PinOfflineInfo }) {
  const ds = useDs();
  const ring = useFocusRing();
  const { t, language } = useLanguage();
  if (!staff.length) {
    return (
      <Alert severity="info" sx={{ maxWidth: 520 }}>
        {language === 'tr' ? <>Bu şubede PIN'i tanımlı satış personeli yok. <b>Panel › Satış ekranı › Terminaller ve PIN'ler</b> sayfasından PIN tanımlayın.</> : t('', 'No staff PINs. Set one in the terminal panel.')}
      </Alert>
    );
  }
  return (
    <Box sx={{ width: '100%', maxWidth: 880 }}>
      <Typography variant="h4" component="h2" textAlign="center" sx={{ fontFamily: FONT_DISPLAY, fontWeight: 700, letterSpacing: '-0.02em', mb: 3 }}>
        {t('Kim satış yapıyor?', 'Who is selling?')}
      </Typography>
      <Box component="ul" aria-label={t('Personel', 'Staff')} sx={{ listStyle: 'none', m: 0, p: 0, display: 'grid', gap: 1.5, gridTemplateColumns: 'repeat(auto-fit, minmax(min(140px, 100%), 200px))', justifyContent: 'center' }}>
        {staff.map((s) => {
          const avail = offline?.active ? (offline.available[s.membershipId] ?? { ok: false, reason: t('Bu cihazda çevrimdışı kaydı yok', 'No offline profile on this device') }) : null;
          return (
          <li key={s.membershipId}>
            <ButtonBase
              onClick={() => onPick(s)}
              aria-label={`${s.locked ? `${s.name} (${t('PIN kilitli', 'PIN locked')})` : s.name}${avail ? (avail.ok ? ', ' + t('çevrimdışı girebilir', 'Offline access') : `, ${t('çevrimdışı giremez', 'No offline access')}: ${avail.reason}`) : ''}`}
              sx={{
                width: '100%',
                height: '100%', // aynı satırdaki kartlar eşit boyda (çevrimdışı notu satır sayısı farklı olabilir)
                minHeight: 132,
                flexDirection: 'column',
                justifyContent: 'flex-start',
                gap: 1.25,
                p: 2,
                borderRadius: '14px',
                bgcolor: ds.surface,
                border: `1px solid ${ds.line}`,
                transition: 'border-color .15s, transform .1s',
                '&:hover': { borderColor: ds.line2 },
                '&:active': { transform: 'scale(0.98)' },
                ...ring,
              }}
            >
              <Initials text={s.initials} size={52} muted={s.locked} />
              <Typography fontWeight={600} sx={{ textAlign: 'center', lineHeight: 1.25 }}>
                {s.name}
              </Typography>
              {s.locked && (
                <Stack direction="row" spacing={0.5} alignItems="center" sx={{ color: ds.warn }}>
                  <LockIcon sx={{ fontSize: 14 }} />
                  <Typography variant="caption" fontWeight={600}>
                    {t('PIN kilitli', 'PIN locked')}
                  </Typography>
                </Stack>
              )}
              {avail && (
                // Simge metnin içinde: uzun neden birkaç satıra bölününce simge ilk satırda kalır, metin ortalanır.
                <Typography variant="caption" fontWeight={600} sx={{ textAlign: 'center', lineHeight: 1.35, color: avail.ok ? ds.good : ds.ink3 }}>
                  {avail.ok ? <CheckCircleOutlineIcon sx={{ fontSize: 14, verticalAlign: '-2px', mr: 0.5 }} /> : <CloudOffOutlinedIcon sx={{ fontSize: 14, verticalAlign: '-2px', mr: 0.5 }} />}
                  {avail.ok ? t('Çevrimdışı girebilir', 'Offline access') : avail.reason}
                </Typography>
              )}
            </ButtonBase>
          </li>
          );
        })}
      </Box>
    </Box>
  );
}

const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'back', '0', 'ok'] as const;

function PinPad({
  staff,
  title,
  subtitle,
  onBack,
  submitPin,
  autoLength,
  onSession,
  onFatal,
  offline,
}: {
  /** Adla giriş: kişi; doğrudan girişte yok. */
  staff?: Staff;
  title?: string;
  subtitle?: string;
  onBack?(): void;
  submitPin(pin: string): Promise<StaffSession>;
  /** D1-11: bu haneye gelince kendiliğinden girer (bilinmiyorsa 6). */
  autoLength?: number | null;
  onSession(s: StaffSession): void;
  onFatal(err: unknown): boolean;
  offline?: PinOfflineInfo;
}) {
  const auto = autoLength ?? PIN_MAX;
  const ds = useDs();
  const ring = useFocusRing();
  const short = useMediaQuery('(max-height: 860px)');
  const { t } = useLanguage();
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pinRef = useRef(pin);
  pinRef.current = pin;
  const busyRef = useRef(busy);
  busyRef.current = busy;

  const submit = useCallback(
    async (value: string) => {
      if (busyRef.current || value.length < PIN_MIN) return;
      setBusy(true);
      setError(null);
      try {
        const s = await submitPin(value);
        onSession(s);
      } catch (err) {
        setPin('');
        setBusy(false);
        if (!onFatal(err)) setError(pinErrorText(err, t));
      }
    },
    [submitPin, onFatal, onSession, t],
  );

  const press = useCallback(
    (k: string) => {
      if (busyRef.current) return;
      if (k === 'back') return setPin((p) => p.slice(0, -1));
      if (k === 'ok') return void submit(pinRef.current);
      const next = (pinRef.current + k).slice(0, PIN_MAX);
      setPin(next);
      setError(null);
      if (next.length === auto) void submit(next);
    },
    [submit, auto],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (/^[0-9]$/.test(e.key)) press(e.key);
      else if (e.key === 'Backspace') press('back');
      else if (e.key === 'Enter') press('ok');
      else if (e.key === 'Escape' && onBack) onBack();
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [press, onBack]);

  return (
    // Kısa ekranda (768 px tablet + çevrimdışı şeridi) tuş takımı katlanmanın altına düşmesin: aralık ve tuş boyu küçülür.
    <Stack alignItems="center" spacing={short ? 1.25 : 2.5} sx={{ width: '100%', maxWidth: 380 }}>
      {onBack && (
        <Stack direction="row" alignItems="center" spacing={1.5} sx={{ alignSelf: 'stretch' }}>
          <Button onClick={onBack} startIcon={<ArrowBackIcon />} aria-label={t('Personel seçimine dön', 'Select your name')} sx={{ minHeight: 44 }}>
            {t('Geri', 'Back')}
          </Button>
        </Stack>
      )}
      {staff ? (
        <>
          <Initials text={staff.initials} size={64} />
          <Typography variant="h5" component="h2" fontWeight={700} textAlign="center">
            {staff.name}
          </Typography>
        </>
      ) : (
        <Box sx={{ textAlign: 'center' }}>
          <Typography variant="h5" component="h2" fontWeight={700}>
            {title}
          </Typography>
          {subtitle && (
            <Typography variant="body2" color="text.secondary">
              {subtitle}
            </Typography>
          )}
        </Box>
      )}
      <Box role="status" aria-live="polite" aria-label={`PIN: ${pin.length} hane girildi`} sx={{ display: 'flex', gap: 1.5, height: 20, alignItems: 'center' }}>
        {Array.from({ length: autoLength ?? PIN_MAX }, (_, i) => (
          <Box
            key={i}
            sx={{
              width: 14,
              height: 14,
              borderRadius: '50%',
              border: `2px solid ${i < pin.length ? ds.ink : i < PIN_MIN ? ds.line2 : ds.line}`,
              bgcolor: i < pin.length ? ds.ink : 'transparent',
              transition: 'background-color .1s',
            }}
          />
        ))}
      </Box>
      <Box sx={{ minHeight: 48, width: '100%' }}>
        {!error && offline?.active && staff && !offline.available[staff.membershipId] && (
          <Alert severity="info" role="note">
            {NO_RECORD_TEXT}
          </Alert>
        )}
        {error && (
          <Alert severity="error" role="alert">
            {error}
          </Alert>
        )}
      </Box>
      <Box role="group" aria-label={t('PIN tuş takımı', 'PIN keypad')} sx={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 1.25, width: '100%' }}>
        {KEYS.map((k) => {
          const isOk = k === 'ok';
          const isBack = k === 'back';
          const disabled = busy || (isOk && pin.length < PIN_MIN) || (isBack && !pin.length);
          return (
            <ButtonBase
              key={k}
              onClick={() => press(k)}
              disabled={disabled}
              aria-label={isOk ? t('Giriş', 'Sign in') : isBack ? t('Son haneyi sil', 'Delete last digit') : k}
              sx={{
                height: 72,
                '@media (max-height: 860px)': { height: 60 },
                borderRadius: '14px',
                fontFamily: FONT_DISPLAY,
                fontSize: isOk ? 18 : 28,
                fontWeight: isOk ? 700 : 600,
                bgcolor: isOk ? ds.button : ds.surface,
                color: isOk ? ds.buttonText : ds.ink,
                border: `1px solid ${isOk ? ds.button : ds.line}`,
                transition: 'background-color .1s, transform .08s',
                '&:active': { transform: 'scale(0.97)' },
                '&.Mui-disabled': { opacity: isOk || isBack ? 0.45 : 1 },
                ...ring,
              }}
            >
              {isBack ? <BackspaceOutlinedIcon /> : isOk ? (busy ? '…' : t('Giriş', 'Sign in')) : k}
            </ButtonBase>
          );
        })}
      </Box>
      <Typography variant="caption" color="text.secondary" textAlign="center">
        {autoLength
          ? t(`PIN ${autoLength} hanedir. Son hanede kendiliğinden girilir. Klavyeden de yazabilirsiniz.`, 'Enter your {n}-digit PIN to sign in automatically.').replace('{n}', String(autoLength))
          : t('PIN 4–6 hanedir. Klavyeden de yazabilirsiniz. Enter ile girin.', 'Enter a 4–6 digit PIN and press Enter.')}
      </Typography>
    </Stack>
  );
}
