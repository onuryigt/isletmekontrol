/**
 * İlk kurulum sihirbazı ve paneldeki kurulum kartı (yalnızca hesap sahibi).
 *
 * Adımlar: işletme bilgileri, ilk şube (konum ve çalışma saatleri), ekip
 * daveti, satışların yolu. Her adım atlanabilir; sihirbaz kaldığı yerden
 * açılır. E-posta doğrulaması kartta ayrı bir satırdır.
 */
import CheckCircleIcon from '@mui/icons-material/CheckCircle';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import MyLocationIcon from '@mui/icons-material/MyLocation';
import RadioButtonUncheckedIcon from '@mui/icons-material/RadioButtonUnchecked';
import RemoveCircleOutlineIcon from '@mui/icons-material/RemoveCircleOutline';
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  LinearProgress,
  List,
  ListItem,
  ListItemIcon,
  ListItemText,
  MenuItem,
  Radio,
  RadioGroup,
  Stack,
  Step,
  StepLabel,
  Stepper,
  TextField,
  Typography,
  useMediaQuery,
  useTheme,
} from '@mui/material';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { FormEvent, ReactElement, useEffect, useRef, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import type { CreatedInvitation, OnboardingSavedStep, OnboardingState, SalesMethod } from '../../api/types';
import { EmailVerifyDialog, EmailVerifyForm } from '../../components/EmailVerification';
import { errorText } from '../../components/common';
import { getPosition } from '../../lib/geo';
import { useOnboarding, useRoles } from '../../lib/queries';
import { useSession } from '../../lib/session';
import { parseCoord } from './BranchesPage';
import { inviteLink } from './PeoplePage';

export const WIZARD_STEPS: { key: OnboardingSavedStep; label: string }[] = [
  { key: 'BUSINESS', label: 'İşletme' },
  { key: 'BRANCH', label: 'Şube' },
  { key: 'TEAM', label: 'Ekip' },
  { key: 'SALES', label: 'Satışlar' },
];

const HOURS = Array.from({ length: 24 }, (_, h) => h);
const hourLabel = (h: number) => `${String(h).padStart(2, '0')}:00`;

/** Çalışma saatleri: kapanış açılıştan küçükse gece yarısını geçer (ör. 18:00–02:00). */
export function hoursText(openHour: number, closeHour: number) {
  if (openHour === closeHour) return 'Açılış ve kapanış saati aynı olamaz.';
  return closeHour < openHour ? `${hourLabel(openHour)}–${hourLabel(closeHour)} (gece yarısından sonra kapanır)` : `${hourLabel(openHour)}–${hourLabel(closeHour)}`;
}

/** Sihirbazdan sonraki adım: sıradaki yapılmamış adım, yoksa atlanmış adım. */
export function stepAfter(state: OnboardingState, current: OnboardingSavedStep): OnboardingSavedStep | null {
  const order = WIZARD_STEPS.map((s) => s.key);
  const status = (k: OnboardingSavedStep) => state.steps.find((s) => s.key === k)?.status;
  const later = order.slice(order.indexOf(current) + 1);
  return later.find((k) => status(k) === 'TODO') ?? state.nextStep ?? null;
}

function useOnboardingSave<TVars>(fn: (api: ReturnType<typeof useSession>['api'], vars: TVars) => Promise<OnboardingState>) {
  const { api, accountId } = useSession();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (vars: TVars) => fn(api, vars),
    onSuccess: (state) => {
      qc.setQueryData(['onboarding', accountId], state);
      void qc.invalidateQueries({ predicate: (q) => ['businesses', 'branches', 'invitations', 'sales-sources'].includes(String(q.queryKey[0])) });
    },
  });
}

interface StepProps {
  state: OnboardingState;
  onNext(state: OnboardingState): void;
  actions(submit: { label: string; disabled?: boolean; type?: 'submit' | 'button'; onClick?(): void }): ReactElement;
}

