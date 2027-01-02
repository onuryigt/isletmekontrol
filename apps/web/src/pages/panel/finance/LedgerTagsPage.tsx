/**
 * Etiketler: yönlü (gelir, gider ya da her ikisi) ve renkli. Faturalarda,
 * fatura kalemlerinde, giderlerde ve sabit maliyetlerde ortak kullanılır.
 * Kullanılan etiket silinmez, arşivlenir; arşivdeki etiket kayıtlarda durur.
 */
import AddIcon from '@mui/icons-material/Add';
import { Alert, Box, Button, Card, Checkbox, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, MenuItem, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Typography } from '@mui/material';
import { useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import { ConfirmDialog, EmptyState, ErrorAlert, Loading, PageHeader } from '../../../components/common';
import { LEDGER_INVALIDATE, type LedgerTagRow, TAG_COLOR, type TagDirection, useLedgerTags } from '../../../lib/ledger';
import { useAccountMutation } from '../../../lib/queries';
import { BusinessSelect, TagChip, useLedgerBranches } from './ledgerCommon';
import { filterTags, invoicesPath, type TagDirectionFilter } from './listViews';
import { t as translate, tx } from '../../../i18n';

const DIRECTIONS: { value: TagDirection; label: string; hint: string }[] = [
  { value: 'BOTH', label: tx('Gelir ve gider'), hint: tx('Her belgede kullanılır.') },
  { value: 'EXPENSE', label: tx('Gider'), hint: tx('Gider faturası, ödeme, gider ve sabit maliyette kullanılır.') },
  { value: 'INCOME', label: tx('Gelir'), hint: tx('Gelir faturası ve tahsilatta kullanılır.') },
];

function TagDialog({ tag, businessId, onClose }: { tag: LedgerTagRow | null; businessId: string; onClose(): void }) {
  const [name, setName] = useState(tag?.name ?? '');
  const [direction, setDirection] = useState<TagDirection>(tag?.direction ?? 'BOTH');
  const [color, setColor] = useState(tag?.color ?? 'blue');
  const [error, setError] = useState<string | null>(null);
  const save = useAccountMutation(
    (api, body: Record<string, unknown>) => (tag ? api.patch(`/finance/tags/${tag.id}`, body) : api.post('/finance/tags', { businessId, ...body })),
    LEDGER_INVALIDATE,
  );
  const submit = () => {
    if (!name.trim()) return setError(translate('Etiket adını yazın.'));
    setError(null);
    save.mutate({ name: name.trim(), direction, color }, { onSuccess: onClose });
  };
  return (
    <Dialog open onClose={save.isPending ? undefined : onClose} maxWidth="xs" fullWidth>
      <DialogTitle>{tag ? translate('Etiketi düzenle') : translate('Etiket ekle')}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <TextField size="small" label={translate('Etiket adı')} value={name} onChange={(e) => setName(e.target.value)} required fullWidth autoFocus slotProps={{ htmlInput: { maxLength: 40 } }} />
          <TextField select size="small" label={translate('Yön')} value={direction} onChange={(e) => setDirection(e.target.value as TagDirection)} fullWidth helperText={translate(DIRECTIONS.find((x) => x.value === direction)?.hint ?? '')}>
            {DIRECTIONS.map((x) => (
              <MenuItem key={x.value} value={x.value}>
                {translate(x.label)}
              </MenuItem>
            ))}
          </TextField>
          <TextField select size="small" label={translate('Renk')} value={color} onChange={(e) => setColor(e.target.value)} fullWidth>
            {Object.entries(TAG_COLOR).map(([key, c]) => (
              <MenuItem key={key} value={key}>
                <Box component="span" sx={{ display: 'inline-block', width: 14, height: 14, borderRadius: '50%', bgcolor: c.fg, border: '1px solid', borderColor: 'divider', mr: 1, verticalAlign: 'middle' }} aria-hidden />
                {c.label}
              </MenuItem>
            ))}
          </TextField>
          <Box>
            <Typography variant="caption" color="text.secondary" component="div" sx={{ mb: 0.5 }}>
              {translate('Önizleme')}
            </Typography>
            <TagChip tag={{ id: 'x', name: name.trim() || 'Etiket', color, direction, archived: false }} />
          </Box>
          {tag && tag.usage > 0 && tag.direction !== 'BOTH' && <Alert severity="info">{translate('Kullanılan etiketin yönü yalnızca "Gelir ve gider" olarak genişletilebilir.')}</Alert>}
          {error && <Alert severity="error">{error}</Alert>}
          <ErrorAlert error={save.error} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={save.isPending}>{translate('Vazgeç')}</Button>
        <Button variant="contained" onClick={submit} disabled={save.isPending}>
          {translate('Kaydet')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

export function LedgerTagsPage() {
  const scope = useLedgerBranches();
  const [includeArchived, setIncludeArchived] = useState(false);
  const [editing, setEditing] = useState<LedgerTagRow | 'new' | null>(null);
  const [toggling, setToggling] = useState<LedgerTagRow | null>(null);
  const tags = useLedgerTags(scope.businessId, includeArchived);
  const toggle = useAccountMutation((api, t: LedgerTagRow) => api.post(`/finance/tags/${t.id}/${t.archived ? 'restore' : 'archive'}`, {}), LEDGER_INVALIDATE);
  const data = tags.data;
  const [q, setQ] = useState('');
  const [direction, setDirection] = useState<TagDirectionFilter>('');
  const shown = data ? filterTags(data.items, q, direction) : [];

  return (
    <>
      <PageHeader
        title={translate('Etiketler')}
        subtitle={translate('Faturaları, fatura kalemlerini, giderleri ve sabit maliyetleri gruplamak için ortak etiketler.')}
        action={
          data?.canManage &&
          scope.businessId && (
            <Button data-tour="muh-etiket-yeni" variant="contained" startIcon={<AddIcon />} onClick={() => setEditing('new')}>
              {translate('Etiket ekle')}
            </Button>
          )
        }
      />
      <Stack direction="row" spacing={1.5} useFlexGap flexWrap="wrap" sx={{ mb: 2 }}>
        <BusinessSelect businesses={scope.businesses} value={scope.businessId} onChange={scope.setBusinessId} />
        <TextField size="small" label={translate('Ara')} placeholder={translate('Etiket adı')} value={q} onChange={(e) => setQ(e.target.value)} slotProps={{ htmlInput: { maxLength: 40 } }} />
        <TextField data-tour="muh-etiket-yon" select size="small" label={translate('Yön')} value={direction} onChange={(e) => setDirection(e.target.value as TagDirectionFilter)} sx={{ minWidth: 150 }}>
          <MenuItem value="">{translate('Bütün yönler')}</MenuItem>
          <MenuItem value="EXPENSE">{translate('Gider')}</MenuItem>
          <MenuItem value="INCOME">{translate('Gelir')}</MenuItem>
        </TextField>
        <FormControlLabel control={<Checkbox checked={includeArchived} onChange={(e) => setIncludeArchived(e.target.checked)} />} label={translate('Arşivdekileri de göster')} />
      </Stack>
      {(scope.scope.isPending || (tags.isPending && !!scope.businessId)) && <Loading />}
      <ErrorAlert error={scope.scope.error ?? tags.error} />
      {data && !data.canManage && (
        <Alert severity="info" sx={{ mb: 2 }}>
          {translate('Etiketleri işletmenin tamamında gider yönetme yetkisi olanlar düzenler.')}
        </Alert>
      )}
      {data &&
        (data.items.length === 0 ? (
          <EmptyState
            title={translate('Henüz etiket yok')}
            text={data.canManage ? translate('Örneğin "Hammadde", "Kira", "Kurumsal satış". Etiketlerle listeleri süzebilirsiniz.') : undefined}
            action={
              data.canManage && (
                <Button variant="contained" onClick={() => setEditing('new')}>
                  {translate('Etiket ekle')}
                </Button>
              )
            }
          />
        ) : shown.length === 0 ? (
          <EmptyState
            title={translate('Süzgeçlere uyan etiket yok')}
            action={
              <Button
                onClick={() => {
                  setQ('');
                  setDirection('');
                }}
              >
                {translate('Süzgeçleri temizle')}
              </Button>
            }
          />
        ) : (
          <TableContainer component={Card}>
            <Table data-tour="muh-etiket-tablo" size="small" aria-label={translate('Etiketler')}>
              <TableHead>
                <TableRow>
                  <TableCell>{translate('Etiket')}</TableCell>
                  <TableCell>{translate('Yön')}</TableCell>
                  <TableCell align="right">{translate('Kullanıldığı kayıt')}</TableCell>
                  <TableCell />
                </TableRow>
              </TableHead>
              <TableBody>
                {shown.map((t) => (
                  <TableRow key={t.id} hover>
                    <TableCell>
                      <TagChip tag={t} />
                    </TableCell>
                    <TableCell>{t.directionLabel}</TableCell>
                    <TableCell align="right">{t.usage}</TableCell>
                    <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                      {t.usage > 0 && (
                        <Button size="small" component={RouterLink} to={invoicesPath({ etiket: t.id })} aria-label={translate('{name} etiketli belgeleri gör', { name: t.name })}>
                          {translate('Belgeler')}
                        </Button>
                      )}
                      {t.canManage && !t.archived && (
                        <Button size="small" onClick={() => setEditing(t)} aria-label={translate('{name} etiketini düzenle', { name: t.name })}>
                          {translate('Düzenle')}
                        </Button>
                      )}
                      {t.canManage && (
                        <Button size="small" color={t.archived ? 'primary' : 'error'} onClick={() => setToggling(t)} aria-label={t.archived ? translate('{name} etiketini arşivden geri al', { name: t.name }) : translate('{name} etiketini arşivle', { name: t.name })}>
                          {t.archived ? translate('Geri al|arşiv') : translate('Arşivle')}
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        ))}
      {editing && scope.businessId && <TagDialog key={editing === 'new' ? 'new' : editing.id} tag={editing === 'new' ? null : editing} businessId={scope.businessId} onClose={() => setEditing(null)} />}
      <ConfirmDialog
        open={!!toggling}
        title={toggling?.archived ? translate('Etiket arşivden geri alınsın mı?') : translate('Etiket arşivlensin mi?')}
        text={
          toggling
            ? toggling.archived
              ? translate('"{name}" yeniden kayıtlara eklenebilir.', { name: toggling.name })
              : translate('"{name}" yeni kayıtlara eklenemez. Takılı olduğu {usage} kayıtta durmaya devam eder; istediğiniz zaman geri alabilirsiniz.', { name: toggling.name, usage: toggling.usage })
            : ''
        }
        confirmLabel={toggling?.archived ? translate('Geri al|arşiv') : translate('Arşivle')}
        danger={!toggling?.archived}
        busy={toggle.isPending}
        error={toggle.error}
        onConfirm={() => toggling && toggle.mutate(toggling, { onSuccess: () => setToggling(null) })}
        onClose={() => {
          toggle.reset();
          setToggling(null);
        }}
      />
    </>
  );
}
