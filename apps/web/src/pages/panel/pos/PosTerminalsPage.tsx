import { QrOnlyButton } from './QrOnlyButton';
/**
 * Satış ekranı terminalleri ve personel PIN'leri (POS-1). Terminal, şubedeki
 * tablet ya da bilgisayardır: /satis adresinde eşleme koduyla bir kez
 * bağlanır ya da paneldeki bu tarayıcı doğrudan terminal yapılır. Personel
 * terminalde kendi PIN'iyle satış yapar.
 *
 * POS-3: terminale profil (rol ve ayarlar), köprü terminal ve yalnız bu
 * terminale özel ayarlar atanır; kartta geçerli ayarların özeti görünür.
 */
import AddIcon from '@mui/icons-material/Add';
import {
  Alert,
  Box,
  Button,
  Card,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  MenuItem,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Typography,
} from '@mui/material';
import { type FormEvent, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';

import { ConfirmDialog, EmptyState, ErrorAlert, Loading, PageHeader } from '../../../components/common';
import { SectionCard, StatusBadge } from '../../../components/ui';
import { pairingAddress } from '../../../lib/roofLinks';
import { fmtDateTime } from '../../../lib/format';
import type { PosPairHereResponse, PosPairingResponse, PosStaffRow, PosTerminal, TerminalStatus } from '../../../lib/pos';
import { type PosSettingsAdmin, ROLE_HINT, ROLE_LABEL } from '../../../lib/posFloor';
import { countdownText, POS_PATHS, POS_SETTINGS_INVALIDATE, POS_STAFF_INVALIDATE, POS_TERMINALS_INVALIDATE, saveTerminalToken, usePosFloorPlan, usePosSettings, usePosStaff, usePosTerminals } from '../../../lib/posPanel';
import { readTerminalToken } from '../../../lib/posTerminal';
import { scopeOf } from '../../../lib/permissions';
import { useAccess, useSession } from '../../../lib/session';
import { useAccountMutation } from '../../../lib/queries';
import { BranchPicker, NoUnits, PinDialog, useNarrow, usePosBranch } from './common';
import { DeviceCheckButton } from './DeviceCheckDialog';
import { HubSelectCard } from './HubSelectCard';
import { TerminalSummary } from './TerminalSummary';
import { PinCoverButton } from './PinCoverDialog';
import { SettingsEditor, useTipDraft } from './SettingsEditor';
import { colorRulesProblem, effectiveOf, type Layer, overrideCount, PREVIEW_KEYS, sameLayer, setKey, valueText } from './settingsLayers';
import { t as translate, tx } from '../../../i18n';
import { mark, richText } from './richText';

const STATUS: Record<TerminalStatus, { label: string; status: 'ahead' | 'behind' | 'locked' | 'critical' }> = {
  PAIRED: { label: tx('Eşleşti'), status: 'ahead' },
  PAIRING: { label: tx('Kod bekliyor'), status: 'behind' },
  NOT_PAIRED: { label: tx('Eşleşmedi'), status: 'locked' },
  REVOKED: { label: tx('Kaldırıldı'), status: 'critical' },
};

/** Satış ekranının adresi: tablette bu sayfa açılır, kod bir kez girilir. */
export function posScreenAddress(origin = typeof window !== 'undefined' ? window.location.origin : '') {
  return pairingAddress(origin, POS_PATHS.screen);
}

export function PosTerminalsPage() {
  const { accountId } = useSession();
  const scope = usePosBranch();
  // Şube değişince eski formlar, PIN bildirimleri ve bekleyen yanıtların dinleyicileri birlikte kapanır.
  return <BranchTerminals key={JSON.stringify([accountId, scope.branch?.businessId, scope.branch?.id])} {...scope} />;
}

function BranchTerminals({ units, branch, setBranchId }: ReturnType<typeof usePosBranch>) {
  const terminals = usePosTerminals(branch?.id, !!branch);
  const { data: access } = useAccess();
  // Terminal profilleri işletmenin ortak ayarıdır; izni yalnız şubesinde geçen kişi için istenmez.
  const wide = ['ACCOUNT', 'BUSINESS'].includes(scopeOf(access, 'POS_MANAGE') ?? '');
  const settings = usePosSettings(wide ? branch?.businessId : undefined);
  const [tuning, setTuning] = useState<PosTerminal | null>(null);
  const navigate = useNavigate();
  const [creating, setCreating] = useState<'code' | 'here' | null>(null);
  const [pairing, setPairing] = useState<PosPairingResponse | null>(null);
  const [renaming, setRenaming] = useState<PosTerminal | null>(null);
  const [replacing, setReplacing] = useState<PosTerminal | null>(null);
  const [revoking, setRevoking] = useState<PosTerminal | null>(null);
  const [attached, setAttached] = useState('');
  const [pairConflict, setPairConflict] = useState<'existing' | 'created' | null>(null);
  const [storageFailed, setStorageFailed] = useState(false);
  const newCode = useAccountMutation((api, t: PosTerminal) => api.post<PosPairingResponse>(`/pos/terminals/${t.id}/pairing-code`, {
    expectedPairedAt:t.pairedAt, expectedExpiresAt:t.pairingExpiresAt,
  }), POS_TERMINALS_INVALIDATE);
  const revoke = useAccountMutation((api, id: string) => api.delete(`/pos/terminals/${id}`), POS_TERMINALS_INVALIDATE);
  const narrow = useNarrow();

  const [mismatch, setMismatch] = useState(false);
  const matches = (terminal: PosTerminal | undefined) => !!branch && !!terminal?.id &&
    terminal.businessId === branch.businessId && terminal.branchId === branch.id;
  function showCode(response: PosPairingResponse, expectedId?: string) {
    const valid = matches(response?.terminal) && (!expectedId || response.terminal.id === expectedId);
    setMismatch(!valid);
    setPairing(valid ? response : null);
  }
  if (units.query.isPending) return <Loading />;
  if (units.query.isError) return <ErrorAlert error={units.query.error} />;

  const list = (terminals.data ?? []).filter(matches);

  return (
    <>
      <PageHeader
        title={translate('Terminaller ve PIN\'ler')}
        subtitle={translate('Satış ekranının açık olduğu tablet ya da bilgisayarlar ve personelin terminalde kullandığı PIN\'ler.')}
        action={
          branch && (
            <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
              <DeviceCheckButton />
              <Button data-tour="pos-terminal-bu-cihaz" variant="outlined" onClick={() => readTerminalToken() ? setPairConflict('existing') : setCreating('here')}>
                {translate('Bu cihazı terminal yap')}
              </Button>
              <Button variant="contained" startIcon={<AddIcon />} onClick={() => setCreating('code')}>
                {translate('Terminal ekle')}
              </Button>
            </Stack>
          )
        }
      />
      {!branch ? (
        <NoUnits />
      ) : (
        <>
          <Stack direction="row" spacing={1.5} sx={{ mb: 2 }}>
            <BranchPicker branches={units.branches} value={branch.id} onChange={setBranchId} />
            <PinCoverButton key={branch.id} branch={branch} />
          </Stack>
          {attached === branch.id && <Alert severity="success" onClose={() => setAttached('')} sx={{ mb: 2 }}>{translate('Cihazda işletme ve şubeyi kontrol edip eşlemeyi tamamlayın.')}</Alert>}
          {mismatch && <Alert severity="error" onClose={() => setMismatch(false)} sx={{ mb: 2 }}>
            {translate('Kasa ayarları veya eşleme değişti. Şubeyi yeniden kontrol edin.')}
          </Alert>}
          {pairConflict && (
            <Alert severity="warning" onClose={() => setPairConflict(null)} sx={{ mb: 2 }}>
              {translate('Bu tarayıcı zaten bir terminale bağlı. Mevcut eşleme ve bekleyen işlemler korundu.')}
              {pairConflict === 'created' && translate(' Kayıt sırasında başka bir sekme eşleme yaptı. Yeni terminali kullanmak için listeden yeni kod alın.')}
              {' '}{translate('Bu şubeyi ayrı bir tarayıcıda veya farklı bir tarayıcı profilinde açın. Aynı tarayıcıdaki sekmeler cihaz bağlantısını paylaşır.')}
            </Alert>
          )}
          {storageFailed && (
            <Alert severity="warning" sx={{ mb: 2 }}>
              {translate('Tarayıcı cihaz anahtarını saklamaya izin vermedi (gizli pencere ya da site verisi kapalı olabilir). Terminal oluştu; bu cihazda {adres} adresini normal pencerede açıp "Yeni kod" ile eşleyin.', { adres: posScreenAddress() })}
            </Alert>
          )}
          <ErrorAlert error={terminals.error ?? newCode.error} />
          {access && !wide && (
            <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
              {translate('Terminal profillerini ve ortak ayarları işletme genelinde satış ekranını yöneten kişi değiştirir.')}
            </Typography>
          )}
          {settings.isError && (
            <Alert severity="warning" sx={{ mb: 2 }}>
              {translate('Terminal profilleri ve ayarlar yüklenemedi; profil ve köprü seçimi şu an yapılamıyor.')}
            </Alert>
          )}
          <Button onClick={()=>void terminals.refetch()} disabled={terminals.isFetching}>{translate('Terminal durumunu yenile')}</Button>
          <SectionCard title={translate('Terminaller')} subtitle={translate('{name} şubesi', { name: branch.name })}>
            {terminals.isPending ? (
              <Loading rows={2} />
            ) : list.length === 0 ? (
              <EmptyState title={translate('Bu şubede terminal yok')} text={translate('Tablette {posScreenAddress} adresini açın ve "Terminal ekle" ile alacağınız kodu girin. Bu bilgisayarda satış yapacaksanız "Bu cihazı terminal yap" yeter.', { posScreenAddress: posScreenAddress() })} />
            ) : (
              <Stack spacing={1.5} component="ul" aria-label={translate('Terminaller')} sx={{ listStyle: 'none', p: 0, m: 0 }}>
                {list.map((t) => (
                  <Card key={t.id} component="li" variant="outlined" aria-label={translate('Terminal {name}', { name: t.name })} sx={{ p: 1.5, overflowWrap: 'anywhere', '& button': { minHeight: 44 } }}>
                    <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} justifyContent="space-between" alignItems={{ sm: 'center' }}>
                      <Box sx={{ minWidth: 0 }}>
                        <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
                          <Typography fontWeight={700}>{t.name}</Typography>
                          <StatusBadge status={STATUS[t.status].status} label={translate(STATUS[t.status].label)} />
                          <StatusBadge status="ontrack" label={translate(ROLE_LABEL[t.role ?? 'CASHIER'])} />
                        </Stack>
                        <Typography variant="body2" color="text.secondary">
                          {t.status === 'PAIRED' && (t.lastSeenAt ? translate('Son görülme: {tarih}', { tarih: fmtDateTime(t.lastSeenAt) }) : t.pairedAt ? translate('Eşleşme: {tarih}', { tarih: fmtDateTime(t.pairedAt) }) : translate('Eşleşti'))}
                          {t.status === 'PAIRING' && t.pairingExpiresAt && translate('Kod {tarih} zamanına kadar geçerli.', { tarih: fmtDateTime(t.pairingExpiresAt) })}
                          {t.status === 'NOT_PAIRED' && translate('Cihazı eşlemek için yeni kod alın.')}
                          {t.lastStaffName ? ' · ' + translate('Son kasiyer: {kisi}', { kisi: t.lastStaffName }) : ''}
                        </Typography>
                        {!!t.queue?.pending && <Alert severity="warning" sx={{mt:1}}>
                          {translate('Son cihaz bildirimi · {tarih}. Gönderilmeyen {n} işlem var. Bunların {odeme} tanesi ödeme. Cihazı internete bağlayın, eşitleme tamamlanınca durumu yenileyin.', { tarih: fmtDateTime(t.queue.reportedAt), n: t.queue.pending, odeme: t.queue.payments })}
                        </Alert>}
                      </Box>
                      <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap>
                        <Button size="small" onClick={() => setRenaming(t)} aria-label={translate('{name} adını değiştir', { name: t.name })}>
                          {translate('Adını değiştir')}
                        </Button>
                        <Button size="small" disabled={newCode.isPending || !!t.queue?.pending} onClick={() => t.status==='PAIRED' ? setReplacing(t) : newCode.mutate(t, { onSuccess: result => showCode(result, t.id) })} aria-label={translate('{name} için yeni kod', { name: t.name })}>
                          {t.status === 'PAIRED' ? translate('Cihazı değiştir') : translate('Yeni kod')}
                        </Button>
                        <Button size="small" color="error" onClick={() => setRevoking(t)} aria-label={translate('{name} terminalini kaldır', { name: t.name })}>
                          {translate('Kaldır')}
                        </Button>
                      </Stack>
                    </Stack>
                    {settings.data && settings.data.business.id === t.businessId && t.status !== 'REVOKED' && (
                      <TerminalSetup terminal={t} all={list} settings={settings.data} onTune={() => setTuning(t)} />
                    )}
                  </Card>
                ))}
              </Stack>
            )}
          </SectionCard>
          <Box sx={{ mt: 3 }}>
            <HubSelectCard branchId={branch.id} branchName={branch.name} />
          </Box>
          <Box data-tour="pos-terminal-pinler" sx={{ mt: 3 }}>
            <StaffPins branchId={branch.id} branchName={branch.name} narrow={narrow} />
          </Box>
        </>
      )}
      {creating && branch && (
        <CreateDialog
          mode={creating}
          branchId={branch.id}
          businessName={branch.businessName}
          branchName={branch.name}
          onClose={() => setCreating(null)}
          onAttached={() => { setCreating(null); setAttached(branch.id); }}
          onPairing={(p) => {
            setCreating(null);
            showCode(p);
          }}
          onPairConflict={() => { setCreating(null); setPairConflict('existing'); }}
          onPairedHere={(r) => {
            setCreating(null);
            // A second tab may have paired the device while the server was responding.
            if (readTerminalToken()) { setPairConflict('created'); return; }
            if (!matches(r?.terminal) || r.terminal.status !== 'PAIRED' || typeof r.deviceToken !== 'string' || !r.deviceToken.trim()) {
              setMismatch(true);
              return;
            }
            if (saveTerminalToken(r.deviceToken)) navigate(POS_PATHS.screen);
            else setStorageFailed(true);
          }}
        />
      )}
      {pairing && pairing.terminal.branchId === branch?.id && <PairingDialog pairing={pairing} busy={newCode.isPending} error={newCode.error}
        renew={() => newCode.mutate({...pairing.terminal,pairingExpiresAt:pairing.pairingExpiresAt}, { onSuccess: result => showCode(result, pairing.terminal.id) })} onClose={() => setPairing(null)} />}
      {renaming && <RenameDialog terminal={renaming} onClose={() => setRenaming(null)} />}
      {tuning && settings.data && <TerminalSettingsDialog terminal={tuning} settings={settings.data} onClose={() => setTuning(null)} />}
      <ConfirmDialog
        open={!!replacing && replacing.branchId===branch?.id}
        title={translate('Eşleşen cihazı değiştir')}
        text={replacing ? translate('{branchName} · {name}. Yeni kod alırsanız mevcut cihaz bağlantısı hemen kesilir. Önce kasada bekleyen sipariş veya ödeme kalmadığını kontrol edin. Çevrimdışı işlemler son bildirime yansımamış olabilir.', { branchName: replacing.branchName, name: replacing.name }) : ''}
        confirmLabel={translate('Bağlantıyı kes ve kod al')}
        danger busy={newCode.isPending} error={newCode.error}
        onClose={()=>{if(!newCode.isPending)setReplacing(null)}}
        onConfirm={()=>replacing && replacing.branchId===branch?.id && newCode.mutate(replacing,{onSuccess:result=>{setReplacing(null);showCode(result, replacing.id)}})}
      />
      <ConfirmDialog
        open={!!revoking && revoking.branchId===branch?.id}
        title={translate('Terminali kaldır')}
        text={revoking ? (revoking.queue?.pending
          ? translate('{ad} kaldırılsın mı? Cihazın sunucuya erişimi kesilir. Geçmiş satışlar silinmez. Son raporda {n} bekleyen işlem var. Gönderilmeyen işlemler cihazda kalabilir. Kayıp cihaz için erişimi kesin ve destek ekibine haber verin.', { ad: revoking.name, n: revoking.queue.pending })
          : translate('{ad} kaldırılsın mı? Cihazın sunucuya erişimi kesilir. Geçmiş satışlar silinmez. Gönderilmeyen işlemler cihazda kalabilir. Kayıp cihaz için erişimi kesin ve destek ekibine haber verin.', { ad: revoking.name })) : ''}
        confirmLabel={translate('Kaldır')}
        danger
        busy={revoke.isPending}
        error={revoke.error}
        onClose={() => setRevoking(null)}
        onConfirm={() => revoking && revoke.mutate(revoking.id, { onSuccess: () => setRevoking(null) })}
      />
    </>
  );
}

