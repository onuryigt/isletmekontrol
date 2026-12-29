/** Platform panelinden alınan ürün listesini okur, adla eşleşmeyi önerir; kişi görüp onaylayınca kaydeder. */
import { Alert, Autocomplete, Box, Button, Checkbox, Chip, createFilterOptions, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, MenuItem, Stack, TablePagination, TextField, ToggleButton, ToggleButtonGroup, Typography } from '@mui/material';
import { useMemo, useRef, useState } from 'react';

import { ErrorAlert } from '../../../../components/common';
import { t, tx } from '../../../../i18n';
import { guessMappingColumns, mapCode, mappingRows, type MappingResult, type MappingSuggestion, type MappingTarget, MAX_MAPPING_ROWS, platformLabel, saveMappings, suggestMappings } from '../../../../lib/deliveryPlatforms';
import { fmtNumber } from '../../../../lib/format';
import { useAccountMutation } from '../../../../lib/queries';
import { parseCsv, readSheetFile, type Table as SheetTable } from '../../../../lib/sheet';

const MATCH: Record<MappingSuggestion['match'], { label: string; color: 'success' | 'warning' | 'default' }> = {
  MAPPED: { label: tx('Zaten bağlı'), color: 'default' },
  EXACT: { label: tx('Ad aynı'), color: 'success' },
  CLOSE: { label: tx('Ad benziyor'), color: 'warning' },
  NONE: { label: tx('Benzeri yok'), color: 'warning' },
};
type Row = MappingSuggestion & { on: boolean; pick: MappingTarget | null };
const PAGE = 20;
const filterOptions = createFilterOptions<MappingTarget>({ limit: 50, stringify: (o) => `${o.group ?? ''} ${o.name}` });
const nameOf = (x: MappingTarget) => (x.group ? `${x.group}: ${x.name}` : x.name);
/** Değişmeyen bağ gönderilmez. */
const changed = (r: Row) => r.on && !!r.pick && !(r.match === 'MAPPED' && r.pick.id === r.target?.id);

