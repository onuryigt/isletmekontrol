import './PinScreen.css';
import QrCodeIcon from '@mui/icons-material/QrCode';
import ArrowForwardIcon from '@mui/icons-material/ArrowForward';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import LightModeOutlinedIcon from '@mui/icons-material/LightModeOutlined';
import DarkModeOutlinedIcon from '@mui/icons-material/DarkModeOutlined';
import { useRegister } from './RegisterWorkspace';
import { ScreenLogo, usePinCover } from './ScreenLogo';
import { RolloutHints } from './TerminalRollout';
/** Personel seçimi ve PIN girişi (4–6 hane, dokunmatik tuş takımı ve fiziksel klavye). */
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import BackspaceOutlinedIcon from '@mui/icons-material/BackspaceOutlined';
import LockIcon from '@mui/icons-material/Lock';
import CloudOffOutlinedIcon from '@mui/icons-material/CloudOffOutlined';
import CheckCircleOutlineIcon from '@mui/icons-material/CheckCircleOutline';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import { Alert, Box, Button, ButtonBase, Link, Stack, Typography, IconButton } from '@mui/material';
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
import { brandColors, FONT_DISPLAY, lightTokens } from '../../design/tokens';
import { fmtLongDay, timeOf } from '../../lib/format';
import type { StaffSession, TerminalHome } from '../../lib/pos';
import { useClock } from './hooks';
import { NO_RECORD_TEXT, type OfflineAvailability } from './offline/offlinePin';
import { MoreMenu, PANEL_HELP, PANEL_HOME, shellNav } from './PosShell';
import { SUPPORT_PHONE } from '../../config';
import { displayNumberSx, Initials, srOnly, useFocusRing } from './ui';
import { PIN_MAX, PIN_MIN } from './pinRules';

type Staff = TerminalHome['staff'][number];

/** POS-10a: çevrimdışı giriş bilgisi. */
export interface PinOfflineInfo {
  /** Sunucuya ulaşılamıyor: giriş cihazdaki kayıtla yapılır. */
  active: boolean;
  pending?: boolean;
  retryRead?: () => void;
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
  try {
    const saved: unknown = JSON.parse(localStorage.getItem('ik.pos.recent.' + home.terminal.id) ?? '[]');
    if (Array.isArray(saved)) recent = [...new Set(saved.filter((id): id is string => typeof id === 'string'))];
  } catch { /* İlk kullanım. */ }
  const [choice, setSelected] = useState<Staff | null>(() => (home.staff.length === 1 ? home.staff[0] : null));
  const selected = home.staff.find(person => person.membershipId === choice?.membershipId) ?? null;
  const selectedCard = useRef<HTMLElement>(null);
  useEffect(() => {
    // Personel listesinde aşağı kaydırılmışsa yeni kartın ilk satırı kesilmesin.
    if (selected && home.staff.length > 1) selectedCard.current?.scrollIntoView?.({ block: 'nearest' });
  }, [selected, home.staff.length]);
  const pinStaff = home.staff.filter(person => !person.qrOnly);
  const direct = !!directLogin && home.staff.length > 1 && pinStaff.length > 0;
  const qrPanel = useRef<HTMLDivElement>(null);
  const cover = usePinCover();
  const register = useRegister();
  const { businessName, branchName, name } = home.terminal;
  const showDirect = direct && !offline?.active;
  const round = { width: 44, height: 44, border: '1px solid ' + ds.line, color: ds.ink };

