/**
 * Satış ekranı (POS-1) panel ekranlarının ortak parçaları: işletme ve şube
 * seçimi, renk paleti, PIN penceresi.
 */
import CheckIcon from '@mui/icons-material/Check';
import { Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogContentText, DialogTitle, MenuItem, Stack, TextField, Tooltip, Typography, useMediaQuery, type Theme } from '@mui/material';
import { type FormEvent, Fragment, type ReactNode, useId, useState } from 'react';

import { ErrorAlert } from '../../../components/common';
import { useDs } from '../../../design/ds';
import { POS_TILE_COLORS } from '../../../design/tokens';
import { pinProblem, type PosUnitBranch, usePosUnits } from '../../../lib/posPanel';
import { Link, useSearchParams } from 'react-router-dom';
import { readSharedBranch, useSharedBranch } from '../../../lib/sharedBranch';
import { useAccess, useSession } from '../../../lib/session';
import { isOwner, type PermissionKey } from '../../../lib/permissions';
import { t as translate, tx } from '../../../i18n';

/** Dar ekran (telefon): tablolar yerine kart listesi. */
/** Cümle içindeki bağlantı ya da kalın parça için işaret: `t('… {sayfa} …', { sayfa: PART })`. */
export const PART = '\u0000';
/** Çevrilmiş cümleyi işaretten böler, parçayı araya koyar (cümle tek anahtar kalır). */
export function withPart(sentence: string, part: ReactNode) {
  const [before, after = ''] = sentence.split(PART);
  return <>{before}{part}{after}</>;
}

/** Cümlede sırayla geçen birden çok PART yerine sırayla verilen parçaları koyar. */
export function withParts(sentence: string, parts: ReactNode[]) {
  const pieces = sentence.split(PART);
  return <>{pieces.map((piece, i) => <Fragment key={i}>{piece}{i < parts.length ? parts[i] : null}</Fragment>)}</>;
}

export const useNarrow = () => useMediaQuery((t: Theme) => t.breakpoints.down('sm'));

/** Seçili işletme: birden çok işletme varsa seçiciyle değişir. */
export function usePosBusiness(initial = '') {
  const units = usePosUnits();
  const [params] = useSearchParams();
  const { accountId } = useSession();
  // Bind the initial branch to this screen, so another tab cannot redirect an open editor.
  const [saved] = useState(() => ({ accountId, id: readSharedBranch(accountId) }));
  const preferred = params.get('sube') ?? (saved.accountId === accountId ? saved.id : '');
  const branch = units.branches.find(b => b.id === preferred);
  const [picked, setPicked] = useState('');
  const businessId = units.businesses.find(b => b.id === (picked || initial))?.id
    ?? branch?.businessId ?? units.businesses[0]?.id;
  return { units, businessId, setBusinessId: setPicked, branchId: branch?.businessId === businessId ? branch?.id : undefined };
}

export function BusinessPicker({ businesses, value, onChange }: { businesses: { id: string; name: string }[]; value: string | undefined; onChange(id: string): void }) {
  if (businesses.length < 2) return null;
  return (
    <TextField select size="small" label={translate('İşletme')} value={value ?? ''} onChange={(e) => onChange(e.target.value)} sx={{ minWidth: { xs: 0, sm: 200 }, maxWidth: '100%' }}>
      {businesses.map((b) => (
        <MenuItem key={b.id} value={b.id}>
          {b.name}
        </MenuItem>
      ))}
    </TextField>
  );
}

