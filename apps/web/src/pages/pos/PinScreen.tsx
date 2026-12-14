/** Personel seçimi ve PIN girişi (4–6 hane, dokunmatik tuş takımı ve fiziksel klavye). */
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import BackspaceOutlinedIcon from '@mui/icons-material/BackspaceOutlined';
import LockIcon from '@mui/icons-material/Lock';
import CloudOffOutlinedIcon from '@mui/icons-material/CloudOffOutlined';
import CheckCircleOutlineIcon from '@mui/icons-material/CheckCircleOutline';
import { Alert, Box, Button, ButtonBase, Stack, Typography, useMediaQuery } from '@mui/material';
import { useCallback, useEffect, useRef, useState } from 'react';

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
export function pinErrorText(err: unknown): string {
  if (err instanceof ApiError) {
    // POS-10a: cihazdaki çevrimdışı giriş kaydının hataları kendi metnini taşır.
    if (err.code?.startsWith('POS_OFFLINE_')) return err.message;
    const d = (err.details ?? {}) as { attemptsLeft?: number; lockedUntil?: string };
    if (err.code === 'POS_PIN_INVALID') {
      if (typeof d.attemptsLeft === 'number') return `PIN hatalı. ${d.attemptsLeft} deneme hakkınız kaldı.`;
      return 'Bu kişi bu terminalde satış yapamaz.';
    }
    if (err.code === 'POS_PIN_LOCKED' || err.status === 423) {
      const until = d.lockedUntil ? ` ${timeOf(d.lockedUntil)}'e kadar` : '';
      return `Çok fazla hatalı deneme: PIN${until} kilitli. Yöneticiniz panelden PIN'i yenileyerek kilidi açabilir.`;
    }
  }
  return errorText(err);
}

export function PinScreen({
  api,
  home,
  login,
  onSession,
  onFatal,
  offline,
}: {
  api?: PosApi;
  home: TerminalHome;
  login(membershipId: string, pin: string): Promise<StaffSession>;
  onSession(s: StaffSession): void;
  /** Genel hatalar (eşleme düştü, modül kapalı): true dönerse ele alındı. */
  onFatal(err: unknown): boolean;
  /** POS-10a: çevrimdışı giriş. */
  offline?: PinOfflineInfo;
}) {
  const ds = useDs();
  const now = useClock();
  const { t, toggle } = useLanguage();
  let recent: string[] = [];
  try { recent = JSON.parse(localStorage.getItem('ik.pos.recent.' + home.terminal.id) ?? '[]'); } catch { /* İlk kullanım. */ }
  const [selected, setSelected] = useState<Staff | null>(() => (home.staff.length === 1 ? home.staff[0] : null));

  return (
    <Box component="main" sx={{ minHeight: '100dvh', display: 'flex', flexDirection: 'column', bgcolor: ds.bg, color: ds.ink }}>
      <VersionBanner occupied={false} minimum={home.minimumVersion} />
      <Box component="header" sx={{ display: 'flex', alignItems: 'center', gap: 2, px: { xs: 2, sm: 4 }, py: 2, borderBottom: `1px solid ${ds.line}`, bgcolor: ds.surface }}>
        <Box sx={{ minWidth: 0, flex: 1 }}>
          <Typography component="h1" sx={{ fontFamily: FONT_DISPLAY, fontWeight: 700, fontSize: 20, lineHeight: 1.2 }} noWrap>
            {home.terminal.businessName}
          </Typography>
          <Typography variant="body2" color="text.secondary" noWrap>
            {home.terminal.branchName} · {home.terminal.name}
          </Typography>
        </Box>
        <Button sx={{ minHeight: 48 }} onClick={toggle}>{t('English', 'Türkçe')}</Button>
        <Box sx={{ textAlign: 'right' }}>
          <Typography sx={{ ...displayNumberSx, fontSize: 26, lineHeight: 1 }} aria-label="Saat">
            {timeOf(now)}
          </Typography>
          <Typography variant="caption" color="text.secondary">
            {fmtLongDay(now)}
          </Typography>
        </Box>
      </Box>
      {offline?.active && (
        <Alert severity="warning" icon={<CloudOffOutlinedIcon />} role="status" sx={{ borderRadius: 0, alignItems: 'center' }}>
          <b>Çevrimdışı giriş.</b> Sunucuya ulaşılamıyor; yalnız bu cihazda daha önce internet varken PIN ile giriş yapmış personel girebilir. Satış sürer, işlemler kuyruğa yazılır.
        </Alert>
      )}
      <Box sx={{ flex: 1, display: 'grid', placeItems: 'center', p: { xs: 2, sm: 4 } }}>
        {!selected && recent.length > 0 && <Stack alignItems="center">
          <Typography>{t('Son kullanıcılar', 'Recent users')}</Typography>
          <Stack direction="row" flexWrap="wrap">{recent.map(id => {
            const person = home.staff.find(m => m.membershipId === id);
            return person && <Button key={id} sx={{ minHeight: 48 }} aria-label={t('Hızlı geçiş ', 'Switch to ') + person.name} onClick={() => setSelected(person)}>{person.name}</Button>;
          })}</Stack>
        </Stack>}
        {selected ? (
          <PinPad staff={selected} onBack={home.staff.length > 1 ? () => setSelected(null) : undefined} login={login} onSession={onSession} onFatal={onFatal} offline={offline} />
        ) : (
          <StaffPicker staff={home.staff} onPick={setSelected} offline={offline} />
        )}
        {api && <TerminalQr api={api} onSession={onSession} />}
      </Box>
    </Box>
  );
}

