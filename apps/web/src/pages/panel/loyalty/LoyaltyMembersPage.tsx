/**
 * Sadakat üyeleri (55. aşama): arama, sıralama, arşiv; üye ayrıntısında
 * bakiye, son hareketler, puan verme ve ödül, bakiye düzeltme, arşivleme ve
 * silme (silmede kişisel bilgiler silinir, hareketler tutarlarıyla kalır).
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
  DialogTitle,
  Divider,
  FormControlLabel,
  Grid,
  MenuItem,
  Stack,
  Switch,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Typography,
} from '@mui/material';
import { useState } from 'react';
import { Link as RouterLink, useSearchParams } from 'react-router-dom';

import { ConfirmDialog, EmptyState, ErrorAlert, Loading, PageHeader } from '../../../components/common';
import { StatTile, StatusBadge } from '../../../components/ui';
import { fmtDate, fmtDateTime } from '../../../lib/format';
import { partyPath } from '../../../lib/ledger';
import { balanceLabel, LOYALTY_INVALIDATE, LOYALTY_PATHS, type LoyaltyMember, type MemberDetail, pointsLabel, TX_KIND_LABEL, useLoyaltyMember, useLoyaltyMembers } from '../../../lib/loyalty';
import { moduleOn } from '../../../lib/modules';
import { canAny } from '../../../lib/permissions';
import { useAccountMutation } from '../../../lib/queries';
import { useAccess } from '../../../lib/session';
import { NUM, PartySelect } from '../finance/ledgerCommon';
import { BalanceView, MemberCreateDialog, OperatePanel, UnitSelects, useLoyaltyUnits } from './common';

const UUID = /^[0-9a-f-]{36}$/i;

function EditMemberDialog({ member, onClose }: { member: MemberDetail; onClose(): void }) {
  const { data: access } = useAccess();
  const financeOn = moduleOn(access, 'FINANCE') && canAny(access, ['FINANCE_VIEW', 'INVOICE_CREATE', 'INVOICE_APPROVE', 'INVOICE_DELETE']);
  const [name, setName] = useState(member.name);
  const [phone, setPhone] = useState(member.phone ?? '');
  const [note, setNote] = useState(member.note ?? '');
  const [partyId, setPartyId] = useState<string | null>(member.partyId);
  const save = useAccountMutation((api, body: object) => api.patch(`/loyalty/members/${member.id}`, body), LOYALTY_INVALIDATE);
  const submit = () =>
    save.mutate(
      {
        name: name.trim(),
        ...(phone.trim() !== (member.phone ?? '') ? { phone: phone.trim() || null } : {}),
        note: note.trim() || null,
        ...(financeOn ? { partyId } : {}),
      },
      { onSuccess: onClose },
    );
  return (
    <Dialog open onClose={onClose} maxWidth="xs" fullWidth aria-labelledby="member-edit-title">
      <DialogTitle id="member-edit-title">Üyeyi düzenle</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <TextField size="small" label="Ad soyad" value={name} onChange={(e) => setName(e.target.value)} required slotProps={{ htmlInput: { maxLength: 120 } }} />
          <TextField size="small" label="Cep telefonu" value={phone} onChange={(e) => setPhone(e.target.value)} helperText="Silerseniz SMS ile ödül kodu gönderilemez." slotProps={{ htmlInput: { maxLength: 30, inputMode: 'tel' } }} />
          {financeOn && <PartySelect businessId={member.businessId} role="CUSTOMER" value={partyId} fallbackName={member.partyName} onChange={(p) => setPartyId(p?.id ?? null)} label="Müşteri cari kartı (isteğe bağlı)" />}
          <TextField size="small" label="Not" value={note} onChange={(e) => setNote(e.target.value)} multiline minRows={2} slotProps={{ htmlInput: { maxLength: 500 } }} />
          <ErrorAlert error={save.error} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Vazgeç</Button>
        <Button variant="contained" onClick={submit} disabled={save.isPending || !name.trim()}>
          Kaydet
        </Button>
      </DialogActions>
    </Dialog>
  );
}

function AdjustDialog({ member, onClose }: { member: MemberDetail; onClose(): void }) {
  const points = member.program.type === 'POINTS';
  const [value, setValue] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const adjust = useAccountMutation((api, body: object) => api.post(`/loyalty/members/${member.id}/adjust`, body), LOYALTY_INVALIDATE);
  const submit = () => {
    const t = value.trim().replace(',', '.');
    if (!/^-?\d+(\.\d{1,2})?$/.test(t) || Number(t) === 0) return setError(points ? 'Eklenecek ya da düşülecek puanı TL olarak yazın (eksi: düşer).' : 'Eklenecek ya da düşülecek damga sayısını yazın (eksi: düşer).');
    if (!points && !/^-?\d+$/.test(t)) return setError('Damga sayısı tam sayı olmalı.');
    if (note.trim().length < 3) return setError('Düzeltmenin nedenini yazın.');
    setError(null);
    adjust.mutate({ points: points ? Math.round(Number(t) * 100) : Number(t), note: note.trim() }, { onSuccess: onClose });
  };
  return (
    <Dialog open onClose={onClose} maxWidth="xs" fullWidth aria-labelledby="adjust-title">
      <DialogTitle id="adjust-title">Bakiyeyi düzelt</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <Typography variant="body2">Şu anki bakiye: {balanceLabel(member.program.type, member.balance)}</Typography>
          <TextField size="small" label={points ? 'Puan (TL, eksi düşer)' : 'Damga (eksi düşer)'} value={value} onChange={(e) => setValue(e.target.value)} slotProps={{ htmlInput: { inputMode: 'decimal', maxLength: 14 } }} />
          <TextField size="small" label="Neden" value={note} onChange={(e) => setNote(e.target.value)} required slotProps={{ htmlInput: { maxLength: 200 } }} />
          {error && <Alert severity="error">{error}</Alert>}
          <ErrorAlert error={adjust.error} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Vazgeç</Button>
        <Button variant="contained" onClick={submit} disabled={adjust.isPending}>
          Düzeltmeyi kaydet
        </Button>
      </DialogActions>
    </Dialog>
  );
}

function MemberDialog({ id, branchId, smsEnabled, onClose }: { id: string; branchId: string | undefined; smsEnabled: boolean; onClose(): void }) {
  const q = useLoyaltyMember(id);
  const m = q.data;
  const [dialog, setDialog] = useState<'edit' | 'adjust' | 'delete' | null>(null);
  const archive = useAccountMutation((api, v: boolean) => api.post(`/loyalty/members/${id}/${v ? 'archive' : 'restore'}`, {}), LOYALTY_INVALIDATE);
  const remove = useAccountMutation((api) => api.delete(`/loyalty/members/${id}`), LOYALTY_INVALIDATE);
  const canEdit = !!m?.program.canEdit;
  return (
    <Dialog open onClose={onClose} maxWidth="md" fullWidth aria-labelledby="member-title">
      <DialogTitle id="member-title">{m ? m.name : 'Üye'}</DialogTitle>
      <DialogContent>
        {q.isPending && <Loading />}
        <ErrorAlert error={q.error ?? archive.error} />
        {m && (
          <Stack spacing={2}>
            <Typography variant="body2" color="text.secondary">
              Kart kodu {m.code} · {m.phone ?? 'telefon yok'} · rıza {fmtDate(m.consentAt.slice(0, 10))}
              {m.partyId && (
                <>
                  {' · '}
                  <RouterLink to={partyPath(m.partyId, 'sadakat')}>{m.partyName ?? 'cari kart'}</RouterLink>
                </>
              )}
            </Typography>
            {m.archivedAt && <Alert severity="info">Üye arşivde. Geri alınca puan verilebilir.</Alert>}
            <Grid container spacing={2}>
              <Grid size={{ xs: 6, md: 3 }}>
                <StatTile label="Bakiye" value={balanceLabel(m.program.type, m.balance)} note={m.expiresAt ? `${fmtDate(m.expiresAt.slice(0, 10))} tarihinde düşer` : undefined} />
              </Grid>
              <Grid size={{ xs: 6, md: 3 }}>
                <StatTile label="Ziyaret" value={String(m.visitCount)} note={m.lastVisitAt ? `son ${fmtDate(m.lastVisitAt.slice(0, 10))}` : undefined} />
              </Grid>
              <Grid size={{ xs: 6, md: 3 }}>
                <StatTile label="Kazanılan" value={pointsLabel(m.program.type, m.earnedTotal).replace('+', '')} />
              </Grid>
              <Grid size={{ xs: 6, md: 3 }}>
                <StatTile label="Kullanılan" value={pointsLabel(m.program.type, m.redeemedTotal).replace('+', '')} />
              </Grid>
            </Grid>
            <BalanceView program={m.program} member={m} />
            {!m.archivedAt && branchId && (
              <Card variant="outlined" sx={{ p: 2 }}>
                <OperatePanel member={m} program={m.program} branchId={branchId} smsEnabled={smsEnabled} />
              </Card>
            )}
            <Divider />
            <Typography variant="subtitle2">Son hareketler</Typography>
            {m.transactions.length === 0 ? (
              <Typography variant="body2" color="text.secondary">
                Henüz hareket yok.
              </Typography>
            ) : (
              <TableContainer>
                <Table size="small" aria-label="Üye hareketleri">
                  <TableHead>
                    <TableRow>
                      <TableCell>Zaman</TableCell>
                      <TableCell>İşlem</TableCell>
                      <TableCell align="right">Puan</TableCell>
                      <TableCell sx={{ display: { xs: 'none', sm: 'table-cell' } }}>Şube</TableCell>
                      <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>Not</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {m.transactions.map((t) => (
                      <TableRow key={t.id}>
                        <TableCell sx={{ whiteSpace: 'nowrap' }}>{fmtDateTime(t.createdAt)}</TableCell>
                        <TableCell>
                          {TX_KIND_LABEL[t.kind]}
                          {t.fromSale ? ' (satıştan)' : ''}
                          {t.reversed && (
                            <Box component="span" sx={{ ml: 1 }}>
                              <StatusBadge status="info" label="Geri alındı" />
                            </Box>
                          )}
                        </TableCell>
                        <TableCell align="right" sx={NUM}>
                          {pointsLabel(m.program.type, t.points)}
                        </TableCell>
                        <TableCell sx={{ display: { xs: 'none', sm: 'table-cell' } }}>{t.branchName ?? '–'}</TableCell>
                        <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>{t.note ?? ''}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </TableContainer>
            )}
          </Stack>
        )}
      </DialogContent>
      <DialogActions>
        {m && canEdit && (
          <>
            <Button color="error" onClick={() => setDialog('delete')}>
              Üyeyi sil
            </Button>
            <Button onClick={() => archive.mutate(!m.archivedAt)} disabled={archive.isPending}>
              {m.archivedAt ? 'Arşivden çıkar' : 'Arşivle'}
            </Button>
            {m.program.type !== 'DISCOUNT' && <Button onClick={() => setDialog('adjust')}>Bakiyeyi düzelt</Button>}
            <Button onClick={() => setDialog('edit')}>Düzenle</Button>
          </>
        )}
        <Button onClick={onClose}>Kapat</Button>
      </DialogActions>
      {m && dialog === 'edit' && <EditMemberDialog member={m} onClose={() => setDialog(null)} />}
      {m && dialog === 'adjust' && <AdjustDialog member={m} onClose={() => setDialog(null)} />}
      <ConfirmDialog
        open={dialog === 'delete'}
        title="Üye silinsin mi?"
        text="Üyenin adı, telefonu, notu ve cari bağlantısı kalıcı olarak silinir; bakiyesi kullanılamaz. Raporlar bozulmasın diye hareketler tutarlarıyla, isimsiz kalır. Bu işlem geri alınamaz."
        confirmLabel="Kişisel bilgileri sil"
        danger
        busy={remove.isPending}
        error={remove.error}
        onConfirm={() => remove.mutate(undefined, { onSuccess: onClose })}
        onClose={() => setDialog(null)}
      />
    </Dialog>
  );
}

export function LoyaltyMembersPage() {
  const units = useLoyaltyUnits();
  const [params, setParams] = useSearchParams();
  const setParam = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true });
  };
  const q = params.get('q') ?? '';
  const sort = params.get('sirala') ?? 'recent';
  const archived = params.get('arsiv') === '1';
  const openId = UUID.test(params.get('uye') ?? '') ? params.get('uye') : null;
  const list = useLoyaltyMembers({ businessId: units.businessId, q: q.trim(), archived, sort, limit: 100 });
  const [creating, setCreating] = useState(false);
  const data = list.data;
  const program = units.business;

  return (
    <>
      <PageHeader
        title="Sadakat üyeleri"
        subtitle="Üye kartları, bakiyeler ve son ziyaretler. Telefon kişisel veridir; yalnızca açık rızayla kaydedilir."
        action={
          units.businessId && (
            <Button variant="contained" startIcon={<AddIcon />} onClick={() => setCreating(true)}>
              Üye kaydet
            </Button>
          )
        }
      />
      {program && !program.programActive && (
        <Alert
          severity="info"
          sx={{ mb: 2 }}
          action={
            program.canManage && (
              <Button color="inherit" size="small" component={RouterLink} to={LOYALTY_PATHS.program}>
                Programı kur
              </Button>
            )
          }
        >
          Sadakat programı etkin değil. Üye kaydedebilirsiniz; puan verme program etkinleşince başlar.
        </Alert>
      )}
      <Stack direction="row" spacing={1.5} useFlexGap flexWrap="wrap" sx={{ mb: 2 }} role="group" aria-label="Süzgeçler" data-tour="c-sadakat-uye-suzgec">
        <UnitSelects units={units} />
        <TextField size="small" label="Ara" placeholder="Ad, telefon ya da kart kodu" value={q} onChange={(e) => setParam('q', e.target.value)} slotProps={{ htmlInput: { maxLength: 60 } }} />
        <TextField select size="small" label="Sırala" value={sort} onChange={(e) => setParam('sirala', e.target.value === 'recent' ? '' : e.target.value)} sx={{ minWidth: 160 }}>
          <MenuItem value="recent">Son ziyaret</MenuItem>
          <MenuItem value="name">Ad</MenuItem>
          <MenuItem value="balance">Bakiye</MenuItem>
          <MenuItem value="visits">Ziyaret sayısı</MenuItem>
        </TextField>
        <FormControlLabel control={<Switch checked={archived} onChange={(e) => setParam('arsiv', e.target.checked ? '1' : '')} />} label="Arşivdekiler" />
      </Stack>
      {(units.scope.isPending || list.isPending) && <Loading />}
      <ErrorAlert error={units.scope.error ?? list.error} />
      {data?.searchOnly && (
        <Alert severity="info" sx={{ mb: 2 }}>
          Üyeyi bulmak için adının, telefonunun ya da kart kodunun en az üç hanesini yazın.
        </Alert>
      )}
      {data &&
        !data.searchOnly &&
        (data.items.length === 0 ? (
          <EmptyState title={q ? 'Aramaya uyan üye yok' : archived ? 'Arşivde üye yok' : 'Henüz üye yok'} text={q || archived ? undefined : 'İlk üyeyi kaydedin. Satış alımında müşteri telefonu ya da kart kodu gelirse puan kendiliğinden işlenir.'} />
        ) : (
          <TableContainer component={Card}>
            <Table size="small" aria-label="Üyeler">
              <TableHead>
                <TableRow>
                  <TableCell>Üye</TableCell>
                  <TableCell sx={{ display: { xs: 'none', sm: 'table-cell' } }}>Telefon</TableCell>
                  <TableCell align="right">Bakiye</TableCell>
                  <TableCell align="right" sx={{ display: { xs: 'none', md: 'table-cell' } }}>
                    Ziyaret
                  </TableCell>
                  <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>Son ziyaret</TableCell>
                  <TableCell />
                </TableRow>
              </TableHead>
              <TableBody>
                {data.items.map((m: LoyaltyMember) => (
                  <TableRow key={m.id} hover>
                    <TableCell>
                      {m.name}
                      <Typography variant="caption" color="text.secondary" component="div">
                        {m.code}
                        {m.partyName ? ` · ${m.partyName}` : ''}
                      </Typography>
                    </TableCell>
                    <TableCell sx={{ display: { xs: 'none', sm: 'table-cell' }, whiteSpace: 'nowrap' }}>{m.phone ?? '–'}</TableCell>
                    <TableCell align="right" sx={NUM}>
                      {balanceLabel(program?.programType, m.balance)}
                    </TableCell>
                    <TableCell align="right" sx={{ ...NUM, display: { xs: 'none', md: 'table-cell' } }}>
                      {m.visitCount}
                    </TableCell>
                    <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>{m.lastVisitAt ? fmtDate(m.lastVisitAt.slice(0, 10)) : '–'}</TableCell>
                    <TableCell align="right">
                      <Button size="small" onClick={() => setParam('uye', m.id)} aria-label={`${m.name} üyesini aç`}>
                        Aç
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        ))}
      {data && !data.searchOnly && data.total > data.items.length && (
        <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
          {data.total} üyeden ilk {data.items.length} gösteriliyor; aramayı daraltın.
        </Typography>
      )}
      {creating && units.businessId && (
        <MemberCreateDialog
          businessId={units.businessId}
          branchId={units.branch?.id}
          onClose={() => setCreating(false)}
          onCreated={(m) => {
            setCreating(false);
            setParam('uye', m.id);
          }}
        />
      )}
      {openId && <MemberDialog key={openId} id={openId} branchId={units.branch?.id} smsEnabled={units.smsEnabled} onClose={() => setParam('uye', '')} />}
    </>
  );
}
