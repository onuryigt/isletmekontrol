/** Uyarının dayandığı fişler ya da reçete satırları (docs/sozlesme/ana-sayfa-uyarilari.md); isteyince açılır. */
import { Box, Button, Link, Typography } from '@mui/material';
import { useId, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import type { AttentionItem, AttentionReceipt, AttentionRecipe } from '../../api/types';
import { t } from '../../i18n';
import { fmtDateTime, fmtDuration, fmtMoney, timeOf } from '../../lib/format';

const when = (iso: string) => (new Date(iso).toDateString() === new Date().toDateString() ? timeOf(iso) : fmtDateTime(iso));

/** İşi yapan kişi: dış kasa bildirmediyse bilinmiyor yazılır, yerine fişi açan konmaz. */
function personText(r: AttentionReceipt): string | null {
  if (r.kind === 'OPEN') return r.personName ? t('Garson: {ad}', { ad: r.personName }) : null;
  if (!r.personName) return t('yapan bilinmiyor');
  return r.kind === 'TREAT' ? t('İkram eden: {ad}', { ad: r.personName }) : t('İptal eden: {ad}', { ad: r.personName });
}

export function receiptLines(r: AttentionReceipt): { main: string; sub: string } {
  return {
    main: [fmtMoney(r.amount, r.currency), r.tableName, r.receiptNo && t('Fiş {no}', { no: r.receiptNo })].filter(Boolean).join(' · '),
    sub: [
      r.kind === 'CANCELLED_AFTER_CLOSE' && t('Kapandıktan sonra iptal'),
      personText(r),
      r.staffName && r.staffName !== r.personName && t('Fişi açan: {ad}', { ad: r.staffName }),
      when(r.at),
      r.kind === 'OPEN' && r.minutes !== null && t('{sure} açık', { sure: fmtDuration(r.minutes) }),
      r.reason,
    ]
      .filter(Boolean)
      .join(' · '),
  };
}

export function recipeLine(r: AttentionRecipe): string {
  const recete = [r.recipeName, r.optionName].filter(Boolean).join(' · ') + (r.recipeKind === 'SEMI' ? ` (${t('yarı mamul')})` : '');
  return r.reason === 'AMOUNT'
    ? t('{recete}: {urun} miktarı eski birimde kalmış. Reçeteyi açıp kaydedin.', { recete, urun: r.productName })
    : t('{recete}: {urun} {birim} olarak girilmiş, ürünün stok birimi {stok}.', { recete, urun: r.productName, birim: r.unit, stok: r.stockUnit });
}

export function AttentionDetails({ item }: { item: AttentionItem }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const receipts = item.receipts?.items ?? [];
  const recipes = item.recipes?.items ?? [];
  const shown = receipts.length + recipes.length;
  const total = (item.receipts ?? item.recipes)?.total ?? 0;
  if (!shown) return null;
  return (
    <>
      <Button size="small" aria-expanded={open} aria-controls={id} onClick={() => setOpen((v) => !v)} sx={{ px: 0, minWidth: 0, minHeight: { xs: 44, md: 32 } }}>
        {open ? t('Ayrıntıyı gizle') : receipts.length ? t('Fişleri göster ({n})', { n: total }) : t('Satırları göster ({n})', { n: total })}
      </Button>
      <Box id={id} hidden={!open}>
        {open && (
          <Box component="ul" sx={{ listStyle: 'none', m: 0, p: 0, overflowWrap: 'anywhere' }}>
            {receipts.map((r, i) => {
              const x = receiptLines(r);
              return (
                <Box component="li" key={`${r.saleId ?? r.ticketId}-${i}`} sx={{ py: 0.75 }}>
                  {r.link ? (
                    <Link component={RouterLink} to={r.link} variant="body2" sx={{ fontWeight: 500 }}>
                      {x.main}
                    </Link>
                  ) : (
                    <Typography variant="body2" sx={{ fontWeight: 500 }}>
                      {x.main}
                    </Typography>
                  )}
                  <Typography variant="caption" color="text.secondary" component="p" sx={{ m: 0 }}>
                    {x.sub}
                  </Typography>
                </Box>
              );
            })}
            {recipes.map((r, i) => (
              <Typography component="li" variant="body2" key={`${r.recipeId}-${r.productId}-${i}`} sx={{ py: 0.5 }}>
                {recipeLine(r)}
              </Typography>
            ))}
          </Box>
        )}
        {open && total > shown && (
          <Typography variant="caption" color="text.secondary" component="p" sx={{ m: 0 }}>
            {receipts.length ? t('ve {n} fiş daha', { n: total - shown }) : t('ve {n} satır daha', { n: total - shown })}
          </Typography>
        )}
      </Box>
    </>
  );
}
