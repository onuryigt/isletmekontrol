/** Ürün önerisi pencereleri: şube önerir, merkez düzelterek onaylar ya da sebebiyle reddeder. */
import { Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, InputAdornment, MenuItem, Stack, Switch, TextField, Typography } from '@mui/material';
import { useQueryClient } from '@tanstack/react-query';
import { type FormEvent, type ReactNode, useState } from 'react';
import { Link } from 'react-router-dom';

import { ApiError } from '../../../../api/client';
import { ErrorAlert } from '../../../../components/common';
import { t } from '../../../../i18n';
import { kurusOf, tlInput } from '../../../../lib/finance';
import { fmtMoney } from '../../../../lib/format';
import { alreadyDecided, approvalBody, existingItemId, ITEM_PROPOSALS_INVALIDATE, type ItemProposal, type ProposalDraft } from '../../../../lib/itemProposals';
import { categoryPath } from '../../../../lib/menuTree';
import { type MenuAdmin, taxLabel } from '../../../../lib/pos';
import { categoryTree } from '../../../../lib/posCatalog';
import { itemPath } from '../../../../lib/posD1b';
import { countryTaxRates } from '../../../../lib/posPanel';
import { useAccountMutation } from '../../../../lib/queries';

const useRefresh = () => {
  const qc = useQueryClient();
  return () => ITEM_PROPOSALS_INVALIDATE.forEach((k) => void qc.invalidateQueries({ queryKey: [k] }));
};

function ProposalError({ error, businessId }: { error: unknown; businessId: string }) {
  const itemId = existingItemId(error);
  return (
    <>
      <ErrorAlert error={error} />
      {itemId && (
        <Button component={Link} to={itemPath(itemId, businessId)} sx={{ minHeight: 44, alignSelf: 'flex-start' }}>
          {t('Katalogdaki ürünü aç')}
        </Button>
      )}
    </>
  );
}

function ItemFields({ draft, onChange, menu, busy, noCategory }: { draft: ProposalDraft; onChange(d: ProposalDraft): void; menu: MenuAdmin; busy: boolean; noCategory: string | null }) {
  const set = (patch: Partial<ProposalDraft>) => onChange({ ...draft, ...patch });
  const rates = [...new Set<number>([...countryTaxRates(menu), draft.taxRateBp])].sort((a, b) => a - b);
  return (
    <>
      <TextField label={t('Ürün adı')} value={draft.name} onChange={(e) => set({ name: e.target.value })} required fullWidth disabled={busy} slotProps={{ htmlInput: { maxLength: 120 } }} />
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
        <TextField
          label={t('Fiyat (KDV dahil)')}
          value={draft.price}
          onChange={(e) => set({ price: e.target.value })}
          required
          fullWidth
          disabled={busy}
          error={!!draft.price.trim() && kurusOf(draft.price) === null}
          slotProps={{ htmlInput: { inputMode: 'decimal', maxLength: 14 }, input: { endAdornment: <InputAdornment position="end">TL</InputAdornment> } }}
        />
        <TextField select label={t('KDV')} value={draft.taxRateBp} onChange={(e) => set({ taxRateBp: Number(e.target.value) })} fullWidth disabled={busy}>
          {rates.map((r) => (
            <MenuItem key={r} value={r}>
              {taxLabel(r)}
            </MenuItem>
          ))}
        </TextField>
      </Stack>
      <TextField
        select
        label={t('Kategori')}
        value={draft.menuCategoryId}
        onChange={(e) => set({ menuCategoryId: e.target.value })}
        fullWidth
        disabled={busy}
        required={noCategory === null}
        slotProps={{ select: { displayEmpty: noCategory !== null }, inputLabel: noCategory !== null ? { shrink: true } : undefined }}
      >
        {noCategory !== null && <MenuItem value="">{noCategory}</MenuItem>}
        {categoryTree(menu.categories.filter((c) => !c.archived || c.id === draft.menuCategoryId)).map(({ category: c, depth }) => (
          <MenuItem key={c.id} value={c.id} sx={{ pl: 2 + depth * 1.5, whiteSpace: 'normal' }}>
            {depth ? categoryPath(menu.categories, c.id) : c.name}
          </MenuItem>
        ))}
      </TextField>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
        <TextField label={t('Kısa kod')} value={draft.code} onChange={(e) => set({ code: e.target.value })} fullWidth disabled={busy} slotProps={{ htmlInput: { maxLength: 30 } }} />
        <TextField label={t('Barkod')} value={draft.barcode} onChange={(e) => set({ barcode: e.target.value })} fullWidth disabled={busy} slotProps={{ htmlInput: { maxLength: 40 } }} />
      </Stack>
    </>
  );
}