function CreateDialog(props: {
  mode: 'code' | 'here';
  branchId: string;
  branchName: string;
  businessName: string;
  onClose(): void;
  onAttached(): void;
  onPairing(p: PosPairingResponse): void;
  onPairConflict(): void;
  onPairedHere(r: PosPairHereResponse): void;
}) {
  const [name, setName] = useState(props.mode === 'here' ? translate('Kasa bilgisayarı') : translate('Kasa tableti'));
  const [code, enter] = useState('');
  const attach = useAccountMutation((api, body: object) => api.post('/pos/terminals/attach', body), POS_TERMINALS_INVALIDATE);
  const [activation, setActivation] = useState('');
  const confirm = useAccountMutation((api, body: object) => api.post('/pos/terminal/activation/confirm', body), POS_TERMINALS_INVALIDATE);
  const create = useAccountMutation((api, body: object) => api.post<PosPairingResponse>('/pos/terminals', body), POS_TERMINALS_INVALIDATE);
  const here = useAccountMutation((api, body: object) => api.post<PosPairHereResponse>('/pos/terminals/pair-here', body), POS_TERMINALS_INVALIDATE);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (busy || !name.trim()) return;
    const body = { branchId: props.branchId, name: name.trim() };
    if (props.mode === 'here' && readTerminalToken()) return props.onPairConflict();
    if (props.mode === 'here') here.mutate(body, { onSuccess: props.onPairedHere });
    else if (code.length === 6) attach.mutate({ ...body, code }, { onSuccess: props.onAttached });
    else if (activation.length === 6) confirm.mutate({ ...body, code: activation }, { onSuccess: props.onClose });
    else if (!code && !activation) create.mutate(body, { onSuccess: props.onPairing });
  };
  const busy = create.isPending || here.isPending || attach.isPending || confirm.isPending;
  return (
    <Dialog open onClose={busy ? undefined : props.onClose} maxWidth="xs" fullWidth aria-labelledby="pos-term-create">
      <form onSubmit={submit} noValidate>
        <DialogTitle id="pos-term-create">{props.mode === 'here' ? translate('Bu cihazı terminal yap') : translate('Terminal ekle')}</DialogTitle>
        <DialogContent>
          <DialogContentText sx={{ mb: 2, overflowWrap: 'anywhere' }}>
            {props.businessName} ·

            {props.mode === 'here'
              ? translate('Bu tarayıcı {branchName} şubesinin satış terminali olur ve satış ekranı açılır. Personel burada kendi PIN\'iyle satış yapar.', { branchName: props.branchName })
              : translate('{branchName} şubesine terminal eklemek için cihazdaki kodu ilgili alana yazın. Panelden kod almak için iki alanı da boş bırakın.', { branchName: props.branchName })}
          </DialogContentText>
          <TextField fullWidth autoFocus label={translate('Terminal adı')} value={name} onChange={(e) => setName(e.target.value)} required helperText={translate('Örn. Bar kasası, Bahçe tableti')} slotProps={{ htmlInput: { maxLength: 60 } }} />
          <Box sx={{ mt: 2 }}>
            {props.mode === 'code' && <Stack spacing={2}>
              <TextField fullWidth label={translate('Cihaz kodu (isteğe bağlı)')} value={code} disabled={busy || !!activation}
                onChange={e => enter(e.target.value.replace(/\D/g, '').slice(0, 6))}
                slotProps={{ htmlInput: { inputMode: 'numeric', maxLength: 6 } }}
                helperText={translate('Cihaz kodu göster ile aldığınız altı haneyi yazın. Sonra cihazda şubeyi doğrulayın.')} />
              <TextField fullWidth label={translate('Aktivasyon kodu')} value={activation} disabled={busy || !!code}
                onChange={e => setActivation(e.target.value.replace(/\D/g, '').slice(0, 6))}
                slotProps={{ htmlInput: { inputMode: 'numeric', maxLength: 6 } }}
                helperText={translate('Aktivasyon kodu üret ile aldığınız altı haneyi yazın. Cihaz otomatik eşlenir.')} />
            </Stack>}
            <ErrorAlert error={attach.error ?? confirm.error ?? create.error ?? here.error} />
          </Box>
        </DialogContent>
        <DialogActions>
          <Button onClick={props.onClose} disabled={busy}>{translate('Vazgeç')}</Button>
          <Button type="submit" variant="contained" disabled={busy || !name.trim() || (!!code && code.length !== 6) || (!!activation && activation.length !== 6)}>
            {props.mode === 'here' ? translate('Terminal yap ve satış ekranını aç') : code ? translate('Cihaz kodunu onayla') : activation ? translate('Cihazı eşle') : translate('Ekle ve kod al')}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}