/** Seçili şube: panelde seçilen şube korunur; boşsa ilk şube. */
export function usePosBranch(permission?: PermissionKey) {
  const units = usePosUnits(permission);
  const [stored, remember] = useSharedBranch(units.query.data ? units.branches : undefined);
  const [params, navigate] = useSearchParams();
  const { accountId, view } = useSession();
  const guided = params.has('rehber');
  const scoped = guided || params.has('sube');
  const [initial] = useState(() => ({ accountId, id: readSharedBranch(accountId) }));
  const fallback = scoped && !guided && !stored && accountId === initial.accountId ? initial.id : '';
  // Kurulumdan gelen bağlantı eski veya geçersizse ilk şubeyi açmayın.
  const branch = guided
    ? (params.getAll('rehber').length === 1 && params.get('rehber') === '1' &&
        params.getAll('sube').length === 1 && params.getAll('isletme').length === 1
        ? units.branches.find(b => b.id === params.get('sube') && b.businessId === params.get('isletme'))
        : undefined)
    : units.branches.find(b => b.id === params.get('sube'))
      ?? units.branches.find(b => b.id === stored)
      ?? units.branches.find(b => b.id === fallback)
      ?? units.branches[0];
  const setBranchId: typeof remember = (id, opts) => {
    if (scoped) {
      const next = units.branches.find(b => b.id === id);
      if (!next) return;
      const q = new URLSearchParams(params);
      q.set('sube', next.id);
      if (guided) q.set('rehber', '1');
      if (guided || q.has('isletme')) q.set('isletme', next.businessId);
      navigate(q, { replace: true });
    }
    remember(id, view ? { remember: false } : opts);
  };
  return { units, branch, setBranchId: scoped || view ? setBranchId : remember };
}

export function BranchPicker({ branches, value, onChange }: { branches: PosUnitBranch[]; value: string | undefined; onChange(id: string): void }) {
  if (branches.length < 2) return null;
  const multi = new Set(branches.map((b) => b.businessId)).size > 1;
  return (
    <TextField select size="small" label={translate('Şube')} value={value ?? ''} onChange={(e) => onChange(e.target.value)} sx={{ minWidth: { xs: 0, sm: 200 }, maxWidth: '100%' }}>
      {branches.map((b) => (
        <MenuItem key={b.id} value={b.id}>
          {multi ? `${b.businessName} · ${b.name}` : b.name}
        </MenuItem>
      ))}
    </TextField>
  );
}

function InvalidGuideBranch() {
  const { data: access } = useAccess();
  const { view } = useSession();
  const { units, setBranchId } = usePosBranch();
  const canReturn = !view && isOwner(access) && (access?.account.status === 'ACTIVE' || access?.account.status === 'TRIAL');
  return (
    <Stack spacing={2}>
      <Alert severity="warning" action={canReturn && <Button component={Link} to="/panel?kurulum=1">{translate('Kurulum rehberi')}</Button>}>
        {translate('Şube bilgileri doğrulanamadı. Bağlantıyı ve yetkinizi kontrol edin.')}
      </Alert>
      {!canReturn && access && units.branches.length > 0 && (
        <TextField select label={translate('Şube')} value="" onChange={event => setBranchId(event.target.value)}>
          {units.branches.map(b => <MenuItem key={b.id} value={b.id}>{b.businessName} · {b.name}</MenuItem>)}
        </TextField>
      )}
    </Stack>
  );
}

/** Yetkili şube yoksa gösterilir. */
export function NoUnits() {
  const [params] = useSearchParams();
  if (params.has('rehber')) return <InvalidGuideBranch />;
  return (
    <Alert severity="info">
      {translate('Satış ekranını yönetebileceğiniz bir şube yok. Rolünüze "Satış kataloğunu, şube fiyatlarını, ödeme yöntemlerini, terminalleri ve personel PIN\'lerini yönet" izni bir şube ya da işletme için verilmeli.')}
    </Alert>
  );
}

const COLOR_NAMES = [tx('Mavi'), tx('Yeşil'), tx('Kırmızı'), tx('Hardal'), tx('Mor'), tx('Turkuaz'), tx('Pembe'), tx('Gri')];