function BusinessStep({ state, onNext, actions }: StepProps) {
  const b = state.business;
  const [f, setF] = useState({ name: b?.name ?? '', sector: b?.sector ?? '', legalName: b?.legalName ?? '', taxNumber: b?.taxNumber ?? '', taxOffice: b?.taxOffice ?? '' });
  const save = useOnboardingSave((api) => api.put<OnboardingState>('/onboarding/business', f));
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((cur) => ({ ...cur, [k]: e.target.value }));
  const nameError = f.name.trim().length < 2;
  function submit(e: FormEvent) {
    e.preventDefault();
    if (!nameError) save.mutate(undefined, { onSuccess: onNext });
  }
  return (
    <Box component="form" onSubmit={submit} noValidate>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
        Raporlarda ve faturalarda görünecek bilgiler. Vergi bilgilerini sonra da girebilirsiniz.
      </Typography>
      <Stack spacing={2}>
        <TextField label="İşletme adı" value={f.name} onChange={set('name')} required error={nameError} helperText={nameError ? 'İşletme adını yazın.' : undefined} />
        <TextField label="Sektör" value={f.sector} onChange={set('sector')} placeholder="Kafe, restoran, mağaza…" />
        <TextField label="Ticari unvan" value={f.legalName} onChange={set('legalName')} />
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
          <TextField label="Vergi numarası" value={f.taxNumber} onChange={set('taxNumber')} inputProps={{ inputMode: 'numeric' }} />
          <TextField label="Vergi dairesi" value={f.taxOffice} onChange={set('taxOffice')} />
        </Stack>
        {save.isError && <Alert severity="error">{errorText(save.error)}</Alert>}
      </Stack>
      {actions({ label: 'Kaydet ve devam et', type: 'submit', disabled: save.isPending })}
    </Box>
  );
}