function FormDialog({ title, busy, canSubmit, submitLabel, onSubmit, onClose, color, children }: { title: string; busy: boolean; canSubmit: boolean; submitLabel: string; onSubmit(): void; onClose(): void; color?: 'error'; children: ReactNode }) {
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (canSubmit && !busy) onSubmit();
  };
  return (
    <Dialog open onClose={busy ? undefined : onClose} maxWidth="sm" fullWidth slotProps={{ paper: { component: 'form', onSubmit: submit, noValidate: true } as object }}>
      <DialogTitle sx={{ overflowWrap: 'anywhere' }}>{title}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 0.5 }}>
          {children}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>
          {t('Vazgeç')}
        </Button>
        <Button type="submit" variant="contained" color={color} disabled={busy || !canSubmit}>
          {submitLabel}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

const valid = (d: ProposalDraft) => !!d.name.trim() && kurusOf(d.price) !== null;

export function ProposeDialog({ menu, branches, initialBranchId, onClose }: { menu: MenuAdmin; branches: { id: string; name: string }[]; initialBranchId: string | undefined; onClose(): void }) {
  const [branchId, setBranchId] = useState(branches.find((b) => b.id === initialBranchId)?.id ?? (branches.length === 1 ? branches[0].id : ''));
  const [draft, setDraft] = useState<ProposalDraft>({ name: '', price: '', taxRateBp: menu.defaultTaxBp ?? 1000, menuCategoryId: '', code: '', barcode: '' });
  const [description, setDescription] = useState('');
  const [note, setNote] = useState('');
  const save = useAccountMutation(
    (api) =>
      api.post<ItemProposal>('/pos/item-proposals', {
        branchId,
        name: draft.name.trim(),
        price: kurusOf(draft.price),
        taxRateBp: draft.taxRateBp,
        menuCategoryId: draft.menuCategoryId || null,
        code: draft.code.trim() || null,
        barcode: draft.barcode.trim() || null,
        description: description.trim() || null,
        note: note.trim() || null,
      }),
    ITEM_PROPOSALS_INVALIDATE,
  );
  return (
    <FormDialog title={t('Ürün öner')} busy={save.isPending} canSubmit={!!branchId && valid(draft)} submitLabel={t('Öneriyi gönder')} onSubmit={() => save.mutate(undefined, { onSuccess: onClose })} onClose={onClose}>
      <Typography variant="body2" color="text.secondary">
        {t('Öneri merkeze gider. Onaylanana kadar ürün satış ekranında ve menüde görünmez.')}
      </Typography>
      {branches.length > 1 && (
        <TextField select label={t('Şube')} value={branchId} onChange={(e) => setBranchId(e.target.value)} required fullWidth disabled={save.isPending}>
          {branches.map((b) => (
            <MenuItem key={b.id} value={b.id}>
              {b.name}
            </MenuItem>
          ))}
        </TextField>
      )}
      <ItemFields draft={draft} onChange={setDraft} menu={menu} busy={save.isPending} noCategory={t('Merkez seçsin')} />
      <TextField label={t('Ürün açıklaması')} value={description} onChange={(e) => setDescription(e.target.value)} multiline minRows={2} fullWidth disabled={save.isPending} helperText={t('Menüde müşteriye görünür.')} slotProps={{ htmlInput: { maxLength: 1000 } }} />
      <TextField label={t('Merkeze not')} value={note} onChange={(e) => setNote(e.target.value)} multiline minRows={2} fullWidth disabled={save.isPending} helperText={t('Ürünü neden istediğinizi yazın.')} slotProps={{ htmlInput: { maxLength: 500 } }} />
      <ProposalError error={save.error} businessId={menu.business.id} />
    </FormDialog>
  );
}