/** Renk seçimi: sabit paletten biri ya da renksiz. Klavyeyle sağ/sol oklarla gezilir. */
export function ColorField({ value, onChange, label = translate('Renk') }: { value: string | null; onChange(c: string | null): void; label?: string }) {
  const ds = useDs();
  const labelId = useId();
  const options: (string | null)[] = [null, ...POS_TILE_COLORS];
  const current = value ? value.toUpperCase() : null;
  const move = (dir: number) => {
    const i = options.findIndex((o) => o === current);
    onChange(options[(Math.max(0, i) + dir + options.length) % options.length]);
  };
  return (
    <Box>
      <Typography id={labelId} sx={{ fontSize: 12, fontWeight: 500, color: 'text.secondary', mb: 0.75 }}>
        {label}
      </Typography>
      <Stack
        direction="row"
        spacing={1}
        flexWrap="wrap"
        useFlexGap
        role="radiogroup"
        aria-labelledby={labelId}
        onKeyDown={(e) => {
          if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
            e.preventDefault();
            move(1);
          } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
            e.preventDefault();
            move(-1);
          }
        }}
      >
        {options.map((c, i) => {
          const selected = c === current;
          const name = c ? translate(COLOR_NAMES[i - 1]) : translate('Renk yok');
          return (
            <Tooltip key={c ?? 'none'} title={name}>
              <Box
                component="button"
                type="button"
                role="radio"
                aria-checked={selected}
                aria-label={name}
                tabIndex={selected || (!current && c === null) ? 0 : -1}
                onClick={() => onChange(c)}
                sx={{
                  width: 32,
                  height: 32,
                  borderRadius: 2,
                  cursor: 'pointer',
                  border: `2px solid ${selected ? ds.ink : ds.line2}`,
                  bgcolor: c ?? ds.surface,
                  color: c ? 'common.white' : ds.ink2,
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  p: 0,
                  fontSize: 11,
                  '&:focus-visible': { outline: `2px solid ${ds.accent}`, outlineOffset: 2 },
                }}
              >
                {selected ? <CheckIcon sx={{ fontSize: 18 }} /> : c ? null : '—'}
              </Box>
            </Tooltip>
          );
        })}
      </Stack>
    </Box>
  );
}

/** Renk karesi (listelerde). */
export function ColorDot({ color }: { color: string | null }) {
  const ds = useDs();
  return <Box component="span" aria-hidden sx={{ display: 'inline-block', width: 12, height: 12, borderRadius: 1, flexShrink: 0, bgcolor: color ?? 'transparent', border: `1px solid ${color ?? ds.line2}` }} />;
}

/**
 * PIN belirleme penceresi: istemci kuralı sunucuyla aynı; sunucunun
 * POS_PIN_WEAK yanıtı da hata kutusunda gösterilir.
 */
export function PinDialog({
  title,
  intro,
  busy,
  error,
  onSubmit,
  onClose,
  extra,
}: {
  title: string;
  intro?: ReactNode;
  busy?: boolean;
  error?: unknown;
  onSubmit(pin: string): void;
  onClose(): void;
  extra?: ReactNode;
}) {
  const [pin, setPin] = useState('');
  const [again, setAgain] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const p = pinProblem(pin);
    if (p) return setProblem(p);
    if (pin !== again) return setProblem(translate('İki PIN aynı değil.'));
    setProblem(null);
    onSubmit(pin);
  };
  const digits = (v: string) => v.replace(/\D/g, '').slice(0, 6);
  return (
    <Dialog open onClose={busy ? undefined : onClose} maxWidth="xs" fullWidth aria-labelledby="pos-pin-title">
      <form onSubmit={submit} noValidate>
        <DialogTitle id="pos-pin-title">{title}</DialogTitle>
        <DialogContent>
          {intro && <DialogContentText sx={{ mb: 2 }}>{intro}</DialogContentText>}
          <Stack spacing={2} sx={{ mt: 1 }}>
            <TextField
              label={translate('Yeni PIN')}
              type="password"
              value={pin}
              onChange={(e) => setPin(digits(e.target.value))}
              autoFocus
              autoComplete="new-password"
              helperText={translate('4-6 rakam. 1111 ya da 1234 gibi kolay tahmin edilen PIN\'ler kabul edilmez.')}
              slotProps={{ htmlInput: { inputMode: 'numeric', maxLength: 6, pattern: '[0-9]*' } }}
            />
            <TextField
              label={translate('PIN\'i tekrar yazın')}
              type="password"
              value={again}
              onChange={(e) => setAgain(digits(e.target.value))}
              autoComplete="new-password"
              slotProps={{ htmlInput: { inputMode: 'numeric', maxLength: 6, pattern: '[0-9]*' } }}
            />
            {extra}
            {problem && (
              <Alert severity="error" role="alert">
                {problem}
              </Alert>
            )}
            <ErrorAlert error={error} />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose} disabled={busy}>{translate('Vazgeç')}</Button>
          <Button type="submit" variant="contained" disabled={busy}>
            {translate('PIN\'i kaydet')}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