  return (
    <Box component="main" className="pin-screen" sx={{ bgcolor: ds.surface, color: ds.ink, '--pin-area': ds.ink === lightTokens.ink ? brandColors.ink : brandColors.night }}>
      <div className="pin-cover">
        {/* Yalnız işletmenin kendi yüklediği görsel; yoksa düz koyu alan. */}
        {cover && <img src={cover} alt="" onError={e => { e.currentTarget.hidden = true; }} />}
        <div className="pin-brand">
          <ScreenLogo size={44} fallback={<Box component="img" src="/icons/icon.svg" alt={t('Satış terminali', 'Sales terminal')} width={40} height={40} />} />
          {businessName}
        </div>
      </div>
      <div className="pin-side">
        <div className="pin-primary">
          {import.meta.env.VITE_POS_DEMO === '1' && <PreviewPin />}
          <VersionBanner occupied={false} minimum={home.minimumVersion} />
          <header className="pin-header">
            <IconButton aria-label={selected && home.staff.length > 1 ? t('Geri', 'Back') : t('Panele dön', 'Back to panel')} sx={round}
              onClick={() => selected && home.staff.length > 1 ? setSelected(null) : shellNav.go(PANEL_HOME)}>
              <ArrowBackIcon fontSize="small" />
            </IconButton>
            <Stack direction="row" sx={{ bgcolor: ds.surface2, p: '4px', borderRadius: '12px', fontSize: 14, fontWeight: 600 }}>
              <Box aria-current="page" sx={{ display: 'grid', placeItems: 'center', minHeight: 38, minWidth: 'clamp(60px, 20vw, 82px)', borderRadius: '9px', bgcolor: ds.surface }}>{t('Kasa', 'Sales terminal')}</Box>
              <ButtonBase onClick={() => shellNav.go(PANEL_HOME)} sx={{ minWidth: 'clamp(60px, 20vw, 82px)', color: ds.ink2, borderRadius: '9px' }}>CRM</ButtonBase>
            </Stack>
            {register ? <IconButton sx={round} onClick={register.toggle} aria-label={register.mode === 'dark' ? t('Açık görünüm', 'Light mode') : t('Koyu görünüm', 'Dark mode')}>
              {register.mode === 'dark' ? <LightModeOutlinedIcon fontSize="small" /> : <DarkModeOutlinedIcon fontSize="small" />}
            </IconButton> : <Box sx={{ width: 44 }} />}
          </header>
          <RolloutHints />
          {offline?.active && (
            <Alert severity="warning" icon={<CloudOffOutlinedIcon />} role="status" sx={{ borderRadius: 0, alignItems: 'center' }}>
              <b>{t('Çevrimdışı giriş.', 'Offline sign-in')}</b> {t('Sunucuya ulaşılamıyor; yalnız bu cihazda daha önce internet varken PIN ile giriş yapmış personel girebilir. İşlemler bağlantı gelene kadar bekler.', 'Only previous users of this device can sign in. Sales will be queued until the connection returns.')}
            </Alert>
          )}
          {offline?.active && offline.retryRead && (
            <Alert severity="error" action={<Button color="inherit" onClick={offline.retryRead}>{t('Yenile', 'Refresh')}</Button>}>
              {t('Cihaz kaydı okunamadı.', 'Could not read the device record.')}
            </Alert>
          )}
          {target && <Alert severity="info" onClose={() => choose(target)}>{destinations[target]} · {t('PIN gerekli', 'PIN required')}</Alert>}
          {api && target === 'shift' && <AttendanceCode api={api} />}
          <div className="pin-panel">
            {home.settings?.role === 'KDS' && <Button href="/mutfak" variant="contained" sx={{ minHeight: 48 }}>{t('Mutfak ekranını aç', 'Kitchen display')}</Button>}
            {(selected || showDirect) && <div>
              <Typography className="pin-title" component="h1" sx={{ fontFamily: FONT_DISPLAY }}>{selected?.qrOnly ? t('Telefonla giriş', 'Sign in by phone') : t('PIN ile giriş', 'Enter your PIN')}</Typography>
              <Typography className="pin-desc" color={ds.ink2}>{[branchName, name].filter(Boolean).join(' · ')}</Typography>
            </div>}
            {!selected && <StaffPicker staff={home.staff} recent={recent} onPick={setSelected} offline={offline} compact={showDirect} />}
            {selected?.qrOnly ? (
              <Stack spacing={2} ref={selectedCard} component="section">
                <Typography fontWeight={700}>{selected.name}</Typography>
                <Typography role="status">{offline?.active
                  ? t('Telefonla giriş için bağlantı gerekiyor.', 'Phone sign-in requires a connection.')
                  : t('Bu hesap için telefonunuzla QR kodu okutun.', 'Scan the QR code with your phone for this account.')}</Typography>
                {!offline?.active && target !== 'shift' && <Button variant="contained" sx={{ minHeight: 48 }}
                  onClick={() => qrPanel.current?.scrollIntoView?.({ block: 'center' })}>{t('QR kodu göster', 'Show QR code')}</Button>}
                {home.staff.length > 1 && <Button onClick={() => setSelected(null)}>{t('Geri', 'Back')}</Button>}
              </Stack>
            ) : selected ? (
              <Box component="section" className="pin-pad" ref={selectedCard} aria-label={t('Personel PIN girişi', 'Staff PIN sign-in')}>
                <PinPad
                  staff={selected}
                  onBack={home.staff.length > 1 ? () => setSelected(null) : undefined}
                  submitPin={(pin) => login(selected.membershipId, pin)}
                  autoLength={selected.pinLength ?? null}
                  onSession={enter}
                  onFatal={onFatal}
                  offline={offline}
                />
              </Box>
            ) : showDirect && directLogin && (
              <section className="pin-pad" aria-label={t('PIN ile doğrudan giriş', 'Direct PIN sign-in')}>
                <PinPad subtitle={t('Adınızı seçmeden girebilirsiniz.', 'You can sign in without choosing your name.')} submitPin={directLogin} autoLength={commonPinLength(pinStaff)} onSession={enter} onFatal={onFatal} />
              </section>
            )}
          </div>
          <Stack direction="row" alignItems="center" justifyContent="space-between" flexWrap="wrap" sx={{ borderTop: '1px solid ' + ds.line, minHeight: { xs: 52, md: 65 } }}>
            <LanguagePicker />
            <Box sx={{ textAlign: 'center', display: { xs: 'none', sm: 'block' } }}>
              <Typography sx={{ ...displayNumberSx, fontSize: 18, lineHeight: 1 }} aria-label={t('Saat', 'Clock')}>{timeOf(now)}</Typography>
              <Typography variant="caption" color="text.secondary">{fmtLongDay(now)}</Typography>
            </Box>
            <IconButton className="pin-qr-link" onClick={() => qrPanel.current?.scrollIntoView?.({ block: 'center' })} aria-label={t('Telefonla giriş', 'Sign in by phone')} sx={{ width: 44, height: 44 }}>
              <QrCodeIcon />
            </IconButton>
            <MoreMenu locked businessId={home.terminal.businessId} extra={(['cash', 'expense', 'kitchen'] as const).map(key => ({
              key, label: destinations[key], hint: t('PIN gerekli', 'PIN required'), icon: <AccessTimeIcon />, run: () => choose(key),
            }))} />
          </Stack>
        </div>
        <Stack ref={qrPanel} id="terminal-qr">
          {api && target !== 'shift' && <TerminalQr api={api} onSession={enter} />}
        </Stack>
        <HelpFooter />
        <Box component="nav" aria-label="Terminal" sx={{ bgcolor: ds.surface, display: 'grid', gridTemplateColumns: 'repeat(4,minmax(0,1fr))', borderTop: '1px solid ' + ds.line }}>
          {(['floor', 'tasks', 'shift', 'delivery'] as const).map(key =>
            <Button key={key} disabled={key === 'delivery' && offline?.active} aria-pressed={target === key} variant={target === key ? 'contained' : 'text'} sx={{ minHeight: 48, minWidth: 0, lineHeight: 1.15, overflowWrap: 'anywhere' }} onClick={() => choose(key)}>{destinations[key]}</Button>)}
        </Box>
      </div>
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

function StaffPicker({ staff, recent, onPick, offline, compact }: { compact: boolean; staff: Staff[]; recent: string[]; onPick(s: Staff): void; offline?: PinOfflineInfo }) {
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
  const recentStaff = recent.flatMap(id => staff.find(({ membershipId }) => membershipId === id) ?? []);
  return (
    <Box component="section" aria-label={t('Personel seçimi', 'Staff selection')} sx={{ width: '100%', minWidth: 0 }}>
      <Typography component="h2" sx={{ fontFamily: FONT_DISPLAY, fontSize: compact ? 14 : 26, fontWeight: 650, lineHeight: 1.15, mb: 1 }}>
        {t('Kim satış yapıyor?', 'Who is selling?')}
      </Typography>
      {recentStaff.length > 0 && (
        <Stack spacing={0.5} sx={{ mb: 2 }}>
          <Typography variant="body2" sx={{ color: ds.ink2 }}>{t('Son kullanıcılar', 'Recent users')}</Typography>
          <Stack direction="row" gap={1} flexWrap="wrap">
            {recentStaff.map(person => (
              <Button key={person.membershipId} variant="outlined" sx={{ minHeight: 44, maxWidth: '100%', overflowWrap: 'anywhere', color: ds.ink, borderColor: ds.line2, ...ring }} aria-label={t('Hızlı geçiş ', 'Switch to ') + person.name} onClick={() => onPick(person)}>{person.name}</Button>
            ))}
          </Stack>
        </Stack>
      )}
      <Box component="ul" aria-busy={offline?.active ? !!offline.pending : undefined} aria-label={t('Personel', 'Staff')} sx={{ listStyle: 'none', m: 0, p: 0, display: 'grid', gap: 1, ...(compact && { gridTemplateColumns: 'repeat(2,minmax(0,1fr))', maxHeight: 116, overflowY: 'auto' }) }}>
        {staff.map((s) => {
          const avail = offline?.active && !offline.pending && !offline.retryRead ? (offline.available[s.membershipId] ?? { ok: false, reason: t('Bu cihazda çevrimdışı kaydı yok', 'No offline profile on this device') }) : null;
          return (
            <li key={s.membershipId}>
              <ButtonBase
                onClick={() => onPick(s)}
                aria-label={`${s.locked ? `${s.name} (${t('PIN kilitli', 'PIN locked')})` : s.name}${avail ? (avail.ok ? ', ' + t('çevrimdışı girebilir', 'Offline access') : `, ${t('çevrimdışı giremez', 'No offline access')}: ${avail.reason}`) : ''}`}
                sx={{
                  width: '100%',
                  minHeight: compact ? 54 : 64,
                  justifyContent: 'flex-start',
                  gap: 1.5,
                  px: 1.5,
                  py: 1,
                  borderRadius: '9px',
                  bgcolor: ds.surface2,
                  border: `1px solid ${ds.line}`,
                  '&:hover': { borderColor: ds.button },
                  ...ring,
                }}
              >
                <Initials text={s.initials} size={compact ? 30 : 40} muted={s.locked} />
                <Stack sx={{ flex: 1, minWidth: 0, textAlign: 'start' }}>
                  <Typography fontWeight={650} sx={{ overflowWrap: 'anywhere', lineHeight: 1.25 }}>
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
                    <Typography variant="caption" fontWeight={600} sx={{ lineHeight: 1.35, color: avail.ok ? ds.good : ds.ink2 }}>
                      {avail.ok ? <CheckCircleOutlineIcon sx={{ fontSize: 14, verticalAlign: '-2px', mr: 0.5 }} /> : <CloudOffOutlinedIcon sx={{ fontSize: 14, verticalAlign: '-2px', mr: 0.5 }} />}
                      {avail.ok ? t('Çevrimdışı girebilir', 'Offline access') : avail.reason}
                    </Typography>
                  )}
                </Stack>
                {!compact && <ChevronRightIcon sx={{ color: ds.ink2, flexShrink: 0 }} />}
              </ButtonBase>
            </li>
          );
        })}
      </Box>
    </Box>
  );
}