function BranchStep({ state, onNext, actions }: StepProps) {
  const b = state.branch;
  const [f, setF] = useState({
    name: b?.name ?? '',
    address: b?.address ?? '',
    latitude: b?.latitude?.toString() ?? '',
    longitude: b?.longitude?.toString() ?? '',
    geofenceRadiusM: (b?.geofenceRadiusM ?? 100).toString(),
    openHour: b?.openHour ?? 9,
    closeHour: b?.closeHour ?? 22,
  });
  const [geo, setGeo] = useState<'idle' | 'busy' | 'failed'>('idle');
  const lat = parseCoord(f.latitude);
  const lng = parseCoord(f.longitude);
  const errors: Record<string, string> = {};
  if (f.name.trim().length < 2) errors.name = 'Şube adını yazın.';
  if (lat === 'invalid' || (typeof lat === 'number' && Math.abs(lat) > 90)) errors.latitude = 'Enlem -90 ile 90 arasında olmalı.';
  if (lng === 'invalid' || (typeof lng === 'number' && Math.abs(lng) > 180)) errors.longitude = 'Boylam -180 ile 180 arasında olmalı.';
  if ((lat === null) !== (lng === null) && !errors.latitude && !errors.longitude) errors.longitude = 'Enlem ve boylamı birlikte girin.';
  const radius = Number(f.geofenceRadiusM);
  if (typeof lat === 'number' && (!Number.isInteger(radius) || radius < 10 || radius > 5000)) errors.geofenceRadiusM = '10 ile 5000 metre arasında olmalı.';
  if (f.openHour === f.closeHour) errors.hours = 'Açılış ve kapanış saati aynı olamaz.';
  const invalid = Object.keys(errors).length > 0;

  const save = useOnboardingSave((api) =>
    api.put<OnboardingState>('/onboarding/branch', {
      name: f.name.trim(),
      address: f.address.trim() || undefined,
      ...(typeof lat === 'number' && typeof lng === 'number' ? { latitude: lat, longitude: lng, geofenceRadiusM: radius } : {}),
      openHour: f.openHour,
      closeHour: f.closeHour,
    }),
  );
  const set = (k: 'name' | 'address' | 'latitude' | 'longitude' | 'geofenceRadiusM') => (e: { target: { value: string } }) => setF((cur) => ({ ...cur, [k]: e.target.value }));

  async function locate() {
    setGeo('busy');
    const p = await getPosition();
    if (!p) return setGeo('failed');
    setGeo('idle');
    setF((cur) => ({ ...cur, latitude: p.latitude.toFixed(6), longitude: p.longitude.toFixed(6) }));
  }
  function submit(e: FormEvent) {
    e.preventDefault();
    if (!invalid) save.mutate(undefined, { onSuccess: onNext });
  }
  return (
    <Box component="form" onSubmit={submit} noValidate>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
        Konum, personelin giriş-çıkışını şubede yaptığını denetlemek için; çalışma saatleri satış ve hedef raporları için kullanılır.
      </Typography>
      <Stack spacing={2}>
        <TextField label="Şube adı" value={f.name} onChange={set('name')} required error={!!errors.name} helperText={errors.name} />
        <TextField label="Adres" value={f.address} onChange={set('address')} multiline minRows={2} />
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems={{ sm: 'flex-start' }}>
          <TextField label="Enlem" value={f.latitude} onChange={set('latitude')} error={!!errors.latitude} helperText={errors.latitude} inputProps={{ inputMode: 'decimal' }} />
          <TextField label="Boylam" value={f.longitude} onChange={set('longitude')} error={!!errors.longitude} helperText={errors.longitude} inputProps={{ inputMode: 'decimal' }} />
          <TextField
            label="Çember (m)"
            value={f.geofenceRadiusM}
            onChange={set('geofenceRadiusM')}
            error={!!errors.geofenceRadiusM}
            helperText={errors.geofenceRadiusM}
            inputProps={{ inputMode: 'numeric' }}
            sx={{ maxWidth: { sm: 140 } }}
          />
        </Stack>
        <Box>
          <Button startIcon={<MyLocationIcon />} onClick={() => void locate()} disabled={geo === 'busy'}>
            {geo === 'busy' ? 'Konum alınıyor…' : 'Şu anki konumumu kullan'}
          </Button>
          {geo === 'failed' && (
            <Alert severity="warning" sx={{ mt: 1 }}>
              Konum alınamadı. Tarayıcının konum iznini kontrol edin ya da enlem ve boylamı haritadan kopyalayın.
            </Alert>
          )}
        </Box>
        <Stack direction="row" spacing={2}>
          <TextField select label="Açılış" value={String(f.openHour)} onChange={(e) => setF((cur) => ({ ...cur, openHour: Number(e.target.value) }))}>
            {HOURS.map((h) => (
              <MenuItem key={h} value={String(h)}>
                {hourLabel(h)}
              </MenuItem>
            ))}
          </TextField>
          <TextField select label="Kapanış" value={String(f.closeHour)} onChange={(e) => setF((cur) => ({ ...cur, closeHour: Number(e.target.value) }))}>
            {HOURS.map((h) => h + 1).map((h) => (
              <MenuItem key={h} value={String(h)}>
                {hourLabel(h)}
              </MenuItem>
            ))}
          </TextField>
        </Stack>
        <Typography variant="body2" color={errors.hours ? 'error' : 'text.secondary'}>
          {hoursText(f.openHour, f.closeHour)}
        </Typography>
        {save.isError && <Alert severity="error">{errorText(save.error)}</Alert>}
      </Stack>
      {actions({ label: 'Kaydet ve devam et', type: 'submit', disabled: save.isPending })}
    </Box>
  );
}