function StaffPicker({ staff, onPick, offline }: { staff: Staff[]; onPick(s: Staff): void; offline?: PinOfflineInfo }) {
  const ds = useDs();
  const ring = useFocusRing();
  const { t } = useLanguage();
  if (!staff.length) {
    return (
      <Alert severity="info" sx={{ maxWidth: 520 }}>
        Bu şubede PIN'i tanımlı satış personeli yok. <b>Panel › Satış ekranı › Personel PIN'leri</b> sayfasından PIN tanımlayın.
      </Alert>
    );
  }
  return (
    <Box sx={{ width: '100%', maxWidth: 880 }}>
      <Typography variant="h4" component="h2" textAlign="center" sx={{ fontFamily: FONT_DISPLAY, fontWeight: 700, letterSpacing: '-0.02em', mb: 3 }}>
        {t('Kim satış yapıyor?', 'Who is selling?')}
      </Typography>
      <Box component="ul" aria-label="Personel" sx={{ listStyle: 'none', m: 0, p: 0, display: 'grid', gap: 1.5, gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 200px))', justifyContent: 'center' }}>
        {staff.map((s) => {
          const avail = offline?.active ? (offline.available[s.membershipId] ?? { ok: false, reason: 'Bu cihazda çevrimdışı kaydı yok' }) : null;
          return (
          <li key={s.membershipId}>
            <ButtonBase
              onClick={() => onPick(s)}
              aria-label={`${s.locked ? `${s.name} (PIN kilitli)` : s.name}${avail ? (avail.ok ? ', çevrimdışı girebilir' : `, çevrimdışı giremez: ${avail.reason}`) : ''}`}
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
                    PIN kilitli
                  </Typography>
                </Stack>
              )}
              {avail && (
                // Simge metnin içinde: uzun neden birkaç satıra bölününce simge ilk satırda kalır, metin ortalanır.
                <Typography variant="caption" fontWeight={600} sx={{ textAlign: 'center', lineHeight: 1.35, color: avail.ok ? ds.good : ds.ink3 }}>
                  {avail.ok ? <CheckCircleOutlineIcon sx={{ fontSize: 14, verticalAlign: '-2px', mr: 0.5 }} /> : <CloudOffOutlinedIcon sx={{ fontSize: 14, verticalAlign: '-2px', mr: 0.5 }} />}
                  {avail.ok ? 'Çevrimdışı girebilir' : avail.reason}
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
  onBack,
  login,
  onSession,
  onFatal,
  offline,
}: {
  staff: Staff;
  onBack?(): void;
  login(membershipId: string, pin: string): Promise<StaffSession>;
  onSession(s: StaffSession): void;
  onFatal(err: unknown): boolean;
  offline?: PinOfflineInfo;
}) {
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
        const s = await login(staff.membershipId, value);
        onSession(s);
      } catch (err) {
        setPin('');
        setBusy(false);
        if (!onFatal(err)) setError(pinErrorText(err));
      }
    },
    [login, onFatal, onSession, staff.membershipId],
  );

  const press = useCallback(
    (k: string) => {
      if (busyRef.current) return;
      if (k === 'back') return setPin((p) => p.slice(0, -1));
      if (k === 'ok') return void submit(pinRef.current);
      const next = (pinRef.current + k).slice(0, PIN_MAX);
      setPin(next);
      setError(null);
      if (next.length === PIN_MAX) void submit(next);
    },
    [submit],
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
      <Stack direction="row" alignItems="center" spacing={1.5} sx={{ alignSelf: 'stretch' }}>
        {onBack && (
          <Button onClick={onBack} startIcon={<ArrowBackIcon />} aria-label="Personel seçimine dön" sx={{ minHeight: 44 }}>
            Geri
          </Button>
        )}
      </Stack>
      <Initials text={staff.initials} size={64} />
      <Typography variant="h5" component="h2" fontWeight={700} textAlign="center">
        {staff.name}
      </Typography>
      <Box role="status" aria-live="polite" aria-label={`PIN: ${pin.length} hane girildi`} sx={{ display: 'flex', gap: 1.5, height: 20, alignItems: 'center' }}>
        {Array.from({ length: PIN_MAX }, (_, i) => (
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
        {!error && offline?.active && !offline.available[staff.membershipId] && (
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
      <Box role="group" aria-label="PIN tuş takımı" sx={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 1.25, width: '100%' }}>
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
        {t('PIN 4–6 hanedir. Klavyeden de yazabilirsiniz. Enter ile girin.', 'Enter a 4–6 digit PIN and press Enter.')}
      </Typography>
    </Stack>
  );
}
