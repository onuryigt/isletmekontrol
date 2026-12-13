/**
 * Satış ekranı terminalleri ve personel PIN'leri (POS-1). Terminal, şubedeki
 * tablet ya da bilgisayardır: /satis adresinde eşleme koduyla bir kez
 * bağlanır ya da paneldeki bu tarayıcı doğrudan terminal yapılır. Personel
 * terminalde kendi PIN'iyle satış yapar.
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
import { fmtDateTime } from '../../../lib/format';
import type { PosPairHereResponse, PosPairingResponse, PosStaffRow, PosTerminal, TerminalStatus } from '../../../lib/pos';
import { countdownText, POS_PATHS, POS_STAFF_INVALIDATE, POS_TERMINALS_INVALIDATE, saveTerminalToken, usePosStaff, usePosTerminals } from '../../../lib/posPanel';
import { useAccountMutation } from '../../../lib/queries';
import { BranchPicker, NoUnits, PinDialog, useNarrow, usePosBranch } from './common';

const STATUS: Record<TerminalStatus, { label: string; status: 'ahead' | 'behind' | 'locked' | 'critical' }> = {
  PAIRED: { label: 'Eşleşti', status: 'ahead' },
  PAIRING: { label: 'Kod bekliyor', status: 'behind' },
  NOT_PAIRED: { label: 'Eşleşmedi', status: 'locked' },
  REVOKED: { label: 'Kaldırıldı', status: 'critical' },
};

/** Satış ekranının adresi: tablette bu sayfa açılır, kod bir kez girilir. */
export function posScreenAddress(origin = typeof window !== 'undefined' ? window.location.origin : '') {
  return `${origin}${POS_PATHS.screen}`;
}