function TeamStep({ state, onNext, actions }: StepProps) {
  const { api, accountId, user } = useSession();
  const qc = useQueryClient();
  const roles = useRoles();
  const choices = (roles.data ?? []).filter((r) => !r.isOwner);
  const [email, setEmail] = useState('');
  const [roleId, setRoleId] = useState('');
  const [sent, setSent] = useState<CreatedInvitation[]>([]);
  const [copied, setCopied] = useState('');
  const role = roleId || choices.find((r) => r.name === 'Personel')?.id || choices[0]?.id || '';
  const invite = useMutation({
    mutationFn: () =>
      api.post<CreatedInvitation>('/invitations', { email: email.trim(), roleId: role, units: state.branch ? [{ branchId: state.branch.id }] : [] }),
    onSuccess: (inv) => {
      setSent((cur) => [...cur, inv]);
      setEmail('');
      void qc.invalidateQueries({ queryKey: ['invitations'] });
    },
  });
  const complete = useOnboardingSave((a) => a.post<OnboardingState>('/onboarding/team/complete'));
  const unverified = user?.emailVerified === false;
  const emailOk = /^\S+@\S+\.\S+$/.test(email.trim());
  const hasTeam = sent.length > 0 || state.team.invitations > 0 || state.team.members > 1;

  function submit(e: FormEvent) {
    e.preventDefault();
    if (emailOk && role) invite.mutate();
  }
  return (
    <Box>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
        Çalışanlarınızı davet edin; bağlantıyla telefonlarından katılırlar ve {state.branch?.name ?? 'şubeniz'} şubesine bağlanırlar.
      </Typography>
      {unverified ? (
        <Alert severity="info" sx={{ mb: 2 }}>
          <Typography variant="body2" sx={{ mb: 1 }}>
            Davet göndermek için önce e-posta adresinizi doğrulayın.
          </Typography>
          <EmailVerifyForm onVerified={() => void qc.invalidateQueries({ queryKey: ['onboarding', accountId] })} />
        </Alert>
      ) : (
        <Box component="form" onSubmit={submit} noValidate>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <TextField label="E-posta" type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
            <TextField select label="Rol" value={role} onChange={(e) => setRoleId(e.target.value)} sx={{ minWidth: { sm: 180 } }}>
              {choices.map((r) => (
                <MenuItem key={r.id} value={r.id}>
                  {r.name}
                </MenuItem>
              ))}
            </TextField>
          </Stack>
          <Button type="submit" variant="outlined" sx={{ mt: 2 }} disabled={!emailOk || !role || invite.isPending}>
            Davet et
          </Button>
          {invite.isError && (
            <Alert severity="error" sx={{ mt: 2 }}>
              {errorText(invite.error)}
            </Alert>
          )}
        </Box>
      )}
      {sent.length > 0 && (
        <List dense sx={{ mt: 1 }}>
          {sent.map((inv) => (
            <ListItem
              key={inv.id}
              disableGutters
              secondaryAction={
                <Button
                  size="small"
                  startIcon={<ContentCopyIcon />}
                  onClick={() => void navigator.clipboard?.writeText(inviteLink(inv.token)).then(() => setCopied(inv.id))}
                >
                  {copied === inv.id ? 'Kopyalandı' : 'Bağlantı'}
                </Button>
              }
            >
              <ListItemIcon sx={{ minWidth: 32 }}>
                <CheckCircleIcon color="success" fontSize="small" />
              </ListItemIcon>
              <ListItemText primary={inv.email} secondary={inv.emailed ? 'Davet e-postası gönderildi' : 'Bağlantıyı kendiniz iletin (7 gün geçerli)'} sx={{ pr: 12 }} />
            </ListItem>
          ))}
        </List>
      )}
      {complete.isError && (
        <Alert severity="error" sx={{ mt: 2 }}>
          {errorText(complete.error)}
        </Alert>
      )}
      {actions({ label: 'Devam et', disabled: !hasTeam || complete.isPending, onClick: () => complete.mutate(undefined, { onSuccess: onNext }) })}
    </Box>
  );
}