function PairingDialog({ pairing, onClose, renew, busy, error }: {
  pairing: PosPairingResponse; onClose(): void; renew(): void; busy: boolean; error: unknown;
}) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const left = countdownText(pairing.pairingExpiresAt, now);
  const expired = new Date(pairing.pairingExpiresAt).getTime() <= now;
  return (
    <Dialog open onClose={busy ? undefined : onClose} maxWidth="xs" fullWidth aria-labelledby="pos-pair-title">
      <DialogTitle id="pos-pair-title">{translate('Eşleme kodu')}</DialogTitle>
      <DialogContent>
        <Typography sx={{ overflowWrap: 'anywhere' }}>
          {richText(translate('{isletme} · {terminal} ({sube}) için tablette {adres} adresini açın ve bu kodu girin:', { isletme: pairing.terminal.businessName, terminal: pairing.terminal.name, sube: pairing.terminal.branchName, adres: mark('adres') }), { adres: <strong>{posScreenAddress()}</strong> })}
        </Typography>
        <Typography aria-label={translate('Eşleme kodu')} sx={{ fontFamily: 'monospace', fontSize: { xs: 'clamp(23px, 9vw, 34px)', sm: 44 }, fontWeight: 700, letterSpacing: 4, textAlign: 'center', my: 3 }}>
          {pairing.pairingCode}
        </Typography>
        <Typography role="timer" aria-live="off" sx={{ textAlign: 'center', fontVariantNumeric: 'tabular-nums', color: expired ? 'error.main' : 'text.secondary' }}>
          {expired ? translate('Kodun süresi doldu. Yeni kod alın.') : translate('Kalan süre {left}', { left })}
        </Typography>
        {expired && <Button disabled={busy} onClick={renew}>{translate('Yeni kod al')}</Button>}
        <ErrorAlert error={error} />
        <Typography variant="body2" color="text.secondary" sx={{ mt: 2 }}>
          {translate('Kod bir kez kullanılır. Bu pencereyi kapatınca kod bir daha gösterilmez; gerekirse terminal satırından yeni kod alırsınız.')}
        </Typography>
      </DialogContent>
      <DialogActions>
        <Button variant="contained" onClick={onClose} disabled={busy}>
          {translate('Tamam')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

function RenameDialog({ terminal, onClose }: { terminal: PosTerminal; onClose(): void }) {
  const [name, setName] = useState(terminal.name);
  const save = useAccountMutation((api, body: object) => api.patch(`/pos/terminals/${terminal.id}`, body), POS_TERMINALS_INVALIDATE);
  return (
    <Dialog open onClose={save.isPending ? undefined : onClose} maxWidth="xs" fullWidth aria-labelledby="pos-term-rename">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate({ name: name.trim() }, { onSuccess: onClose });
        }}
        noValidate
      >
        <DialogTitle id="pos-term-rename">{translate('Terminal adı')}</DialogTitle>
        <DialogContent>
          <ErrorAlert error={save.error} />
          <TextField autoFocus fullWidth label={translate('Ad')} value={name} onChange={(e) => setName(e.target.value)} slotProps={{ htmlInput: { maxLength: 60 } }} sx={{ mt: 1 }} />
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose} disabled={save.isPending}>{translate('Vazgeç')}</Button>
          <Button type="submit" variant="contained" disabled={save.isPending || !name.trim()}>
            {translate('Kaydet')}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}