export function PosTerminalsPage() {
  const { units, branch, setBranchId } = usePosBranch();
  const terminals = usePosTerminals(branch?.id);
  const navigate = useNavigate();
  const [creating, setCreating] = useState<'code' | 'here' | null>(null);
  const [pairing, setPairing] = useState<PosPairingResponse | null>(null);
  const [renaming, setRenaming] = useState<PosTerminal | null>(null);
  const [revoking, setRevoking] = useState<PosTerminal | null>(null);
  const [storageFailed, setStorageFailed] = useState(false);
  const newCode = useAccountMutation((api, id: string) => api.post<PosPairingResponse>(`/pos/terminals/${id}/pairing-code`, {}), POS_TERMINALS_INVALIDATE);
  const revoke = useAccountMutation((api, id: string) => api.delete(`/pos/terminals/${id}`), POS_TERMINALS_INVALIDATE);
  const narrow = useNarrow();

  if (units.query.isPending) return <Loading />;
  if (units.query.isError) return <ErrorAlert error={units.query.error} />;

  const list = (terminals.data ?? []).filter((t) => !branch || t.branchId === branch.id);

  return (
    <>
      <PageHeader
        title="Terminaller ve PIN'ler"
        subtitle="Satış ekranının açık olduğu tablet ya da bilgisayarlar ve personelin terminalde kullandığı PIN'ler."
        action={
          branch && (
            <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
              <Button variant="outlined" onClick={() => setCreating('here')}>
                Bu cihazı terminal yap
              </Button>
              <Button variant="contained" startIcon={<AddIcon />} onClick={() => setCreating('code')}>
                Terminal ekle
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
          </Stack>
          {storageFailed && (
            <Alert severity="warning" sx={{ mb: 2 }}>
              Tarayıcı cihaz anahtarını saklamaya izin vermedi (gizli pencere ya da site verisi kapalı olabilir). Terminal oluştu; bu cihazda {posScreenAddress()} adresini normal pencerede açıp "Yeni kod" ile eşleyin.
            </Alert>
          )}
          <ErrorAlert error={terminals.error ?? newCode.error} />
          <SectionCard title="Terminaller" subtitle={`${branch.name} şubesi`}>
            {terminals.isPending ? (
              <Loading rows={2} />
            ) : list.length === 0 ? (
              <EmptyState title="Bu şubede terminal yok" text={`Tablette ${posScreenAddress()} adresini açın ve "Terminal ekle" ile alacağınız kodu girin. Bu bilgisayarda satış yapacaksanız "Bu cihazı terminal yap" yeter.`} />
            ) : (
              <Stack spacing={1.5} component="ul" aria-label="Terminaller" sx={{ listStyle: 'none', p: 0, m: 0 }}>
                {list.map((t) => (
                  <Card key={t.id} component="li" variant="outlined" aria-label={`Terminal ${t.name}`} sx={{ p: 1.5 }}>
                    <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} justifyContent="space-between" alignItems={{ sm: 'center' }}>
                      <Box>
                        <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
                          <Typography fontWeight={700}>{t.name}</Typography>
                          <StatusBadge status={STATUS[t.status].status} label={STATUS[t.status].label} />
                        </Stack>
                        <Typography variant="body2" color="text.secondary">
                          {t.status === 'PAIRED' && (t.lastSeenAt ? `Son görülme: ${fmtDateTime(t.lastSeenAt)}` : t.pairedAt ? `Eşleşme: ${fmtDateTime(t.pairedAt)}` : 'Eşleşti')}
                          {t.status === 'PAIRING' && t.pairingExpiresAt && `Kod ${fmtDateTime(t.pairingExpiresAt)} zamanına kadar geçerli.`}
                          {t.status === 'NOT_PAIRED' && 'Cihazı eşlemek için yeni kod alın.'}
                          {t.lastStaffName ? ` · Son kasiyer: ${t.lastStaffName}` : ''}
                        </Typography>
                      </Box>
                      <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap>
                        <Button size="small" onClick={() => setRenaming(t)} aria-label={`${t.name} adını değiştir`}>
                          Adını değiştir
                        </Button>
                        <Button size="small" disabled={newCode.isPending} onClick={() => newCode.mutate(t.id, { onSuccess: setPairing })} aria-label={`${t.name} için yeni kod`}>
                          {t.status === 'PAIRED' ? 'Cihazı değiştir' : 'Yeni kod'}
                        </Button>
                        <Button size="small" color="error" onClick={() => setRevoking(t)} aria-label={`${t.name} terminalini kaldır`}>
                          Kaldır
                        </Button>
                      </Stack>
                    </Stack>
                  </Card>
                ))}
              </Stack>
            )}
          </SectionCard>
          <Box sx={{ mt: 3 }}>
            <StaffPins branchId={branch.id} branchName={branch.name} narrow={narrow} />
          </Box>
        </>
      )}
      {creating && branch && (
        <CreateDialog
          mode={creating}
          branchId={branch.id}
          branchName={branch.name}
          onClose={() => setCreating(null)}
          onPairing={(p) => {
            setCreating(null);
            setPairing(p);
          }}
          onPairedHere={(r) => {
            setCreating(null);
            if (saveTerminalToken(r.deviceToken)) navigate(POS_PATHS.screen);
            else setStorageFailed(true);
          }}
        />
      )}
      {pairing && <PairingDialog pairing={pairing} onClose={() => setPairing(null)} />}
      {renaming && <RenameDialog terminal={renaming} onClose={() => setRenaming(null)} />}
      <ConfirmDialog
        open={!!revoking}
        title="Terminali kaldır"
        text={revoking ? `${revoking.name} kaldırılsın mı? Cihaz hemen satış yapamaz; açık oturumlar düşer. Geçmiş satışlar silinmez.` : ''}
        confirmLabel="Kaldır"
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
  onClose(): void;
  onPairing(p: PosPairingResponse): void;
  onPairedHere(r: PosPairHereResponse): void;
}) {
  const [name, setName] = useState(props.mode === 'here' ? 'Kasa bilgisayarı' : 'Kasa tableti');
  const create = useAccountMutation((api, body: object) => api.post<PosPairingResponse>('/pos/terminals', body), POS_TERMINALS_INVALIDATE);
  const here = useAccountMutation((api, body: object) => api.post<PosPairHereResponse>('/pos/terminals/pair-here', body), POS_TERMINALS_INVALIDATE);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const body = { branchId: props.branchId, name: name.trim() };
    if (props.mode === 'here') here.mutate(body, { onSuccess: props.onPairedHere });
    else create.mutate(body, { onSuccess: props.onPairing });
  };
  const busy = create.isPending || here.isPending;
  return (
    <Dialog open onClose={props.onClose} maxWidth="xs" fullWidth aria-labelledby="pos-term-create">
      <form onSubmit={submit} noValidate>
        <DialogTitle id="pos-term-create">{props.mode === 'here' ? 'Bu cihazı terminal yap' : 'Terminal ekle'}</DialogTitle>
        <DialogContent>
          <DialogContentText sx={{ mb: 2 }}>
            {props.mode === 'here'
              ? `Bu tarayıcı ${props.branchName} şubesinin satış terminali olur ve satış ekranı açılır. Personel burada kendi PIN'iyle satış yapar.`
              : `${props.branchName} şubesine terminal eklenir; tablette girilecek eşleme kodu verilir.`}
          </DialogContentText>
          <TextField fullWidth autoFocus label="Terminal adı" value={name} onChange={(e) => setName(e.target.value)} required helperText="Örn. Bar kasası, Bahçe tableti" slotProps={{ htmlInput: { maxLength: 60 } }} />
          <Box sx={{ mt: 2 }}>
            <ErrorAlert error={create.error ?? here.error} />
          </Box>
        </DialogContent>
        <DialogActions>
          <Button onClick={props.onClose}>Vazgeç</Button>
          <Button type="submit" variant="contained" disabled={busy || !name.trim()}>
            {props.mode === 'here' ? 'Terminal yap ve satış ekranını aç' : 'Ekle ve kod al'}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}