const SALES_OPTIONS: { value: SalesMethod; title: string; text: string }[] = [
  { value: 'API', title: 'Kasa programımdan otomatik gelsin', text: 'Şubeniz için bir bağlantı anahtarı oluşturulur; kasa firmanız satışları bununla gönderir.' },
  { value: 'FILE', title: 'Excel ya da CSV dosyası yükleyeceğim', text: 'Kasanızdan aldığınız satış raporunu Satışlar sayfasından yüklersiniz.' },
  { value: 'LATER', title: 'Şimdilik geç', text: 'Satış kaynaklarını sonra ekleyebilirsiniz.' },
];

function SalesStep({ state, onNext, actions }: StepProps) {
  const [method, setMethod] = useState<SalesMethod>(state.salesMethod ?? 'API');
  const [key, setKey] = useState<OnboardingState['apiKey']>(null);
  const [copied, setCopied] = useState(false);
  const save = useOnboardingSave((api) => api.put<OnboardingState>('/onboarding/sales', { method }));
  function submit(e: FormEvent) {
    e.preventDefault();
    save.mutate(undefined, {
      onSuccess: (s) => {
        if (s.apiKey) setKey(s.apiKey);
        else onNext(s);
      },
    });
  }
  if (key && save.data) {
    return (
      <Box>
        <Alert severity="success" sx={{ mb: 2 }}>
          Kasa bağlantısı hazır. Bu anahtarı kasa firmanıza iletin.
        </Alert>
        <TextField label={key.name} value={key.key} InputProps={{ readOnly: true }} onFocus={(e) => e.target.select()} />
        <Alert severity="warning" variant="outlined" sx={{ mt: 2 }}>
          Anahtar yalnızca şimdi gösterilir. Kaybolursa Satış kaynakları sayfasından iptal edip yenisini oluşturun.
        </Alert>
        <Button startIcon={<ContentCopyIcon />} sx={{ mt: 1 }} onClick={() => void navigator.clipboard?.writeText(key.key).then(() => setCopied(true))}>
          {copied ? 'Kopyalandı' : 'Kopyala'}
        </Button>
        {actions({ label: 'Devam et', onClick: () => onNext(save.data!) })}
      </Box>
    );
  }
  return (
    <Box component="form" onSubmit={submit} noValidate>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
        Satışlarınız nasıl gelsin? Ciro, hedef ve personel maliyeti oranı bu verilerle hesaplanır.
      </Typography>
      <RadioGroup value={method} onChange={(e) => setMethod(e.target.value as SalesMethod)}>
        {SALES_OPTIONS.map((o) => (
          <FormControlLabel
            key={o.value}
            value={o.value}
            control={<Radio />}
            sx={{ alignItems: 'flex-start', my: 0.5, '& .MuiRadio-root': { pt: 0.5 } }}
            label={
              <Box>
                <Typography>{o.title}</Typography>
                <Typography variant="body2" color="text.secondary">
                  {o.text}
                </Typography>
              </Box>
            }
          />
        ))}
      </RadioGroup>
      {save.isError && (
        <Alert severity="error" sx={{ mt: 2 }}>
          {errorText(save.error)}
        </Alert>
      )}
      {actions({ label: method === 'LATER' ? 'Devam et' : 'Kaydet ve devam et', type: 'submit', disabled: save.isPending })}
    </Box>
  );
}

const STEP_COMPONENTS: Record<OnboardingSavedStep, (p: StepProps) => ReactElement> = {
  BUSINESS: BusinessStep,
  BRANCH: BranchStep,
  TEAM: TeamStep,
  SALES: SalesStep,
};