export function MappingImportDialog({ branchId, platform, targets, onClose, onDone }: { branchId: string; platform: string; targets: MappingTarget[]; onClose(): void; onDone(r: MappingResult): void }) {
  const [option, setOption] = useState(false);
  const [text, setText] = useState('');
  const [table, setTable] = useState<SheetTable | null>(null);
  const [cols, setCols] = useState({ code: 0, name: 1, header: false });
  const [fileError, setFileError] = useState<unknown>(null);
  const [fileName, setFileName] = useState('');
  const file = useRef<HTMLInputElement>(null);
  const [rows, setRows] = useState<Row[] | null>(null);
  const [todo, setTodo] = useState(false);
  const [page, setPage] = useState(0);
  const parsed = useMemo(() => (table ? mappingRows(table, cols) : { rows: [], skipped: 0 }), [table, cols]);
  const list = parsed.rows;
  const load = (next: SheetTable | null) => {
    setTable(next);
    if (next) setCols(guessMappingColumns(next[0]));
  };
  const suggest = useAccountMutation((api, _: void) => suggestMappings(api, branchId, platform, list.map((r) => ({ ...r, ...(option ? { option: true as const } : {}) }))), []);
  const picked = (rows ?? []).filter(changed);
  const save = useAccountMutation((api, _: void) => saveMappings(api, branchId, platform, picked.map((r) => mapCode(r.code, r.pick!))), ['delivery-platform-mappings']);
  const busy = suggest.isPending || save.isPending;
  const options = useMemo(() => targets.filter((x) => x.kind === (option ? 'OPTION' : 'ITEM')), [targets, option]);
  const edit = (codes: string[], patch: Partial<Row>) => {
    save.reset();
    setRows((old) => old!.map((r) => (codes.includes(r.code) ? { ...r, ...patch } : r)));
  };
  const attention = (rows ?? []).filter((r) => r.match === 'CLOSE' || r.match === 'NONE');
  const shown = todo ? attention : (rows ?? []);
  const width = table?.[0]?.length ?? 0;
  const column = (key: 'code' | 'name', label: string) => (
    <TextField select size="small" label={label} value={cols[key] < width ? cols[key] : ''} onChange={(e) => setCols({ ...cols, [key]: Number(e.target.value) })} sx={{ minWidth: 180 }}>
      {Array.from({ length: width }, (_, i) => (
        <MenuItem key={i} value={i}>
          {t('{n}. sütun', { n: i + 1 })}
          {table?.[0]?.[i] != null ? ` · ${String(table[0][i]).slice(0, 40)}` : ''}
        </MenuItem>
      ))}
    </TextField>
  );
  return (
    <Dialog open onClose={busy ? undefined : onClose} maxWidth="md" fullWidth>
      <DialogTitle>{t('{platform}: listeden eşle', { platform: platformLabel(platform) })}</DialogTitle>
      <DialogContent>
        {!rows ? (
          <Stack spacing={2} sx={{ mt: 1 }}>
            <Typography variant="body2" color="text.secondary">
              {t('Platform panelinden indirdiğiniz ürün listesini yükleyin ya da kod ve ad sütunlarını kopyalayıp yapıştırın. Siz onaylamadan hiçbir şey kaydedilmez.')}
            </Typography>
            <ToggleButtonGroup exclusive size="small" value={option ? 'OPTION' : 'ITEM'} onChange={(_, v: string | null) => v && setOption(v === 'OPTION')} aria-label={t('Listede ne var')} sx={{ '& button': { minHeight: 44 } }}>
              <ToggleButton value="ITEM">{t('Ürünler')}</ToggleButton>
              <ToggleButton value="OPTION">{t('Seçenekler')}</ToggleButton>
            </ToggleButtonGroup>
            <Stack direction="row" spacing={1} alignItems="center" useFlexGap flexWrap="wrap">
              <Button variant="outlined" sx={{ minHeight: 44 }} onClick={() => file.current?.click()}>{t('Dosya seç (Excel, CSV)')}</Button>
              {fileName && <Typography variant="body2" sx={{ overflowWrap: 'anywhere' }}>{fileName}</Typography>}
            </Stack>
            <input
              ref={file}
              type="file"
              hidden
              accept=".xlsx,.csv,.txt"
              aria-label={t('Ürün listesi dosyası')}
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = '';
                if (!f) return;
                setFileError(null);
                setText('');
                setFileName(f.name);
                readSheetFile(f).then(load, (err: unknown) => {
                  load(null);
                  setFileError(err);
                });
              }}
            />
            <ErrorAlert error={fileError} />
            <TextField
              label={t('Listeyi yapıştırın')}
              value={text}
              multiline
              minRows={4}
              maxRows={10}
              placeholder={'P-1;Kıymalı pide'} // i18n-ignore: biçim örneği
              onChange={(e) => {
                setText(e.target.value);
                setFileName('');
                setFileError(null);
                load(e.target.value.trim() ? parseCsv(e.target.value) : null);
              }}
            />
            {table && (
              <>
                {width > 1 && (
                  <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} useFlexGap flexWrap="wrap">
                    {column('code', t('Kod sütunu'))}
                    {column('name', t('Ad sütunu'))}
                    <FormControlLabel control={<Checkbox checked={cols.header} onChange={(_, on) => setCols({ ...cols, header: on })} />} label={t('İlk satır başlık')} />
                  </Stack>
                )}
                {width < 2 || cols.code === cols.name ? (
                  <Alert severity="warning">{t('Kod ve ad ayrı sütunlarda olmalı.')}</Alert>
                ) : (
                  <Typography variant="body2">
                    {t('Okunan satır: {n}', { n: fmtNumber(list.length) })}
                    {parsed.skipped > 0 && ` · ${t('Kodu ya da adı eksik veya yinelenen satır: {n}', { n: fmtNumber(parsed.skipped) })}`}
                  </Typography>
                )}
                {list.length > MAX_MAPPING_ROWS && <Alert severity="warning">{t('Bir seferde en çok {n} satır eşlenir. Listeyi bölerek yükleyin.', { n: fmtNumber(MAX_MAPPING_ROWS) })}</Alert>}
              </>
            )}
            <ErrorAlert error={suggest.error} />
          </Stack>
        ) : (
          <Stack spacing={2} sx={{ mt: 1 }}>
            <Typography variant="body2" color="text.secondary">{t('Adı aynı olanlar seçili geldi. Benzeyenleri kontrol edip işaretleyin, bulunamayanlara ürün seçin.')}</Typography>
            <FormControlLabel
              control={<Checkbox checked={todo} onChange={(_, on) => { setTodo(on); setPage(0); }} />}
              label={t('Yalnız bakılacakları göster ({n})', { n: fmtNumber(attention.length) })}
            />
            <Stack component="ul" spacing={0} sx={{ listStyle: 'none', p: 0, m: 0 }} aria-label={t('Eşleme önerileri')}>
              {shown.slice(page * PAGE, (page + 1) * PAGE).map((r) => (
                <Box component="li" key={r.code} sx={{ py: 1.5, borderBottom: 1, borderColor: 'divider' }}>
                  <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} alignItems={{ sm: 'center' }}>
                    <Stack direction="row" alignItems="center" sx={{ flex: 1, minWidth: 0 }}>
                      <Checkbox checked={r.on} disabled={!r.pick || busy} onChange={(_, on) => edit([r.code], { on })} slotProps={{ input: { 'aria-label': t('{ad} seç', { ad: r.name }) } }} />
                      <Box sx={{ minWidth: 0 }}>
                        <Typography variant="body2" sx={{ fontWeight: 500, overflowWrap: 'anywhere' }}>{r.name}</Typography>
                        <Typography variant="caption" color="text.secondary"><bdi>{r.code}</bdi></Typography>{' '}
                        <Chip size="small" variant="outlined" color={MATCH[r.match].color} label={t(MATCH[r.match].label)} />
                      </Box>
                    </Stack>
                    <Autocomplete
                      size="small"
                      sx={{ width: { xs: '100%', sm: 320 } }}
                      options={r.candidates.length ? [...r.candidates, ...options.filter((o) => !r.candidates.some((c) => c.id === o.id))] : options}
                      filterOptions={filterOptions}
                      getOptionLabel={nameOf}
                      getOptionKey={(o) => o.id}
                      isOptionEqualToValue={(a, b) => a.id === b.id}
                      value={r.pick}
                      disabled={busy}
                      onChange={(_, v) => edit([r.code], { pick: v, on: !!v })}
                      renderInput={(p) => <TextField {...p} label={t('{ad} için kendi ürününüz', { ad: r.name })} />}
                    />
                  </Stack>
                  {r.alike.length > 0 && r.pick && (
                    <Button size="small" sx={{ minHeight: 44 }} disabled={busy} onClick={() => edit([r.code, ...r.alike], { pick: r.pick, on: true })}>
                      {t('Aynı adlı öteki kodlara da uygula ({n})', { n: fmtNumber(r.alike.length) })}
                    </Button>
                  )}
                </Box>
              ))}
            </Stack>
            {shown.length > PAGE && (
              <TablePagination component="div" count={shown.length} page={page} onPageChange={(_, p) => setPage(p)} rowsPerPage={PAGE} rowsPerPageOptions={[PAGE]} />
            )}
            <ErrorAlert error={save.error} />
          </Stack>
        )}
      </DialogContent>
      <DialogActions sx={{ flexWrap: 'wrap', gap: 1 }}>
        {rows && <Button disabled={busy} onClick={() => { setRows(null); setPage(0); setTodo(false); save.reset(); }}>{t('Geri')}</Button>}
        <Button disabled={busy} onClick={onClose}>{t('Vazgeç')}</Button>
        {rows ? (
          <Button variant="contained" disabled={busy || !picked.length} onClick={() => save.mutate(undefined, { onSuccess: onDone })}>
            {t('Seçilenleri bağla ({n})', { n: fmtNumber(picked.length) })}
          </Button>
        ) : (
          <Button
            variant="contained"
            disabled={busy || !list.length || list.length > MAX_MAPPING_ROWS || cols.code === cols.name}
            onClick={() => suggest.mutate(undefined, { onSuccess: (r) => setRows(r.rows.map((x) => ({ ...x, pick: x.target, on: x.match === 'EXACT' }))) })}
          >
            {t('Eşleşmeleri bul')}
          </Button>
        )}
      </DialogActions>
    </Dialog>
  );
}