function PairingDialog({ pairing, onClose }: { pairing: PosPairingResponse; onClose(): void }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const left = countdownText(pairing.pairingExpiresAt, now);
  const expired = new Date(pairing.pairingExpiresAt).getTime() <= now;
  return (
    <Dialog open onClose={onClose} maxWidth="xs" fullWidth aria-labelledby="pos-pair-title">
      <DialogTitle id="pos-pair-title">Eşleme kodu</DialogTitle>
      <DialogContent>
        <Typography>
          {pairing.terminal.name} ({pairing.terminal.branchName}) için tablette <strong>{posScreenAddress()}</strong> adresini açın ve bu kodu girin:
        </Typography>
        <Typography aria-label="Eşleme kodu" sx={{ fontFamily: 'monospace', fontSize: { xs: 34, sm: 44 }, fontWeight: 700, letterSpacing: 4, textAlign: 'center', my: 3 }}>
          {pairing.pairingCode}
        </Typography>
        <Typography role="timer" aria-live="off" sx={{ textAlign: 'center', fontVariantNumeric: 'tabular-nums', color: expired ? 'error.main' : 'text.secondary' }}>
          {expired ? 'Kodun süresi doldu. Yeni kod alın.' : `Kalan süre ${left}`}
        </Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mt: 2 }}>
          Kod bir kez kullanılır. Bu pencereyi kapatınca kod bir daha gösterilmez; gerekirse terminal satırından yeni kod alırsınız.
        </Typography>
      </DialogContent>
      <DialogActions>
        <Button variant="contained" onClick={onClose}>
          Tamam
        </Button>
      </DialogActions>
    </Dialog>
  );
}

function RenameDialog({ terminal, onClose }: { terminal: PosTerminal; onClose(): void }) {
  const [name, setName] = useState(terminal.name);
  const save = useAccountMutation((api, body: object) => api.patch(`/pos/terminals/${terminal.id}`, body), POS_TERMINALS_INVALIDATE);
  return (
    <Dialog open onClose={onClose} maxWidth="xs" fullWidth aria-labelledby="pos-term-rename">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate({ name: name.trim() }, { onSuccess: onClose });
        }}
        noValidate
      >
        <DialogTitle id="pos-term-rename">Terminal adı</DialogTitle>
        <DialogContent>
          <ErrorAlert error={save.error} />
          <TextField autoFocus fullWidth label="Ad" value={name} onChange={(e) => setName(e.target.value)} slotProps={{ htmlInput: { maxLength: 60 } }} sx={{ mt: 1 }} />
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose}>Vazgeç</Button>
          <Button type="submit" variant="contained" disabled={save.isPending || !name.trim()}>
            Kaydet
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}

// ---- Personel PIN'leri ----

