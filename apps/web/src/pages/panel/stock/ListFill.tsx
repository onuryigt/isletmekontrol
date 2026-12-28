/** Sipariş ve talep formlarında "Hazır listeden doldur". */
import PlaylistAddIcon from '@mui/icons-material/PlaylistAdd';
import { Alert, Button, ListItemText, Menu, MenuItem, Stack } from '@mui/material';
import { useState } from 'react';

import { ConfirmDialog, ErrorAlert } from '../../../components/common';
import { type ProductListDetail, type ProductListLine, productListPath, useProductLists } from '../../../lib/productLists';
import { useAccountMutation } from '../../../lib/queries';
import { t } from '../../../i18n';

export interface ListFillProps {
  businessId: string | undefined;
  /** Eldeki miktarın okunacağı depo. */
  warehouseId?: string;
  /** Formda zaten seçili ürünler; ikinci kez eklenmez. */
  present: string[];
  /** Forma eklenebilecek ürünler; verilmezse hepsi. */
  allowed?: (line: ProductListLine) => boolean;
  onLines(lines: ProductListLine[]): void;
}

export function ListFill({ businessId, warehouseId, present, allowed, onLines }: ListFillProps) {
  const lists = useProductLists(businessId);
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const [ask, setAsk] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const read = useAccountMutation((api, id: string) => api.get<ProductListDetail>(productListPath(id, warehouseId)), []);
  // İşletme değişince eski işletmenin listeleri bir an bile önerilmez.
  const items = (lists.isPlaceholderData ? [] : (lists.data?.items ?? [])).filter((l) => !l.archived);
  if (!items.length) return null;

  const fill = (id: string) => {
    setAsk(null);
    setDone(null);
    read.mutate(id, {
      onSuccess: (list) => {
        const open = list.lines.filter((l) => !allowed || allowed(l));
        const fresh = open.filter((l) => !present.includes(l.productId));
        if (fresh.length) onLines(fresh);
        const notes = [
          open.length > fresh.length && t('{n} ürün zaten formdaydı.', { n: open.length - fresh.length }),
          list.lines.length > open.length && t('{n} ürün bu depodan istenemiyor.', { n: list.lines.length - open.length }),
          fresh.some((l) => l.quantity === null) && t('Miktarı boş kalan ürünler gönderilmez.'),
        ].filter(Boolean);
        setDone([t('"{liste}" listesinden {n} ürün eklendi.', { liste: list.name, n: fresh.length }), ...notes].join(' '));
      },
    });
  };

  return (
    <Stack spacing={1} alignItems="flex-start">
      <Button size="small" startIcon={<PlaylistAddIcon />} onClick={(e) => setAnchor(e.currentTarget)} disabled={read.isPending} aria-haspopup="menu">
        {t('Hazır listeden doldur')}
      </Button>
      <Menu anchorEl={anchor} open={!!anchor} onClose={() => setAnchor(null)} slotProps={{ list: { 'aria-label': t('Hazır listeler') } }}>
        {items.map((l) => (
          <MenuItem
            key={l.id}
            onClick={() => {
              setAnchor(null);
              if (present.length) setAsk(l.id);
              else fill(l.id);
            }}
          >
            <ListItemText primary={l.name} secondary={t('{n} ürün', { n: l.productCount })} />
          </MenuItem>
        ))}
      </Menu>
      {done && (
        <Alert severity="info" onClose={() => setDone(null)}>
          {done}
        </Alert>
      )}
      <ErrorAlert error={read.error} />
      {ask && (
        <ConfirmDialog
          open
          title={t('Liste eklensin mi?')}
          text={t('Formdaki satırlar kalır. Listede olup formda olmayan ürünler sona eklenir.')}
          confirmLabel={t('Ekle')}
          onConfirm={() => fill(ask)}
          onClose={() => setAsk(null)}
        />
      )}
    </Stack>
  );
}
