/** Raporda görünecek sütunlar: tabloya, indirilen dosyaya ve raporun aboneliğine aynı seçim uygulanır. */
import ViewColumnOutlinedIcon from '@mui/icons-material/ViewColumnOutlined';
import { Alert, Button, Checkbox, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, FormGroup, Stack, Typography } from '@mui/material';
import { useState } from 'react';

import { t } from '../../../i18n';
import { productKeys, productsParam, type ReportCol } from '../../../lib/salesReports';

export function ColumnsButton({ columns, value, onChange }: { columns: ReportCol[]; value: string | null; onChange(v: string | undefined): void }) {
  const [draft, setDraft] = useState<Set<string> | null>(null);
  const picked = productKeys(value);
  const rest = columns.slice(1);
  if (rest.length < 2) return null;
  const shown = picked.length ? rest.filter((c) => picked.includes(c.key)).length + 1 : columns.length;
  const start = () => setDraft(new Set(picked.length ? picked : columns.map((c) => c.key)));
  const toggle = (key: string, on: boolean) =>
    setDraft((prev) => {
      const next = new Set(prev);
      if (on) next.add(key);
      else next.delete(key);
      return next;
    });
  const chosen = draft ? rest.filter((c) => draft.has(c.key)) : [];
  const apply = () => {
    onChange(chosen.length === rest.length ? undefined : productsParam([columns[0], ...chosen].map((c) => c.key)));
    setDraft(null);
  };
  return (
    <>
      <Button size="small" variant="outlined" startIcon={<ViewColumnOutlinedIcon />} onClick={start} aria-haspopup="dialog">
        {picked.length ? t('Sütunlar ({secili}/{toplam})', { secili: shown, toplam: columns.length }) : t('Sütunlar')}
      </Button>
      {draft && (
        <Dialog open onClose={() => setDraft(null)} maxWidth="xs" fullWidth>
          <DialogTitle>{t('Sütunları seçin')}</DialogTitle>
          <DialogContent dividers>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
              {t('Seçim tabloda ve indirdiğiniz dosyada geçerlidir. İlk sütun hep kalır.')}
            </Typography>
            <Stack direction="row" spacing={1} sx={{ mb: 0.5 }}>
              <Button size="small" onClick={() => setDraft(new Set(columns.map((c) => c.key)))}>{t('Tümünü seç')}</Button>
              <Button size="small" onClick={() => setDraft(new Set())}>{t('Seçimi temizle')}</Button>
            </Stack>
            <FormGroup>
              <FormControlLabel disabled control={<Checkbox checked />} label={columns[0].label} />
              {rest.map((c) => (
                <FormControlLabel key={c.key} control={<Checkbox checked={draft.has(c.key)} onChange={(e) => toggle(c.key, e.target.checked)} />} label={c.label} />
              ))}
            </FormGroup>
            {chosen.length === 0 && <Alert severity="info">{t('En az bir sütun seçin.')}</Alert>}
          </DialogContent>
          <DialogActions>
            <Button onClick={() => setDraft(null)}>{t('Vazgeç')}</Button>
            <Button variant="contained" disabled={chosen.length === 0} onClick={apply}>{t('Uygula')}</Button>
          </DialogActions>
        </Dialog>
      )}
    </>
  );
}
