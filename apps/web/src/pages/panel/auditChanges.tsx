/** İşlem kaydında değişen alanlar: eski ve yeni değer. docs/sozlesme/islem-kaydi-ayrintisi.md */
import { Box, Button, Typography } from '@mui/material';
import { useId, useState } from 'react';

import type { AuditChangeRow, AuditTrailItem } from '../../api/phase54';
import { t } from '../../i18n';
import { platformLabel } from '../../lib/deliveryPlatforms';
import { fmtDate, fmtDateTime, fmtMoney, fmtNumber, fmtPct } from '../../lib/format';
import { weekdayName } from '../../lib/leaveTerms';
import { srOnly } from './srOnly';

/** Bu sayıya kadar olan değişiklik satırda açık durur; fazlası düğmeyle açılır. */
const INLINE = 3;

const plain = (v: unknown) => typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean';

/** Ham değer okunur metne; nesne olduğu gibi yazılmaz. `currency` `null` ise tutar birimsiz yazılır. */
export function auditValue(c: AuditChangeRow, side: 'from' | 'to', currency: string | null = 'TRY'): string {
  const text = side === 'from' ? c.fromText : c.toText;
  if (text) return text;
  const v = c[side];
  if (v === null || v === undefined || v === '' || (Array.isArray(v) && !v.length)) {
    if (c.kind === 'money' && c.branchId && c.field === 'price') return t('Merkez fiyatı');
    return c.field === 'permission' ? t('Yok') : t('Boş');
  }
  if (Array.isArray(v)) {
    if (!v.every(plain)) return t('Kayıt: {n}', { n: v.length });
    if (c.field === 'weekdays') return v.map((d) => weekdayName(Number(d)) || String(d)).join(', ');
    return v.map(String).join(', ');
  }
  if (typeof v === 'boolean') return v ? t('Evet') : t('Hayır');
  if (typeof v === 'number') {
    if (c.kind === 'money') return currency ? fmtMoney(v, currency) : fmtNumber(v / 100);
    if (c.kind === 'rateBp') return fmtPct(v / 100, 2);
    if (c.kind === 'percent') return fmtPct(v, 2);
    return fmtNumber(v, 3);
  }
  if (typeof v !== 'string') return t('Ayrıntılı değer');
  if (c.kind === 'date' && Number.isFinite(Date.parse(v))) return v.length > 10 ? fmtDateTime(v) : fmtDate(v);
  return v;
}

function Change({ c, currency }: { c: AuditChangeRow; currency: string | null }) {
  const where = [c.item, c.branchName, c.channel && platformLabel(c.channel)].filter(Boolean).join(' · ');
  return (
    <Box component="li" sx={{ overflowWrap: 'anywhere' }}>
      {where && <Box component="span" sx={{ color: 'text.secondary' }}>{where}, </Box>}
      {c.label}:{' '}
      <Box component="span" sx={srOnly}>{t('eski değer')} </Box>
      <Box component="del" sx={{ color: 'text.secondary' }}>{auditValue(c, 'from', currency)}</Box>{' '}
      <Box component="span" sx={srOnly}>{t('yeni değer')} </Box>
      <Box component="ins" sx={{ textDecoration: 'none', fontWeight: 600 }}>{auditValue(c, 'to', currency)}</Box>
    </Box>
  );
}

export function AuditChanges({ item, currencyOf }: { item: AuditTrailItem; currencyOf(branchId: string | null | undefined): string | null }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const changes = item.changes ?? [];
  if (!changes.length) return null;
  const own = typeof item.meta?.currency === 'string' ? item.meta.currency : null;
  const collapsible = changes.length > INLINE;
  const more = Math.max(0, (item.changesTotal ?? changes.length) - changes.length);
  return (
    <Box sx={{ mt: 0.5 }}>
      {collapsible && (
        <Button size="small" sx={{ minHeight: 44, px: 0.5 }} aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>
          {open ? t('Değişiklikleri gizle') : t('Değişiklikleri göster ({n})', { n: item.changesTotal ?? changes.length })}
        </Button>
      )}
      {(open || !collapsible) && (
        <Typography id={id} component="ul" variant="body2" sx={{ m: 0, paddingInlineStart: 2 }}>
          {changes.map((c, i) => (
            <Change key={i} c={c} currency={own ?? currencyOf(c.branchId ?? item.branch?.id)} />
          ))}
          {more > 0 && <li>{t('ve {n} satır daha', { n: more })}</li>}
        </Typography>
      )}
    </Box>
  );
}
