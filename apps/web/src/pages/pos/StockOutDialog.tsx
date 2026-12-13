/**
 * POS-3: "Tükendi" yönetimi (POS_STOCK_OUT). Kategori sekmeleri ve arama;
 * ürün ve seçenek düzeyinde aç/kapa. Değişiklik bütün terminallere anında
 * yayılır (sunucu `menu` olayı, paket yeniden okunur).
 */
import { Alert, Box, Button, Chip, Dialog, DialogActions, DialogContent, DialogTitle, InputAdornment, Stack, Switch, Tab, Tabs, TextField, Typography } from '@mui/material';
import SearchIcon from '@mui/icons-material/Search';
import { useId, useMemo, useState } from 'react';

import { errorText } from '../../components/common';
import { useDs } from '../../design/ds';
import type { SalePackage } from '../../lib/pos';
import { searchKey } from './ui';

const ALL = '__all__';
const OUT = '__out__';

export function StockOutDialog({
  open,
  pkg,
  onClose,
  onToggle,
}: {
  open: boolean;
  pkg: SalePackage | null;
  onClose(): void;
  /** Sunucuya gönderir; hata fırlatırsa satırda gösterilir. */
  onToggle(target: { menuItemId: string } | { optionId: string }, out: boolean): Promise<void>;
}) {
  const ds = useDs();
  const titleId = useId();
  const [tab, setTab] = useState<string>(ALL);
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const groups = pkg?.optionGroups ?? [];
  const usedGroupIds = useMemo(() => new Set((pkg?.items ?? []).flatMap((i) => i.groupIds)), [pkg]);
  const query = searchKey(q);
  const items = useMemo(() => {
    const list = pkg?.items ?? [];
    return list.filter((i) => (tab === ALL || tab === OUT ? true : i.categoryId === tab) && (tab !== OUT || i.soldOut) && (!query || searchKey(i.name).includes(query)));
  }, [pkg, tab, query]);
  const options = useMemo(
    () =>
      groups
        .filter((g) => usedGroupIds.has(g.id))
        .flatMap((g) => g.options.map((o) => ({ g, o })))
        .filter(({ g, o }) => (tab === ALL || tab === OUT) && (tab !== OUT || o.soldOut) && (!query || searchKey(`${g.name} ${o.name}`).includes(query))),
    [groups, usedGroupIds, tab, query],
  );
  const outCount = (pkg?.items ?? []).filter((i) => i.soldOut).length + groups.reduce((n, g) => n + g.options.filter((o) => o.soldOut).length, 0);

  const toggle = async (key: string, target: { menuItemId: string } | { optionId: string }, out: boolean) => {
    setBusy(key);
    setError(null);
    try {
      await onToggle(target, out);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(null);
    }
  };

  return (
    <Dialog open={open} onClose={onClose} aria-labelledby={titleId} fullWidth maxWidth="md" PaperProps={{ sx: { height: { md: '80dvh' } } }}>
      <DialogTitle id={titleId} fontWeight={700}>
        Tükenen ürünler
      </DialogTitle>
      <Box sx={{ px: 3 }}>
        <TextField
          size="small"
          fullWidth
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Ürün ya da seçenek ara"
          inputProps={{ 'aria-label': 'Ürün ya da seçenek ara' }}
          InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> }}
        />
        <Tabs value={tab} onChange={(_, v) => setTab(v)} variant="scrollable" scrollButtons="auto" aria-label="Kategoriler" sx={{ mt: 1 }}>
          <Tab value={ALL} label="Tümü" />
          <Tab value={OUT} label={`Tükenenler (${outCount})`} />
          {(pkg?.categories ?? []).map((c) => (
            <Tab key={c.id} value={c.id} label={c.name} />
          ))}
        </Tabs>
      </Box>
      <DialogContent dividers>
        {error && (
          <Alert severity="error" role="alert" sx={{ mb: 1.5 }}>
            {error}
          </Alert>
        )}
        {!items.length && !options.length ? (
          <Typography color="text.secondary" sx={{ py: 4, textAlign: 'center' }}>
            {tab === OUT ? 'Tükendi işaretli ürün ya da seçenek yok.' : 'Eşleşen ürün yok.'}
          </Typography>
        ) : (
          <Stack spacing={2}>
            {items.length > 0 && (
              <Box component="ul" aria-label="Ürünler" sx={{ listStyle: 'none', m: 0, p: 0 }}>
                {items.map((i) => (
                  <Row key={i.id} name={i.name} out={!!i.soldOut} busy={busy === i.id} onChange={(v) => void toggle(i.id, { menuItemId: i.id }, v)} line={ds.line} crit={ds.crit} />
                ))}
              </Box>
            )}
            {options.length > 0 && (
              <Box>
                <Typography variant="overline" color="text.secondary">
                  Seçenekler
                </Typography>
                <Box component="ul" aria-label="Seçenekler" sx={{ listStyle: 'none', m: 0, p: 0 }}>
                  {options.map(({ g, o }) => (
                    <Row key={o.id} name={o.name} group={g.name} out={!!o.soldOut} busy={busy === o.id} onChange={(v) => void toggle(o.id, { optionId: o.id }, v)} line={ds.line} crit={ds.crit} />
                  ))}
                </Box>
              </Box>
            )}
          </Stack>
        )}
      </DialogContent>
      <DialogActions sx={{ px: 3 }}>
        <Typography variant="body2" color="text.secondary" sx={{ mr: 'auto' }}>
          Değişiklik bütün terminallere hemen yansır.
        </Typography>
        <Button onClick={onClose} variant="contained">
          Tamam
        </Button>
      </DialogActions>
    </Dialog>
  );
}

function Row({ name, group, out, busy, onChange, line, crit }: { name: string; group?: string; out: boolean; busy: boolean; onChange(v: boolean): void; line: string; crit: string }) {
  const id = useId();
  return (
    <Box component="li" sx={{ display: 'flex', alignItems: 'center', gap: 1, py: 0.75, borderBottom: `1px solid ${line}`, minHeight: 52 }}>
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Typography id={id} fontWeight={600} noWrap>
          {group ? `${group}: ` : ''}
          {name}
        </Typography>
      </Box>
      {out && <Chip size="small" label="Tükendi" sx={{ color: crit, fontWeight: 700 }} variant="outlined" />}
      <Switch checked={out} disabled={busy} onChange={(e) => onChange(e.target.checked)} inputProps={{ 'aria-labelledby': id, 'aria-label': `${group ? `${group}: ` : ''}${name} tükendi` }} />
    </Box>
  );
}