// ---- POS-3: profil, köprü ve terminale özel ayarlar ----

const profileOf = (t: PosTerminal, s: PosSettingsAdmin) => (t.profileId ? s.profiles.find((p) => p.id === t.profileId && !p.archived) : undefined);

/** Terminalin geçerli ayarı (varsayılan → işletme → profil → terminal). */
export function terminalEffective(t: PosTerminal, s: PosSettingsAdmin) {
  return effectiveOf(s.defaults, s.settings, profileOf(t, s)?.settings, t.settings);
}

function TerminalSetup({ terminal: t, all, settings, onTune }: { terminal: PosTerminal; all: PosTerminal[]; settings: PosSettingsAdmin; onTune(): void }) {
  const patch = useAccountMutation((api, body: { profileId?: string | null; bridgeTerminalId?: string | null }) => api.patch<PosTerminal>(`/pos/terminals/${t.id}`, body), POS_SETTINGS_INVALIDATE);
  const profiles = settings.profiles.filter((p) => !p.archived);
  const bridges = all.filter((x) => x.id !== t.id && x.branchId === t.branchId && x.status !== 'REVOKED');
  const profile = profileOf(t, settings);
  const eff = terminalEffective(t, settings);
  const own = overrideCount(t.settings);
  return (
    <Box sx={{ mt: 1.5, pt: 1.5, borderTop: 1, borderColor: 'divider' }}>
      <ErrorAlert error={patch.error} />
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} alignItems={{ md: 'flex-start' }}>
        <TextField
          select
          size="small"
          label={translate('Profil')}
          value={t.profileId ?? ''}
          disabled={patch.isPending}
          onChange={(e) => patch.mutate({ profileId: e.target.value || null })}
          helperText={profile ? translate(ROLE_HINT[profile.role]) : translate('Profilsiz terminal kasa olarak çalışır ve işletme ayarlarını kullanır.')}
          slotProps={{ htmlInput: { 'aria-label': translate('{name} profili', { name: t.name }) } }}
          sx={{ minWidth: 0, flex: 1 }}
        >
          <MenuItem value="">{translate('Profilsiz (kasa)')}</MenuItem>
          {profiles.map((p) => (
            <MenuItem key={p.id} value={p.id}>
              {p.name} · {translate(ROLE_LABEL[p.role])}
            </MenuItem>
          ))}
        </TextField>
        <TextField
          select
          size="small"
          label={translate('Köprü terminal')}
          value={t.bridgeTerminalId ?? ''}
          disabled={patch.isPending || bridges.length === 0}
          onChange={(e) => patch.mutate({ bridgeTerminalId: e.target.value || null })}
          helperText={bridges.length ? translate('POS köprüsünü seçin. Yazdırma köprüsü Yazıcılar sayfasından seçilir.') : translate('Şubede başka terminal yok.')}
          slotProps={{ htmlInput: { 'aria-label': translate('{name} köprü terminali', { name: t.name }) } }}
          sx={{ minWidth: 0, flex: 1 }}
        >
          <MenuItem value="">{translate('Köprü yok')}</MenuItem>
          {bridges.map((b) => (
            <MenuItem key={b.id} value={b.id}>
              {b.name}
            </MenuItem>
          ))}
        </TextField>
        <Box sx={{ flexShrink: 0 }}>
          <Button size="small" variant="outlined" onClick={onTune} aria-label={translate('{name}: bu terminale özel ayarlar', { name: t.name })}>
            {translate('Özel ayarlar')}{own ? ` (${own})` : ''}
          </Button>
        </Box>
      </Stack>
      <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
        {translate('Geçerli:')}{' '}{PREVIEW_KEYS.map((k) => `${SHORT_LABEL[k] ? translate(SHORT_LABEL[k]) : k} ${valueText(k, eff[k]).toLocaleLowerCase('tr')}`).join(' · ')}
      </Typography>
      <TerminalSummary terminal={t} settings={settings} profile={profile} />
    </Box>
  );
}