function pinState(p: PosStaffRow) {
  if (p.locked) return <StatusBadge status="critical" label={p.lockedUntil ? `Kilitli (${fmtDateTime(p.lockedUntil)} zamanına kadar)` : 'Kilitli'} />;
  return p.hasPin ? <StatusBadge status="ahead" label="PIN var" /> : <StatusBadge status="behind" label="PIN yok" />;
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
    [p.pinSetAt && `PIN ${fmtDateTime(p.pinSetAt)}${p.setByName ? `, ${p.setByName}` : ''}`, p.lastUsedAt ? `son kullanım ${fmtDateTime(p.lastUsedAt)}` : p.hasPin ? 'henüz kullanılmadı' : null]
      .filter(Boolean)
      .join(' · ');
  const actions = (p: PosStaffRow) => (
    <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap justifyContent={narrow ? 'flex-start' : 'flex-end'}>
      <Button size="small" onClick={() => { setPin.reset(); setSetting(p); }} aria-label={`${p.name} için ${p.hasPin ? "PIN'i yenile" : 'PIN belirle'}`}>
        {p.hasPin ? "PIN'i yenile" : 'PIN belirle'}
      </Button>
      {p.hasPin && (
        <Button size="small" color="error" onClick={() => setClearing(p)} aria-label={`${p.name} PIN'ini kaldır`}>
          PIN'i kaldır
        </Button>
      )}
    </Stack>
  );
  return (
    <SectionCard title="Personel PIN'leri" subtitle={`${branchName} şubesinde satış ekranı yetkisi olan kişiler. Herkes kendi PIN'ini panelde "PIN'im" sayfasından da belirleyebilir.`}>
      <ErrorAlert error={staff.error} />
      {done && (
        <Alert severity="success" sx={{ mb: 2 }} onClose={() => setDone(null)}>
          {done}
        </Alert>
      )}
      {staff.isPending ? (
        <Loading rows={2} />
      ) : rows.length === 0 ? (
        <EmptyState title="Satış yapabilen kişi yok" text={'Rollerde "Satış ekranında satış yap" iznini bu şube için verin; kişiler burada listelenir.'} />
      ) : narrow ? (
        <Stack spacing={1} component="ul" aria-label="Personel PIN'leri" sx={{ listStyle: 'none', p: 0, m: 0 }}>
          {rows.map((p) => (
            <Card key={p.membershipId} component="li" variant="outlined" sx={{ p: 1.5 }} aria-label={p.name}>
              <Stack direction="row" spacing={1} alignItems="center" justifyContent="space-between">
                <Typography fontWeight={600}>{p.name}</Typography>
                {pinState(p)}
              </Stack>
              <Typography variant="body2" color="text.secondary">
                {meta(p) || 'PIN belirlenmedi'}
              </Typography>
              {p.locked && (
                <Typography variant="body2" color="text.secondary">
                  PIN'i yenileyince kilit açılır.
                </Typography>
              )}
              {actions(p)}
            </Card>
          ))}
        </Stack>
      ) : (
        <TableContainer>
          <Table size="small" aria-label="Personel PIN'leri">
            <TableHead>
              <TableRow>
                <TableCell>Kişi</TableCell>
                <TableCell>Durum</TableCell>
                <TableCell>Ayrıntı</TableCell>
                <TableCell align="right">İşlemler</TableCell>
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
                        PIN'i yenileyince kilit açılır.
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
          title={`${setting.name}: ${setting.hasPin ? "PIN'i yenile" : 'PIN belirle'}`}
          intro={
            setting.locked
              ? "Bu kişinin PIN'i çok fazla hatalı deneme yüzünden kilitli. Yeni PIN kaydedilince kilit açılır."
              : "Yeni PIN'i kişiye kendiniz iletin. PIN değişince kişinin terminallerdeki açık oturumları kapanır."
          }
          busy={setPin.isPending}
          error={setPin.error}
          onClose={() => setSetting(null)}
          onSubmit={(pin) =>
            setPin.mutate(
              { id: setting.membershipId, pin },
              {
                onSuccess: () => {
                  setDone(`${setting.name} için PIN kaydedildi.`);
                  setSetting(null);
                },
              },
            )
          }
        />
      )}
      <ConfirmDialog
        open={!!clearing}
        title="PIN'i kaldır"
        text={clearing ? `${clearing.name} kişisinin PIN'i kaldırılsın mı? Yeni PIN belirlenene kadar terminalde satış yapamaz.` : ''}
        confirmLabel="PIN'i kaldır"
        danger
        busy={clear.isPending}
        error={clear.error}
        onClose={() => setClearing(null)}
        onConfirm={() => clearing && clear.mutate(clearing.membershipId, { onSuccess: () => setClearing(null) })}
      />
    </SectionCard>
  );
}
