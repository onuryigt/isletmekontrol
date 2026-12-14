/**
 * POS-2 geriye dönük (d1c): Seçenekler listesi ve detay sayfalarının ortak
 * parçaları — adla kopyalama penceresi, bölüm "geçici kapalı" düğmesi ve
 * ad sütunu sıralama başlığı.
 */
import { Box, Button, Dialog, DialogActions, DialogContent, DialogContentText, DialogTitle, TableSortLabel, TextField } from '@mui/material';
import { type FormEvent, useId, useState } from 'react';

import { ErrorAlert } from '../../../components/common';
import { copyName, type NameSort, nextNameSort } from '../../../lib/posOptionPages';
import { POS_GROUPS_INVALIDATE, POS_SLOTS_INVALIDATE } from '../../../lib/posPanel';
import { useAccountMutation } from '../../../lib/queries';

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
  const noun = kind === 'group' ? 'seçim grubu' : 'menü bölümü';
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
        <DialogTitle id={titleId}>"{source.name}" kopyalansın mı?</DialogTitle>
        <DialogContent>
          <DialogContentText sx={{ mb: 2 }}>
            {kind === 'group'
              ? 'Seçenekler, fiyatlar ve stok bağlarıyla kopyalanır; ürün bağları ve porsiyon barkodları kopyalanmaz.'
              : 'Bileşenler, fiyat farkları ve kurallarla kopyalanır; menü bağları kopyalanmaz.'}{' '}
            Yeni {noun} listenin sonuna eklenir.
          </DialogContentText>
          <TextField
            label="Yeni ad"
            value={name}
            onChange={(e) => setName(e.target.value)}
            autoFocus
            onFocus={(e) => e.target.select()}
            fullWidth
            error={tried && !name.trim()}
            helperText={tried && !name.trim() ? 'Adı yazın.' : 'Enter ile kopyalar.'}
            slotProps={{ htmlInput: { maxLength: 60 } }}
          />
          <Box sx={{ mt: copy.error ? 1.5 : 0 }}>
            <ErrorAlert error={copy.error} />
          </Box>
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose} disabled={copy.isPending} sx={touchSx}>
            Vazgeç
          </Button>
          <Button type="submit" variant="contained" disabled={copy.isPending} sx={touchSx}>
            Kopyala
          </Button>
        </DialogActions>
      </Box>
    </Dialog>
  );
}

/** Ad sütunu başlığı: elle sıra (varsayılan) → A→Z → Z→A. */
export function NameSortLabel({ sort, onSort }: { sort: NameSort; onSort(s: NameSort): void }) {
  const label = sort === 'manual' ? 'Ad (elle sıra; ada göre sıralamak için tıklayın)' : sort === 'asc' ? 'Ad (A→Z; tersine çevirmek için tıklayın)' : 'Ad (Z→A; elle sıraya dönmek için tıklayın)';
  return (
    <TableSortLabel active={sort !== 'manual'} direction={sort === 'desc' ? 'desc' : 'asc'} onClick={() => onSort(nextNameSort(sort))} aria-label={label} sx={{ minHeight: 44 }}>
      Ad
    </TableSortLabel>
  );
}

/** Bölümü geçici kapatma/açma: arşivlemeden satıştan çeker. */
export function usePauseSlot() {
  return useAccountMutation((api, v: { id: string; paused: boolean }) => api.patch(`/pos/set-slots/${v.id}`, { paused: v.paused }), POS_SLOTS_INVALIDATE);
}

/** Kapalı bölümün etkisi: zorunluysa menüler satıştan düşer. */
export function pauseImpact(slot: { minSelect: number; usedBy: { name: string; alternativeGroup: string | null }[] }): string {
  if (!slot.usedBy.length) return 'Hiçbir menüde kullanılmıyor.';
  const names = slot.usedBy.map((u) => u.name).slice(0, 5).join(', ') + (slot.usedBy.length > 5 ? '…' : '');
  if (slot.minSelect === 0) return `İsteğe bağlı bölüm: ${names} satılmaya devam eder, bu adım sorulmaz.`;
  const alt = slot.usedBy.filter((u) => u.alternativeGroup);
  if (alt.length === slot.usedBy.length) return `Alternatif bölüm: ${names} diğer dalla satılır; bütün dallar kapalıysa satılamaz.`;
  return `Zorunlu bölüm: ${names} satış ekranından kalkar; eklenmek istenirse nedeni söylenir.`;
}
