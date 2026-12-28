/**
 * POS-2 geriye dönük (d1c): Seçenekler listesi ve detay sayfalarının ortak
 * parçaları — adla kopyalama penceresi, bölüm ve grup "geçici kapalı"
 * düğmeleri, soru metni çevirileri ve ad sütunu sıralama başlığı.
 */
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import { Accordion, AccordionDetails, AccordionSummary, Box, Button, Dialog, DialogActions, DialogContent, DialogContentText, DialogTitle, Stack, TableSortLabel, TextField, Typography } from '@mui/material';
import { type FormEvent, useId, useState } from 'react';

import { ErrorAlert } from '../../../components/common';
import { LANG_LABEL, LANGS, type Lang } from '../../../lib/posCatalog';
import { copyName, type NameSort, nextNameSort } from '../../../lib/posOptionPages';
import { POS_GROUPS_INVALIDATE, POS_SLOTS_INVALIDATE } from '../../../lib/posPanel';
import { useAccountMutation } from '../../../lib/queries';
import { t } from '../../../i18n';

/** Satır düğmeleri: dokunmatikte en az 44 px hedef. */
export const touchSx = { minHeight: 44, minWidth: 44, whiteSpace: 'nowrap' } as const;

/**
 * Kopyalamadan önce onay ve yeni ad (Kardo'da kopya "… (kopya)" adıyla
 * hemen açılır; burada ad o anda düzenlenir, Enter kopyalar).
 */
export function CopyNameDialog({ kind, source, onClose, onCopied }: { kind: 'group' | 'slot'; source: { id: string; name: string }; onClose(): void; onCopied(v: { id: string; name: string }): void }) {
  const [name, setName] = useState(copyName(source.name));
  const [tried, setTried] = useState(false);
  const titleId = useId();
  const addedText = kind === 'group' ? t('Yeni seçim grubu listenin sonuna eklenir.') : t('Yeni menü bölümü listenin sonuna eklenir.');
  const copy = useAccountMutation(
    (api, n: string) => api.post<{ id: string }>(`/pos/${kind === 'group' ? 'option-groups' : 'set-slots'}/${source.id}/copy`, { name: n }),
    kind === 'group' ? POS_GROUPS_INVALIDATE : POS_SLOTS_INVALIDATE,
  );
  const submit = (e: FormEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setTried(true);
    const n = name.trim();
    if (!n) return;
    copy.mutate(n, { onSuccess: (r) => onCopied({ id: r.id, name: n }) });
  };
  return (
    <Dialog open onClose={copy.isPending ? undefined : onClose} aria-labelledby={titleId} maxWidth="xs" fullWidth>
      <Box component="form" onSubmit={submit} noValidate>
        <DialogTitle id={titleId}>{t('"{ad}" kopyalansın mı?', { ad: source.name })}</DialogTitle>
        <DialogContent>
          <DialogContentText sx={{ mb: 2 }}>
            {kind === 'group'
              ? t('Seçenekler, fiyatlar ve stok bağlarıyla kopyalanır; ürün bağları ve porsiyon barkodları kopyalanmaz.')
              : t('Bileşenler, fiyat farkları ve kurallarla kopyalanır; menü bağları kopyalanmaz.')}{' '}
            {addedText}
          </DialogContentText>
          <TextField
            label={t('Yeni ad')}
            value={name}
            onChange={(e) => setName(e.target.value)}
            autoFocus
            onFocus={(e) => e.target.select()}
            fullWidth
            error={tried && !name.trim()}
            helperText={tried && !name.trim() ? t('Adı yazın.') : t('Enter ile kopyalar.')}
            slotProps={{ htmlInput: { maxLength: 60 } }}
          />
          <Box sx={{ mt: copy.error ? 1.5 : 0 }}>
            <ErrorAlert error={copy.error} />
          </Box>
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose} disabled={copy.isPending} sx={touchSx}>
            {t('Vazgeç')}
          </Button>
          <Button type="submit" variant="contained" disabled={copy.isPending} sx={touchSx}>
            {t('Kopyala')}
          </Button>
        </DialogActions>
      </Box>
    </Dialog>
  );
}