export function SetupWizard({ open, onClose, start }: { open: boolean; onClose(): void; start?: OnboardingSavedStep | null }) {
  const theme = useTheme();
  const fullScreen = useMediaQuery(theme.breakpoints.down('sm'));
  const onboarding = useOnboarding(open);
  const [step, setStep] = useState<OnboardingSavedStep | 'DONE'>(start ?? 'BUSINESS');
  useEffect(() => {
    if (open) setStep(start ?? onboarding.data?.nextStep ?? 'BUSINESS');
    // Yalnızca açılışta: kaldığı yerden başlar.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  const skip = useOnboardingSave<OnboardingSavedStep>((api, k) => api.post<OnboardingState>(`/onboarding/steps/${k}/skip`));
  const state = onboarding.data;
  const index = step === 'DONE' ? WIZARD_STEPS.length : WIZARD_STEPS.findIndex((s) => s.key === step);

  const go = (s: OnboardingState, from: OnboardingSavedStep) => setStep(stepAfter(s, from) ?? 'DONE');
  const actions =
    (current: OnboardingSavedStep): StepProps['actions'] =>
    ({ label, disabled, type = 'button', onClick }) => (
      <Stack direction={{ xs: 'column-reverse', sm: 'row' }} spacing={1} sx={{ mt: 3 }} justifyContent="space-between">
        <Button onClick={onClose}>Sonra devam ederim</Button>
        <Stack direction={{ xs: 'column-reverse', sm: 'row' }} spacing={1}>
          <Button disabled={skip.isPending} onClick={() => skip.mutate(current, { onSuccess: (s) => go(s, current) })}>
            Bu adımı atla
          </Button>
          <Button variant="contained" type={type} disabled={disabled} onClick={onClick}>
            {label}
          </Button>
        </Stack>
      </Stack>
    );

  const Current = step !== 'DONE' ? STEP_COMPONENTS[step] : null;
  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="sm" fullScreen={fullScreen} aria-labelledby="setup-title">
      <DialogTitle id="setup-title">Kurulum</DialogTitle>
      <DialogContent>
        <Stepper activeStep={index} alternativeLabel sx={{ mb: 3 }}>
          {WIZARD_STEPS.map((s) => {
            const status = state?.steps.find((x) => x.key === s.key)?.status;
            return (
              <Step key={s.key} completed={status === 'DONE'}>
                <StepLabel optional={status === 'SKIPPED' ? <Typography variant="caption">Atlandı</Typography> : undefined}>{s.label}</StepLabel>
              </Step>
            );
          })}
        </Stepper>
        {!state ? (
          onboarding.isError ? <Alert severity="error">{errorText(onboarding.error)}</Alert> : <LinearProgress aria-label="Yükleniyor" />
        ) : Current && step !== 'DONE' ? (
          <Current key={step} state={state} onNext={(s) => go(s, step)} actions={actions(step)} />
        ) : (
          <Box>
            <Alert severity={state.finished ? 'success' : 'info'} sx={{ mb: 2 }}>
              {state.steps.some((s) => s.status === 'SKIPPED')
                ? 'Temel kurulum bitti. Atladığınız adımlara panelden istediğiniz zaman dönebilirsiniz.'
                : 'Kurulum tamamlandı. İşletmeniz kullanıma hazır.'}
            </Alert>
            {!state.emailVerified && (
              <Typography variant="body2" color="text.secondary">
                E-posta adresinizi doğrulamayı unutmayın; panelin üstündeki uyarıdan kodu girebilirsiniz.
              </Typography>
            )}
          </Box>
        )}
      </DialogContent>
      {step === 'DONE' && (
        <DialogActions>
          <Button variant="contained" onClick={onClose}>
            Panele geç
          </Button>
        </DialogActions>
      )}
    </Dialog>
  );
}

const STEP_LINKS: Partial<Record<OnboardingSavedStep, string>> = {
  BUSINESS: '/panel/isletmeler',
  BRANCH: '/panel/subeler',
  TEAM: '/panel/kisiler',
  SALES: '/panel/satis-kaynaklari',
};

/** Panelde kurulum ilerlemesi. İlk girişte sihirbazı kendiliğinden açar. */
export function SetupCard() {
  const { accountId } = useSession();
  const onboarding = useOnboarding();
  const qc = useQueryClient();
  const { api } = useSession();
  const [wizard, setWizard] = useState<{ open: boolean; start: OnboardingSavedStep | null }>({ open: false, start: null });
  const [emailOpen, setEmailOpen] = useState(false);
  const autoOpened = useRef(false);
  const dismiss = useMutation({
    mutationFn: () => api.post<OnboardingState>('/onboarding/dismiss'),
    onSuccess: (s) => qc.setQueryData(['onboarding', accountId], s),
  });
  const state = onboarding.data;

  useEffect(() => {
    if (state?.autoOpen && !autoOpened.current) {
      autoOpened.current = true;
      setWizard({ open: true, start: state.nextStep });
    }
  }, [state]);

  if (!state) return null;
  const show = !state.dismissed && !state.complete;
  const open = (start: OnboardingSavedStep | null) => setWizard({ open: true, start });
  return (
    <>
      {show && (
        <Card sx={{ mb: 3 }} component="section" aria-label="Kurulum">
          <CardContent>
            <Stack direction="row" justifyContent="space-between" alignItems="baseline" sx={{ mb: 1 }}>
              <Typography variant="h6">Kurulum</Typography>
              <Typography variant="body2" color="text.secondary">
                {state.doneCount}/{state.total} adım
              </Typography>
            </Stack>
            <LinearProgress variant="determinate" value={(state.doneCount / state.total) * 100} sx={{ height: 8, borderRadius: 4, mb: 1 }} aria-label="Kurulum ilerlemesi" />
            <List disablePadding>
              {state.steps.map((s) => (
                <ListItem
                  key={s.key}
                  disableGutters
                  secondaryAction={
                    s.status !== 'DONE' &&
                    (s.key === 'EMAIL' ? (
                      <Button size="small" onClick={() => setEmailOpen(true)}>
                        Doğrula
                      </Button>
                    ) : (
                      <Button size="small" onClick={() => open(s.key as OnboardingSavedStep)}>
                        {s.status === 'SKIPPED' ? 'Şimdi yap' : 'Başla'}
                      </Button>
                    ))
                  }
                >
                  <ListItemIcon sx={{ minWidth: 36 }}>
                    {s.status === 'DONE' ? (
                      <CheckCircleIcon color="success" />
                    ) : s.status === 'SKIPPED' ? (
                      <RemoveCircleOutlineIcon color="disabled" />
                    ) : (
                      <RadioButtonUncheckedIcon color="disabled" />
                    )}
                  </ListItemIcon>
                  <ListItemText
                    primary={s.title}
                    secondary={s.status === 'SKIPPED' ? 'Atlandı' : s.key === 'EMAIL' && s.status !== 'DONE' ? state.email : undefined}
                    sx={{ pr: 10 }}
                  />
                </ListItem>
              ))}
            </List>
            <Stack direction="row" spacing={1} sx={{ mt: 1 }}>
              {state.nextStep && (
                <Button variant="contained" onClick={() => open(state.nextStep)}>
                  {state.doneCount > (state.emailVerified ? 1 : 0) ? 'Kuruluma devam et' : 'Kuruluma başla'}
                </Button>
              )}
              <Button onClick={() => dismiss.mutate()} disabled={dismiss.isPending}>
                Kartı gizle
              </Button>
            </Stack>
            {state.salesMethod === 'FILE' && (
              <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
                Satış dosyanızı{' '}
                <Button component={RouterLink} to={STEP_LINKS.SALES!} size="small" sx={{ p: 0, minWidth: 0, verticalAlign: 'baseline' }}>
                  Satış kaynakları
                </Button>{' '}
                sayfasından yükleyebilirsiniz.
              </Typography>
            )}
          </CardContent>
        </Card>
      )}
      <SetupWizard open={wizard.open} start={wizard.start} onClose={() => setWizard({ open: false, start: null })} />
      <EmailVerifyDialog open={emailOpen} onClose={() => setEmailOpen(false)} />
    </>
  );
}