const SHORT_LABEL: Partial<Record<keyof ReturnType<typeof terminalEffective>, string>> = {
  startPage: tx('açılış'),
  afterOrder: tx('kaydet sonrası'),
  autoLockSec: tx('kilit'),
  tableSales: tx('masalı satış'),
  quickSales: tx('hızlı satış'),
};

function TerminalSettingsDialog({ terminal: t, settings, onClose }: { terminal: PosTerminal; settings: PosSettingsAdmin; onClose(): void }) {
  const profile = profileOf(t, settings);
  const tips = useTipDraft();
  const plan = usePosFloorPlan(settings.keys?.some(key => key === 'startAreaId' || key === 'areaIds') ? t.branchId : undefined);
  const [layer, setLayer] = useState<Layer>(t.settings ?? {});
  const save = useAccountMutation((api, body: { settings: Layer | null }) => api.patch<PosTerminal>(`/pos/terminals/${t.id}`, body), POS_SETTINGS_INVALIDATE);
  const inherited = effectiveOf(settings.defaults, settings.settings, profile?.settings);
  const problem = layer.colorRules ? colorRulesProblem(layer.colorRules) : null;
  const unchanged = sameLayer(layer, t.settings ?? {});
  function update(next: Layer) {
    const ids = next.areaIds ?? inherited.areaIds ?? [];
    const start = next.startAreaId ?? inherited.startAreaId;
    // Bölüm kısıtı değişince gizlenen açılış bölümünü kaydetme.
    if (next.areaIds !== layer.areaIds && ids.length && start && !ids.includes(start) && settings.keys.includes('startAreaId')) {
      next = setKey(next, 'startAreaId', '', inherited);
    }
    setLayer(next);
  }
  return (
    <Dialog open onClose={save.isPending ? undefined : onClose} maxWidth="md" fullWidth scroll="paper" aria-labelledby="pos-term-settings">
      <DialogTitle id="pos-term-settings" sx={{ overflowWrap: 'anywhere' }}>{translate('{terminal}: bu terminale özel ayarlar', { terminal: t.name })}</DialogTitle>
      <DialogContent dividers>
        <DialogContentText sx={{ mb: 2 }}>
          {profile ? translate('Bu terminal "{name}" profilini kullanıyor. ', { name: profile.name }) : translate('Bu terminalin profili yok; işletme ayarlarını kullanıyor. ')}
          {translate('Burada yalnız bu terminalde farklı olmasını istediğiniz ayarları değiştirin.')}
        </DialogContentText>
        <SettingsEditor terminalPlan={plan.data && plan.data.branch.id !== t.branchId ? undefined : plan} tips={tips} terminalRole={profile?.role ?? t.role ?? 'CASHIER'} layer={layer} inherited={inherited} parent={profile ? 'profile' : 'business'} keys={settings.keys} onChange={update} disabled={save.isPending} />
        <Box sx={{ mt: 2 }}>
          <ErrorAlert error={save.error} />
        </Box>
      </DialogContent>
      <DialogActions sx={{ flexWrap: 'wrap' }}>
        <Typography sx={{ flex: 1, fontSize: 13, color: 'text.secondary', px: 1 }}>{overrideCount(layer) ? translate('{overrideCount} ayar bu terminale özel', { overrideCount: overrideCount(layer) }) : translate('Özel ayar yok')}</Typography>
        <Button onClick={onClose} disabled={save.isPending}>{translate('Vazgeç')}</Button>
        <Button variant="contained" disabled={unchanged || !!problem || !!tips.problem || save.isPending} onClick={() => save.mutate({ settings: overrideCount(layer) ? layer : null }, { onSuccess: onClose })}>
          {translate('Kaydet')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

// ---- Personel PIN'leri ----

function pinState(p: PosStaffRow) {
  if (p.qrOnly) return <StatusBadge status="ahead" label={translate('Yalnız QR ile giriş')} />;
  if (p.locked) return <StatusBadge status="critical" label={p.lockedUntil ? translate('Kilitli ({tarih} zamanına kadar)', { tarih: fmtDateTime(p.lockedUntil) }) : translate('Kilitli')} />;
  return p.hasPin ? <StatusBadge status="ahead" label={translate('PIN var')} /> : <StatusBadge status="behind" label={translate('PIN yok')} />;
}

function StaffPins({ branchId, branchName, narrow }: { branchId: string; branchName: string; narrow: boolean }) {
  const staff = usePosStaff(branchId);
  const [setting, setSetting] = useState<PosStaffRow | null>(null);
  const [clearing, setClearing] = useState<PosStaffRow | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const setPin = useAccountMutation((api, v: { id: string; pin: string }) => api.put(`/pos/staff/${v.id}/pin`, { pin: v.pin }), POS_STAFF_INVALIDATE);
  const clear = useAccountMutation((api, id: string) => api.delete(`/pos/staff/${id}/pin`), POS_STAFF_INVALIDATE);
  const rows = staff.data ?? [];
  const meta = (p: PosStaffRow) =>
    [p.pinSetAt && (p.setByName ? translate('PIN {tarih}, {kisi}', { tarih: fmtDateTime(p.pinSetAt), kisi: p.setByName }) : translate('PIN {tarih}', { tarih: fmtDateTime(p.pinSetAt) })), p.lastUsedAt ? translate('son kullanım {tarih}', { tarih: fmtDateTime(p.lastUsedAt) }) : p.hasPin ? translate('henüz kullanılmadı') : null]
      .filter(Boolean)
      .join(' · ');
  const actions = (p: PosStaffRow) => (
    <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap justifyContent={narrow ? 'flex-start' : 'flex-end'}>
      {p.canManage !== false && <QrOnlyButton key={p.membershipId} membershipId={p.membershipId} name={p.name} enabled={p.qrOnly} />}
      {p.canManage !== false && !p.qrOnly && <Button size="small" onClick={() => { setPin.reset(); setSetting(p); }} aria-label={(p.hasPin ? translate('{ad} için PIN\'i yenile', { ad: p.name }) : translate('{ad} için PIN belirle', { ad: p.name }))}>
        {p.hasPin ? translate("PIN'i yenile") : translate('PIN belirle')}
      </Button>}
      {p.canManage !== false && !p.qrOnly && p.hasPin && (
        <Button size="small" color="error" onClick={() => setClearing(p)} aria-label={translate('{name} PIN\'ini kaldır', { name: p.name })}>
          {translate('PIN\'i kaldır')}
        </Button>
      )}
    </Stack>
  );
  return (
    <SectionCard title={translate('Personel PIN\'leri')} subtitle={translate('{branchName} şubesinde satış ekranı yetkisi olan kişiler. Herkes kendi PIN\'ini panelde "PIN\'im" sayfasından da belirleyebilir.', { branchName })}>
      <ErrorAlert error={staff.error} />
      {done && (
        <Alert severity="success" sx={{ mb: 2 }} onClose={() => setDone(null)}>
          {done}
        </Alert>
      )}
      {staff.isPending ? (
        <Loading rows={2} />
      ) : rows.length === 0 ? (
        <EmptyState title={translate('Satış yapabilen kişi yok')} text={translate('Rollerde "Satış ekranında satış yap" iznini bu şube için verin; kişiler burada listelenir.')} />
      ) : narrow ? (
        <Stack spacing={1} component="ul" aria-label={translate('Personel PIN\'leri')} sx={{ listStyle: 'none', p: 0, m: 0 }}>
          {rows.map((p) => (
            <Card key={p.membershipId} component="li" variant="outlined" sx={{ p: 1.5 }} aria-label={p.name}>
              <Stack direction="row" spacing={1} alignItems="center" justifyContent="space-between">
                <Typography fontWeight={600}>{p.name}</Typography>
                {pinState(p)}
              </Stack>
              <Typography variant="body2" color="text.secondary">
                {meta(p) || translate('PIN belirlenmedi')}
              </Typography>
              {p.locked && (
                <Typography variant="body2" color="text.secondary">
                  {translate('PIN\'i yenileyince kilit açılır.')}
                </Typography>
              )}
              {actions(p)}
            </Card>
          ))}
        </Stack>
      ) : (
        <TableContainer>
          <Table size="small" aria-label={translate('Personel PIN\'leri')}>
            <TableHead>
              <TableRow>
                <TableCell>{translate('Kişi')}</TableCell>
                <TableCell>{translate('Durum')}</TableCell>
                <TableCell>{translate('Ayrıntı')}</TableCell>
                <TableCell align="right">{translate('İşlemler|eylem')}</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {rows.map((p) => (
                <TableRow key={p.membershipId}>
                  <TableCell sx={{ fontWeight: 600 }}>{p.name}</TableCell>
                  <TableCell>
                    {pinState(p)}
                    {p.locked && (
                      <Typography variant="caption" color="text.secondary" component="div" sx={{ mt: 0.5 }}>
                        {translate('PIN\'i yenileyince kilit açılır.')}
                      </Typography>
                    )}
                  </TableCell>
                  <TableCell sx={{ color: 'text.secondary' }}>{meta(p) || '—'}</TableCell>
                  <TableCell align="right">{actions(p)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      )}
      {setting && (
        <PinDialog
          title={`${setting.name}: ${setting.hasPin ? translate('PIN\'i yenile') : translate('PIN belirle')}`}
          intro={
            setting.locked
              ? translate('Bu kişinin PIN\'i çok fazla hatalı deneme yüzünden kilitli. Yeni PIN kaydedilince kilit açılır.')
              : translate('Yeni PIN\'i kişiye kendiniz iletin. PIN değişince kişinin terminallerdeki açık oturumları kapanır.')
          }
          busy={setPin.isPending}
          error={setPin.error}
          onClose={() => setSetting(null)}
          onSubmit={(pin) =>
            setPin.mutate(
              { id: setting.membershipId, pin },
              {
                onSuccess: () => {
                  setDone(translate('{name} için PIN kaydedildi.', { name: setting.name }));
                  setSetting(null);
                },
              },
            )
          }
        />
      )}
      <ConfirmDialog
        open={!!clearing}
        title={translate('PIN\'i kaldır')}
        text={clearing ? translate('{name} kişisinin PIN\'i kaldırılsın mı? Yeni PIN belirlenene kadar terminalde satış yapamaz.', { name: clearing.name }) : ''}
        confirmLabel={translate('PIN\'i kaldır')}
        danger
        busy={clear.isPending}
        error={clear.error}
        onClose={() => setClearing(null)}
        onConfirm={() => clearing && clear.mutate(clearing.membershipId, { onSuccess: () => setClearing(null) })}
      />
    </SectionCard>
  );
}