/** Ad sütunu başlığı: elle sıra (varsayılan) → A→Z → Z→A. */
export function NameSortLabel({ sort, onSort }: { sort: NameSort; onSort(s: NameSort): void }) {
  const label = sort === 'manual' ? t('Ad (elle sıra; ada göre sıralamak için tıklayın)') : sort === 'asc' ? t('Ad (A→Z; tersine çevirmek için tıklayın)') : t('Ad (Z→A; elle sıraya dönmek için tıklayın)');
  return (
    <TableSortLabel active={sort !== 'manual'} direction={sort === 'desc' ? 'desc' : 'asc'} onClick={() => onSort(nextNameSort(sort))} aria-label={label} sx={{ minHeight: 44 }}>
      {t('Ad')}
    </TableSortLabel>
  );
}

/** Bölümü geçici kapatma/açma: arşivlemeden satıştan çeker. */
export function usePauseSlot() {
  return useAccountMutation((api, v: { id: string; paused: boolean }) => api.patch(`/pos/set-slots/${v.id}`, { paused: v.paused }), POS_SLOTS_INVALIDATE);
}

/** Kapalı bölümün etkisi: zorunluysa menüler satıştan düşer. */
export function pauseImpact(slot: { minSelect: number; usedBy: { name: string; alternativeGroup: string | null }[] }): string {
  if (!slot.usedBy.length) return t('Hiçbir menüde kullanılmıyor.');
  const names = slot.usedBy.map((u) => u.name).slice(0, 5).join(', ') + (slot.usedBy.length > 5 ? '…' : '');
  if (slot.minSelect === 0) return t('İsteğe bağlı bölüm: {names} satılmaya devam eder, bu adım sorulmaz.', { names });
  const alt = slot.usedBy.filter((u) => u.alternativeGroup);
  if (alt.length === slot.usedBy.length) return t('Alternatif bölüm: {names} diğer dalla satılır; bütün dallar kapalıysa satılamaz.', { names });
  return t('Zorunlu bölüm: {names} satış ekranından kalkar; eklenmek istenirse nedeni söylenir.', { names });
}

/** Soru metninin diğer dillerdeki karşılığı (boş dilde Türkçe soru gösterilir). */
export function PromptI18nFields({ value, onChange, idPrefix }: { value: Partial<Record<Lang, string>>; onChange(v: Partial<Record<Lang, string>>): void; idPrefix: string }) {
  const filled = LANGS.filter((l) => (value[l] ?? '').trim()).length;
  const count = filled ? ` (${filled})` : '';
  return (
    <Accordion disableGutters variant="outlined" sx={{ borderRadius: 2, '&:before': { display: 'none' } }}>
      <AccordionSummary expandIcon={<ExpandMoreIcon />} aria-controls={`${idPrefix}-langs`} id={`${idPrefix}-langs-h`} sx={{ minHeight: 48 }}>
        <Typography>{t('Soru metni: diğer diller')}{count}</Typography>
      </AccordionSummary>
      <AccordionDetails id={`${idPrefix}-langs`}>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
          {t('Satış ekranı ve QR menü bu dilde açıldığında soru bu metinle sorulur. Boş bırakılan dilde Türkçe soru gösterilir.')}
        </Typography>
        <Stack spacing={1.5}>
          {LANGS.map((l) => (
            <TextField key={l} size="small" label={t('{dil} soru metni', { dil: t(LANG_LABEL[l]) })} value={value[l] ?? ''} onChange={(e) => onChange({ ...value, [l]: e.target.value })} slotProps={{ htmlInput: { maxLength: 120, lang: l, dir: 'auto' } }} />
          ))}
        </Stack>
      </AccordionDetails>
    </Accordion>
  );
}

/** Seçim grubunu geçici kapatma/açma: arşivlemeden satıştan çeker. */
export function usePauseGroup() {
  return useAccountMutation((api, v: { id: string; paused: boolean }) => api.post(`/pos/option-groups/${v.id}/${v.paused ? 'pause' : 'resume'}`, {}), POS_GROUPS_INVALIDATE);
}

/** Kapalı grubun etkisi: zorunluysa bağlı ürünler satıştan düşer. */
export function groupPauseImpact(group: { kind: string; minSelect: number; items: { name: string }[] }): string {
  if (!group.items.length) return t('Hiçbir üründe kullanılmıyor.');
  const names = group.items.map((i) => i.name).slice(0, 5).join(', ') + (group.items.length > 5 ? '…' : '');
  if (group.kind !== 'PORTION' && group.minSelect === 0) return t('İsteğe bağlı grup: {names} satılmaya devam eder, bu soru sorulmaz.', { names });
  return t('Zorunlu grup: {names} satış ekranından ve QR menüden kalkar; koşullu bağlandığı üründe koşul seçilince satış reddedilir.', { names });
}