export function ApproveDialog({ proposal: p, menu, onClose }: { proposal: ItemProposal; menu: MenuAdmin; onClose(): void }) {
  const refresh = useRefresh();
  const known = menu.categories.some((c) => c.id === p.menuCategoryId && !c.archived);
  const [draft, setDraft] = useState<ProposalDraft>({ name: p.name, price: tlInput(p.price), taxRateBp: p.taxRateBp, menuCategoryId: known ? p.menuCategoryId! : '', code: p.code ?? '', barcode: p.barcode ?? '' });
  const [all, setAll] = useState(false);
  const save = useAccountMutation((api) => api.post<ItemProposal>(`/pos/item-proposals/${p.id}/approve`, approvalBody(p, draft, all)), ITEM_PROPOSALS_INVALIDATE);
  const needsCategory = menu.categories.some((c) => !c.archived);
  const closed = save.error instanceof ApiError && save.error.code === 'POS_PROPOSAL_BRANCH_CLOSED';
  const price = kurusOf(draft.price);
  return (
    <FormDialog
      title={t('{ad}: öneriyi onayla', { ad: p.name })}
      busy={save.isPending}
      canSubmit={valid(draft) && (!needsCategory || !!draft.menuCategoryId) && !alreadyDecided(save.error)}
      submitLabel={t('Onayla ve ürünü aç')}
      onSubmit={() => save.mutate(undefined, { onSuccess: onClose, onError: (e) => alreadyDecided(e) && refresh() })}
      onClose={onClose}
    >
      <Typography variant="body2" color="text.secondary" sx={{ overflowWrap: 'anywhere' }}>
        {t('Öneren şube: {sube}. Gerekirse bilgileri düzeltin; ürün yazdığınız hâliyle açılır.', { sube: p.branchName })}
      </Typography>
      {p.note && (
        <Alert severity="info" sx={{ overflowWrap: 'anywhere' }}>
          {t('Şubenin notu: {not}', { not: p.note })}
        </Alert>
      )}
      <ItemFields draft={draft} onChange={setDraft} menu={menu} busy={save.isPending} noCategory={needsCategory ? null : t('Kategorisiz')} />
      {price !== null && price !== p.price && (
        <Typography variant="body2" color="text.secondary">
          {t('Şubenin önerdiği fiyat: {tutar}', { tutar: fmtMoney(p.price) })}
        </Typography>
      )}
      {p.description && (
        <Typography variant="body2" sx={{ overflowWrap: 'anywhere' }}>
          {t('Açıklama: {metin}', { metin: p.description })}
        </Typography>
      )}
      {(menu.branches.length > 1 || closed) && (
        <div>
          <FormControlLabel sx={{ minHeight: 44 }} control={<Switch checked={all} disabled={save.isPending} onChange={(e) => setAll(e.target.checked)} />} label={t('Bütün şubelerde satışa aç')} />
          <Typography variant="body2" color="text.secondary">
            {all ? t('Ürün bütün şubelerde satışta olur.') : t('Ürün yalnız {sube} şubesinde satışta olur, öteki şubelerde kapalı açılır.', { sube: p.branchName })}
          </Typography>
        </div>
      )}
      <ProposalError error={save.error} businessId={p.businessId} />
    </FormDialog>
  );
}

export function RejectDialog({ proposal: p, onClose }: { proposal: ItemProposal; onClose(): void }) {
  const refresh = useRefresh();
  const [reason, setReason] = useState('');
  const save = useAccountMutation((api) => api.post<ItemProposal>(`/pos/item-proposals/${p.id}/reject`, { reason: reason.trim() }), ITEM_PROPOSALS_INVALIDATE);
  return (
    <FormDialog
      title={t('{ad}: öneriyi reddet', { ad: p.name })}
      busy={save.isPending}
      canSubmit={reason.trim().length >= 3 && !alreadyDecided(save.error)}
      submitLabel={t('Reddet')}
      color="error"
      onSubmit={() => save.mutate(undefined, { onSuccess: onClose, onError: (e) => alreadyDecided(e) && refresh() })}
      onClose={onClose}
    >
      <TextField label={t('Ret sebebi')} value={reason} onChange={(e) => setReason(e.target.value)} required multiline minRows={2} fullWidth autoFocus disabled={save.isPending} helperText={t('Sebep şubeye bildirilir. En az 3 karakter yazın.')} slotProps={{ htmlInput: { maxLength: 300 } }} />
      <ErrorAlert error={save.error} />
    </FormDialog>
  );
}
