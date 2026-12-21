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

const DIRECTIONS: { value: TagDirection; label: string; hint: string }[] = [
  { value: 'BOTH', label: 'Gelir ve gider', hint: 'Her belgede kullanılır.' },
  { value: 'EXPENSE', label: 'Gider', hint: 'Gider faturası, ödeme, gider ve sabit maliyette kullanılır.' },
  { value: 'INCOME', label: 'Gelir', hint: 'Gelir faturası ve tahsilatta kullanılır.' },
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
    if (!name.trim()) return setError('Etiket adını yazın.');
    setError(null);
    save.mutate({ name: name.trim(), direction, color }, { onSuccess: onClose });
  };
  return (
    <Dialog open onClose={onClose} maxWidth="xs" fullWidth>
      <DialogTitle>{tag ? 'Etiketi düzenle' : 'Etiket ekle'}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <TextField size="small" label="Etiket adı" value={name} onChange={(e) => setName(e.target.value)} required fullWidth autoFocus slotProps={{ htmlInput: { maxLength: 40 } }} />
          <TextField select size="small" label="Yön" value={direction} onChange={(e) => setDirection(e.target.value as TagDirection)} fullWidth helperText={DIRECTIONS.find((x) => x.value === direction)?.hint}>
            {DIRECTIONS.map((x) => (
              <MenuItem key={x.value} value={x.value}>
                {x.label}
              </MenuItem>
            ))}
          </TextField>
          <TextField select size="small" label="Renk" value={color} onChange={(e) => setColor(e.target.value)} fullWidth>
            {Object.entries(TAG_COLOR).map(([key, c]) => (
              <MenuItem key={key} value={key}>
                <Box component="span" sx={{ display: 'inline-block', width: 14, height: 14, borderRadius: '50%', bgcolor: c.fg, border: '1px solid', borderColor: 'divider', mr: 1, verticalAlign: 'middle' }} aria-hidden />
                {c.label}
              </MenuItem>
            ))}
          </TextField>
          <Box>
            <Typography variant="caption" color="text.secondary" component="div" sx={{ mb: 0.5 }}>
              Önizleme
            </Typography>
            <TagChip tag={{ id: 'x', name: name.trim() || 'Etiket', color, direction, archived: false }} />
          </Box>
          {tag && tag.usage > 0 && tag.direction !== 'BOTH' && <Alert severity="info">Kullanılan etiketin yönü yalnızca "Gelir ve gider" olarak genişletilebilir.</Alert>}
          {error && <Alert severity="error">{error}</Alert>}
          <ErrorAlert error={save.error} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Vazgeç</Button>
        <Button variant="contained" onClick={submit} disabled={save.isPending}>
          Kaydet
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
        title="Etiketler"
        subtitle="Faturaları, fatura kalemlerini, giderleri ve sabit maliyetleri gruplamak için ortak etiketler."
        action={
          data?.canManage &&
          scope.businessId && (
            <Button data-tour="muh-etiket-yeni" variant="contained" startIcon={<AddIcon />} onClick={() => setEditing('new')}>
              Etiket ekle
            </Button>
          )
        }
      />
      <Stack direction="row" spacing={1.5} useFlexGap flexWrap="wrap" sx={{ mb: 2 }}>
        <BusinessSelect businesses={scope.businesses} value={scope.businessId} onChange={scope.setBusinessId} />
        <TextField size="small" label="Ara" placeholder="Etiket adı" value={q} onChange={(e) => setQ(e.target.value)} slotProps={{ htmlInput: { maxLength: 40 } }} />
        <TextField data-tour="muh-etiket-yon" select size="small" label="Yön" value={direction} onChange={(e) => setDirection(e.target.value as TagDirectionFilter)} sx={{ minWidth: 150 }}>
          <MenuItem value="">Bütün yönler</MenuItem>
          <MenuItem value="EXPENSE">Gider</MenuItem>
          <MenuItem value="INCOME">Gelir</MenuItem>
        </TextField>
        <FormControlLabel control={<Checkbox checked={includeArchived} onChange={(e) => setIncludeArchived(e.target.checked)} />} label="Arşivdekileri de göster" />
      </Stack>
      {(scope.scope.isPending || (tags.isPending && !!scope.businessId)) && <Loading />}
      <ErrorAlert error={scope.scope.error ?? tags.error} />
      {data && !data.canManage && (
        <Alert severity="info" sx={{ mb: 2 }}>
          Etiketleri işletmenin tamamında gider yönetme yetkisi olanlar düzenler.
        </Alert>
      )}
      {data &&
        (data.items.length === 0 ? (
          <EmptyState
            title="Henüz etiket yok"
            text={data.canManage ? 'Örneğin "Hammadde", "Kira", "Kurumsal satış". Etiketlerle listeleri süzebilirsiniz.' : undefined}
            action={
              data.canManage && (
                <Button variant="contained" onClick={() => setEditing('new')}>
                  Etiket ekle
                </Button>
              )
            }
          />
        ) : shown.length === 0 ? (
          <EmptyState
            title="Süzgeçlere uyan etiket yok"
            action={
              <Button
                onClick={() => {
                  setQ('');
                  setDirection('');
                }}
              >
                Süzgeçleri temizle
              </Button>
            }
          />
        ) : (
          <TableContainer component={Card}>
            <Table data-tour="muh-etiket-tablo" size="small" aria-label="Etiketler">
              <TableHead>
                <TableRow>
                  <TableCell>Etiket</TableCell>
                  <TableCell>Yön</TableCell>
                  <TableCell align="right">Kullanıldığı kayıt</TableCell>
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
                        <Button size="small" component={RouterLink} to={invoicesPath({ etiket: t.id })} aria-label={`${t.name} etiketli belgeleri gör`}>
                          Belgeler
                        </Button>
                      )}
                      {t.canManage && !t.archived && (
                        <Button size="small" onClick={() => setEditing(t)} aria-label={`${t.name} etiketini düzenle`}>
                          Düzenle
                        </Button>
                      )}
                      {t.canManage && (
                        <Button size="small" color={t.archived ? 'primary' : 'error'} onClick={() => setToggling(t)} aria-label={`${t.name} etiketini ${t.archived ? 'arşivden geri al' : 'arşivle'}`}>
                          {t.archived ? 'Geri al' : 'Arşivle'}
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
        title={toggling?.archived ? 'Etiket arşivden geri alınsın mı?' : 'Etiket arşivlensin mi?'}
        text={
          toggling
            ? toggling.archived
              ? `"${toggling.name}" yeniden kayıtlara eklenebilir.`
              : `"${toggling.name}" yeni kayıtlara eklenemez. Takılı olduğu ${toggling.usage} kayıtta durmaya devam eder; istediğiniz zaman geri alabilirsiniz.`
            : ''
        }
        confirmLabel={toggling?.archived ? 'Geri al' : 'Arşivle'}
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