const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'clear', '0', 'back'] as const;

function PinPad({
  staff,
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
      if (k === 'clear') return setPin('');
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
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || document.querySelector('[role="dialog"], [role="menu"]')) return;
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
    <>
      {staff && <ButtonBase onClick={onBack} disabled={!onBack || busy} aria-label={onBack ? t('Personel seçimine dön', 'Select your name') : staff.name}
        sx={{ width: '100%', borderRadius: '12px', border: '1px solid ' + ds.line, p: { xs: '7px 12px', md: '10px 14px' }, gap: 1.25, ...ring }}>
        <Initials text={staff.initials} size={39} />
        <Typography fontSize={15} fontWeight={620} sx={{ flex: 1, textAlign: 'start', overflowWrap: 'anywhere' }}>{staff.name}</Typography>
        {onBack && <ExpandMoreIcon fontSize="small" />}
      </ButtonBase>}
      <Box role="status" aria-live="polite" aria-atomic="true" aria-label={t(`PIN: ${pin.length} hane girildi`, `PIN: ${pin.length} digits entered`)} className="pin-marks">
        <Box component="span" sx={srOnly}>{t(`${pin.length} hane girildi`, `${pin.length} digits entered`)}</Box>
        {Array.from({ length: autoLength ?? PIN_MAX }, (_, i) => (
          <Box
            key={i}
            aria-hidden="true"
            sx={{
              width: 14,
              height: 14,
              borderRadius: '50%',
              border: `2px solid ${i < pin.length ? ds.button : i < PIN_MIN || autoLength ? ds.ink2 : ds.line2}`,
              bgcolor: i < pin.length ? ds.button : 'transparent',
              transition: 'background-color .1s',
            }}
          />
        ))}
      </Box>
      {(error || (offline?.active && !offline.pending && !offline.retryRead && staff && !offline.available[staff.membershipId])) && <Box sx={{ width: '100%' }}>
        {!error && offline?.active && !offline.pending && !offline.retryRead && staff && !offline.available[staff.membershipId] && (
          <Alert severity="info" role="note">
            {NO_RECORD_TEXT}
          </Alert>
        )}
        {error && (
          <Alert severity="error" role="alert">
            {error}
          </Alert>
        )}
      </Box>}
      <Box role="group" aria-label={t('PIN tuş takımı', 'PIN keypad')} className="pin-keys">
        {KEYS.map((k) => {
          const clear = k === 'clear';
          const back = k === 'back';
          return (
            <ButtonBase
              key={k}
              className="pin-key"
              onClick={() => press(k)}
              disabled={busy || ((clear || back) && !pin.length)}
              aria-label={back ? t('Son haneyi sil', 'Delete last digit') : undefined}
              sx={{
                borderRadius: '11px',
                fontFamily: FONT_DISPLAY,
                fontSize: clear ? 14 : { xs: 23, md: 25 },
                fontWeight: 560,
                bgcolor: clear ? 'transparent' : ds.surface2,
                color: clear ? ds.ink2 : ds.ink,
                '&:hover': { bgcolor: ds.accentSoft },
                transition: 'background-color .1s, transform .08s',
                '&:active': { transform: 'scale(0.97)' },
                ...ring,
              }}
            >
              {back ? <BackspaceOutlinedIcon /> : clear ? t('Sil', 'Clear') : k}
            </ButtonBase>
          );
        })}
      </Box>
      <ButtonBase className="pin-submit" disabled={busy || pin.length < PIN_MIN} onClick={() => press('ok')}
        aria-label={t('Giriş', 'Sign in')}
        sx={{ width: '100%', justifyContent: 'space-between', px: 2.5, borderRadius: '9999px', fontWeight: 650, bgcolor: ds.button, color: ds.buttonText, ...ring }}>
        {busy ? '…' : t('Kasaya giriş yap', 'Sign in')}
        <ArrowForwardIcon fontSize="small" />
      </ButtonBase>
      <Typography component="div" variant="caption" color={ds.ink2} textAlign="center" sx={{ mt: 1 }}>
        {subtitle && subtitle + ' '}
        {autoLength
          ? t(`${autoLength} haneli PIN tamamlanınca giriş yapılır.`, 'Enter your {n}-digit PIN to sign in automatically.').replace('{n}', String(autoLength))
          : t('4–6 hane yazın ve Giriş’e dokunun veya Enter’a basın.', 'Enter 4–6 digits, then tap Sign in or press Enter.')}
      </Typography>
    </>
  );
}

function PreviewPin() {
  let pin: string | null;
  try { pin = sessionStorage.getItem('ik.demo.pin'); } catch { return null; }
  if (!pin || !/^\d{4}$/.test(pin)) return null;
  return <Alert severity="info" icon={false} sx={{ borderRadius: 0, justifyContent: 'center' }}>
    Deneme Kasa Sorumlusu · PIN <strong>{pin}</strong> · Yalnızca örnek veri kullanın
    {import.meta.env.VITE_PRIVATE_RC6 === "1" && <form method="post" action="/cikis" style={{ display: "inline", marginLeft: 12 }}><button style={{ font: "inherit", color: "inherit", textDecoration: "underline", background: "none", border: 0, padding: 8, cursor: "pointer" }}>Güvenli çıkış</button></form>}
  </Alert>;
}
