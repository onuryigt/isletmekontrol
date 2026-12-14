/**
 * Bölüm detayında masa listesi (POS-3 geriye dönük, D3-1 / C·P3-03):
 * "Masalar (n)": ad, durum (Boş / Dolu / Temizlenecek), sandalye. Sürükleyerek
 * ya da klavyeyle (tutamakta Boşluk, oklar) sıralanır; sıra satış ekranındaki
 * listeye ve "Yerleşim sırası"na yansır. Krokiden kaldırılan (arşivlenen)
 * masalar ayrı listede görünür ve geri alınır; şubede aynı adlı etkin masa
 * varsa sunucu 409 ile nedenini söyler.
 */
import ChairOutlinedIcon from '@mui/icons-material/ChairOutlined';
import { Box, Button, FormControlLabel, Stack, Switch, Typography } from '@mui/material';
import { useState } from 'react';

import { ErrorAlert } from '../../../components/common';
import { SectionCard, StatusBadge } from '../../../components/ui';
import { useDs } from '../../../design/ds';
import type { AreaAdmin } from '../../../lib/posFloor';
import { POS_FLOOR_INVALIDATE } from '../../../lib/posPanel';
import { useAccountMutation } from '../../../lib/queries';
import { draggingSx, useSortable } from './Sortable';

type Row = AreaAdmin['tables'][number];

/** Panelde masanın durumu: açık adisyon varsa Dolu, ödenip temizlenmemişse Temizlenecek. */
export function tableStatus(t: Pick<Row, 'openTickets' | 'dirty'>): { label: string; status: 'info' | 'behind' | 'ontrack' } {
  if (t.openTickets > 0) return { label: t.openTickets > 1 ? `Dolu · ${t.openTickets} adisyon` : 'Dolu', status: 'info' };
  if (t.dirty) return { label: 'Temizlenecek', status: 'behind' };
  return { label: 'Boş', status: 'ontrack' };
}

/** `dirty`: krokide kaydedilmemiş değişiklik var; geri alma yerleşimi değiştirdiği için o sırada kapalı. */
export function AreaTables({ area, dirty }: { area: AreaAdmin; dirty?: boolean }) {
  const ds = useDs();
  const [showArchived, setShowArchived] = useState(false);
  const reorder = useAccountMutation((api, ids: string[]) => api.put(`/pos/areas/${area.id}/tables/order`, { ids }), POS_FLOOR_INVALIDATE);
  const restore = useAccountMutation((api, id: string) => api.patch<AreaAdmin>(`/pos/tables/${id}`, { archived: false }), POS_FLOOR_INVALIDATE);
  const sort = useSortable<Row>({ items: area.tables, getId: (t) => t.id, getLabel: (t) => t.name, onReorder: (ids) => reorder.mutateAsync(ids) });
  const archived = area.archivedTables ?? [];
  const seats = area.tables.reduce((s, t) => s + t.seats, 0);

  return (
    <SectionCard
      title={`Masalar (${area.tables.length})`}
      subtitle={area.tables.length ? `${seats} sandalye · satış ekranında liste bu sırayla gelir` : undefined}
    >
      {sort.live}
      <ErrorAlert error={reorder.error ?? restore.error} />
      {area.tables.length === 0 ? (
        <Box sx={{ py: 2, px: 1.5, bgcolor: ds.surface2, borderRadius: 2, border: `1px dashed ${ds.line2}` }}>
          <Typography sx={{ fontWeight: 600, fontSize: 14 }}>Bu bölümde masa yok</Typography>
          <Typography sx={{ fontSize: 13, color: ds.ink2, mt: 0.25 }}>Aşağıdaki krokide "Masa ekle" ya da "Toplu masa ekle" ile masaları ekleyip kaydedin; burada listelenirler.</Typography>
        </Box>
      ) : (
        <Box component="ol" aria-label={`${area.name} masaları`} sx={{ listStyle: 'none', p: 0, m: 0, display: 'grid', gap: 0.5, gridTemplateColumns: { xs: '1fr', sm: 'repeat(auto-fill, minmax(260px, 1fr))' } }}>
          {sort.ordered.map((t, i) => {
            const st = tableStatus(t);
            return (
              <Box
                key={t.id}
                component="li"
                {...sort.rowProps(t)}
                aria-label={`${i + 1}. ${t.name}, ${st.label}, ${t.seats} sandalye`}
                sx={{ display: 'flex', alignItems: 'center', gap: 1, minHeight: 48, px: 0.5, borderRadius: 2, border: `1px solid ${ds.line}`, bgcolor: ds.surface, ...draggingSx }}
              >
                {area.tables.length > 1 && sort.handle(t)}
                <Typography component="span" sx={{ fontSize: 12, color: ds.ink3, width: 20, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }} aria-hidden>
                  {i + 1}
                </Typography>
                <Typography component="span" sx={{ fontWeight: 600, fontSize: 14, flex: 1, minWidth: 0 }} noWrap>
                  {t.name}
                </Typography>
                <StatusBadge status={st.status} label={st.label} />
                <Typography component="span" sx={{ fontSize: 12, color: ds.ink2, display: 'inline-flex', alignItems: 'center', gap: 0.25, minWidth: 36, pr: 1 }} aria-hidden>
                  <ChairOutlinedIcon sx={{ fontSize: 14 }} />
                  {t.seats}
                </Typography>
              </Box>
            );
          })}
        </Box>
      )}
      {archived.length > 0 && (
        <Box sx={{ mt: 1.5, pt: 1, borderTop: `1px solid ${ds.line}` }}>
          <FormControlLabel control={<Switch size="small" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} />} label={`Arşivdeki masalar (${archived.length})`} sx={{ ml: 0 }} />
          {showArchived && (
            <Stack component="ul" spacing={0.5} aria-label="Arşivdeki masalar" sx={{ listStyle: 'none', p: 0, m: 0 }}>
              {archived.map((t) => (
                <Stack key={t.id} component="li" direction="row" alignItems="center" spacing={1} sx={{ px: 1, minHeight: 44 }}>
                  <Typography sx={{ fontSize: 14, color: ds.ink2, flex: 1 }}>{t.name}</Typography>
                  <Typography sx={{ fontSize: 12, color: ds.ink3 }}>{t.seats} sandalye</Typography>
                  <Button size="small" disabled={restore.isPending || dirty} onClick={() => restore.mutate(t.id)} aria-label={`${t.name} masasını arşivden geri al`}>
                    Geri al
                  </Button>
                </Stack>
              ))}
            </Stack>
          )}
          {showArchived && (
            <Typography sx={{ fontSize: 12, color: dirty ? ds.warn : ds.ink3, mt: 0.5 }}>
              {dirty ? 'Geri almak için önce krokideki değişiklikleri kaydedin ya da vazgeçin.' : 'Geri alınan masa eski yerine (doluysa krokideki ilk boş hücreye) döner.'}
            </Typography>
          )}
        </Box>
      )}
    </SectionCard>
  );
}
