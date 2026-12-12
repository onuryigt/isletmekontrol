import AddIcon from '@mui/icons-material/Add';
import EditIcon from '@mui/icons-material/EditOutlined';
import BreakIcon from '@mui/icons-material/FreeBreakfastOutlined';
import { Button, Card, CardContent, Chip, Dialog, DialogActions, DialogContent, DialogTitle, Grid, IconButton, MenuItem, Stack, TextField, Tooltip, Typography } from '@mui/material';
import { FormEvent, useState } from 'react';

import type { Business } from '../../api/types';
import { EmptyState, ErrorAlert, Loading, PageHeader } from '../../components/common';
import { can, scopeOf } from '../../lib/permissions';
import { useAccountMutation, useBranches, useBusinesses } from '../../lib/queries';
import { useAccess } from '../../lib/session';
import { SECTORS } from '../auth/SignupPage';
import { BreakTypesDialog } from './BreaksPanel';

type Form = { name: string; legalName: string; taxNumber: string; taxOffice: string; sector: string; currency: string };
const EMPTY: Form = { name: '', legalName: '', taxNumber: '', taxOffice: '', sector: '', currency: 'TRY' };

function toForm(b: Business): Form {
  return { name: b.name, legalName: b.legalName ?? '', taxNumber: b.taxNumber ?? '', taxOffice: b.taxOffice ?? '', sector: b.sector ?? '', currency: b.currency };
}

/** Boş isteğe bağlı alanlar: eklemede gönderilmez, düzenlemede temizlenir (null). */
export function businessBody(f: Form, editing: boolean) {
  const opt = (v: string) => (v.trim() ? v.trim() : editing ? null : undefined);
  return { name: f.name.trim(), legalName: opt(f.legalName), taxNumber: opt(f.taxNumber), taxOffice: opt(f.taxOffice), sector: opt(f.sector), currency: f.currency };
}

export function BusinessesPage() {
  const { data: access } = useAccess();
  const businesses = useBusinesses();
  const branches = useBranches(can(access, 'BRANCH_VIEW'));
  const [editing, setEditing] = useState<Business | 'new' | null>(null);
  const [breakTypesOf, setBreakTypesOf] = useState<Business | null>(null);
  const canCreate = scopeOf(access, 'BUSINESS_CREATE') === 'ACCOUNT';
  const canUpdate = can(access, 'BUSINESS_UPDATE');

  return (
    <>
      <PageHeader
        title="İşletmeler"
        subtitle="Her işletmenin kendi şubeleri, vergi bilgileri ve ekibi olur."
        action={
          canCreate && (
            <Button variant="contained" startIcon={<AddIcon />} onClick={() => setEditing('new')}>
              İşletme ekle
            </Button>
          )
        }
      />
      <ErrorAlert error={businesses.error} />
      {businesses.isPending ? (
        <Loading />
      ) : businesses.data?.length === 0 ? (
        <EmptyState title="Görebildiğiniz bir işletme yok" />
      ) : (
        <Grid container spacing={2}>
          {businesses.data?.map((b) => {
            const count = branches.data?.filter((br) => br.businessId === b.id).length;
            return (
              <Grid key={b.id} size={{ xs: 12, sm: 6, lg: 4 }}>
                <Card sx={{ height: '100%' }}>
                  <CardContent>
                    <Stack direction="row" justifyContent="space-between" alignItems="flex-start" spacing={1}>
                      <Typography variant="h6" component="h2">
                        {b.name}
                      </Typography>
                      {canUpdate && (
                        <Stack direction="row">
                          <Tooltip title="Mola türleri">
                            <IconButton size="small" onClick={() => setBreakTypesOf(b)} aria-label={`${b.name} mola türleri`}>
                              <BreakIcon fontSize="small" />
                            </IconButton>
                          </Tooltip>
                          <Tooltip title="Düzenle">
                            <IconButton size="small" onClick={() => setEditing(b)} aria-label={`${b.name} düzenle`}>
                              <EditIcon fontSize="small" />
                            </IconButton>
                          </Tooltip>
                        </Stack>
                      )}
                    </Stack>
                    <Stack direction="row" spacing={1} sx={{ mt: 1, flexWrap: 'wrap', rowGap: 1 }}>
                      {b.sector && <Chip size="small" label={b.sector} />}
                      {count !== undefined && <Chip size="small" variant="outlined" label={`${count} şube`} />}
                    </Stack>
                    {(b.legalName || b.taxNumber) && (
                      <Typography variant="body2" color="text.secondary" sx={{ mt: 1.5 }}>
                        {[b.legalName, b.taxOffice && b.taxNumber ? `${b.taxOffice} VD · ${b.taxNumber}` : b.taxNumber].filter(Boolean).join(' · ')}
                      </Typography>
                    )}
                  </CardContent>
                </Card>
              </Grid>
            );
          })}
        </Grid>
      )}
      {editing && <BusinessDialog business={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
      {breakTypesOf && <BreakTypesDialog businessId={breakTypesOf.id} businessName={breakTypesOf.name} onClose={() => setBreakTypesOf(null)} />}
    </>
  );
}

function BusinessDialog({ business, onClose }: { business: Business | null; onClose(): void }) {
  const [f, setF] = useState<Form>(business ? toForm(business) : EMPTY);
  const save = useAccountMutation<Form>(
    (api, form) => (business ? api.patch(`/businesses/${business.id}`, businessBody(form, true)) : api.post('/businesses', businessBody(form, false))),
    ['businesses', 'branches'],
  );
  const set = (k: keyof Form) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });

  function submit(e: FormEvent) {
    e.preventDefault();
    save.mutate(f, { onSuccess: onClose });
  }

  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="sm">
      <form onSubmit={submit} noValidate>
        <DialogTitle>{business ? 'İşletmeyi düzenle' : 'Yeni işletme'}</DialogTitle>
        <DialogContent>
          <ErrorAlert error={save.error} />
          <Stack spacing={2} sx={{ pt: 1 }}>
            <TextField label="İşletme adı" value={f.name} onChange={set('name')} autoFocus />
            <TextField select label="Sektör" value={f.sector} onChange={set('sector')}>
              <MenuItem value="">Seçilmedi</MenuItem>
              {[...new Set([...SECTORS, ...(f.sector ? [f.sector] : [])])].map((s) => (
                <MenuItem key={s} value={s}>
                  {s}
                </MenuItem>
              ))}
            </TextField>
            <TextField label="Ticari unvan" value={f.legalName} onChange={set('legalName')} />
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
              <TextField label="Vergi dairesi" value={f.taxOffice} onChange={set('taxOffice')} />
              <TextField label="Vergi numarası" value={f.taxNumber} onChange={set('taxNumber')} inputProps={{ inputMode: 'numeric', maxLength: 20 }} />
            </Stack>
            <TextField select label="Para birimi" value={f.currency} onChange={set('currency')}>
              <MenuItem value="TRY">Türk lirası (TRY)</MenuItem>
              <MenuItem value="EUR">Euro (EUR)</MenuItem>
              <MenuItem value="USD">ABD doları (USD)</MenuItem>
            </TextField>
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose}>Vazgeç</Button>
          <Button type="submit" variant="contained" disabled={save.isPending || f.name.trim().length < 2}>
            Kaydet
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
