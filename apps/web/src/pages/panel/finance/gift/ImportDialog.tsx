/** Basılmış kartları Excel ya da CSV dosyasından ekler. Ya hepsi eklenir ya hiçbiri. */
import { Alert, Box, Button, Stack, Typography } from '@mui/material';
import { useState } from 'react';

import { ApiError } from '../../../../api/client';
import { ColumnMapper, type ColumnMapping, duplicateColumns, mappedRows, type MapField, missingRequired, sampleRow } from '../../../../components/ColumnMapper';
import { buildXlsx, toExportTable } from '../../../../components/table/exportTable';
import { t } from '../../../../i18n';
import { saveBlob } from '../../../../lib/download';
import { fmtMoney, fmtNumber } from '../../../../lib/format';
import { GIFT_BATCH_MAX, GIFT_INVALIDATE, GIFT_ROOT, type GiftBatch, type GiftGroup, importRows } from '../../../../lib/giftCards';
import { useAccountMutation, useOnce } from '../../../../lib/queries';
import { useRequestId } from '../../../../lib/requestId';
import { readSheetFile, type Table } from '../../../../lib/sheet';
import { FormDialog, useExpiry } from './GroupDialogs';

const SHOWN = 10;
/** Dosyanın kendi başlıkları kullanıcının dilinde olabilir; tahmin bilinen Türkçe ve İngilizce adlardan. */
const GUESS: Record<string, RegExp> = { number: /kart\s*(no|num)|numara|card|barkod|^no$/i, holderName: /sahib|^ad|isim|müşteri|name|holder/i, phone: /tel|gsm|phone|mobile/i, amount: /bakiye|tutar|balance|amount/i };

function guess(headers: Table[number], fields: MapField[]): ColumnMapping {
  const used = new Set<number>();
  return Object.fromEntries(fields.flatMap((f) => {
    const i = headers.findIndex((h, k) => !used.has(k) && GUESS[f.key].test(String(h ?? '').trim()));
    if (i < 0) return [];
    used.add(i);
    return [[f.key, i]];
  }));
}

export function ImportDialog({ group: g, onClose }: { group: GiftGroup; onClose(): void }) {
  const fields: MapField[] = [
    { key: 'number', label: t('Kart numarası'), required: true },
    { key: 'holderName', label: t('Kart sahibi') },
    { key: 'phone', label: t('Telefon') },
    ...(g.dailyAmount === null ? [{ key: 'amount', label: t('Bakiye'), hint: t('Bedelsiz ilk bakiye, TL') }] : []),
  ];
  const [file, setFile] = useState<{ name: string; table: Table; lines: number[] } | null>(null);
  const [mapping, setMapping] = useState<ColumnMapping>({});
  const [readError, setReadError] = useState<unknown>(null);
  const expiry = useExpiry(g);
  const requestId = useRequestId();
  const save = useAccountMutation((api, body: object) => api.post<GiftBatch>(`${GIFT_ROOT}/cards/import`, { requestId: requestId(body), ...body }), GIFT_INVALIDATE);
  const once = useOnce(save);

  const open = async (f: File) => {
    save.reset(); setReadError(null); setFile(null);
    try {
      const source = { lines: [] as number[] };
      const table = await readSheetFile(f, undefined, source);
      setFile({ name: f.name, table, lines: source.lines });
      setMapping(guess(table[0] ?? [], fields));
    } catch (e) { setReadError(e); }
  };
  const template = () => saveBlob(new Blob([buildXlsx(toExportTable(t('Hediye kartları'), fields.map((f) => ({ header: f.label, value: () => null })), [] as object[]))]), 'hediye-karti-sablonu.xlsx');

  const mapped = file && !missingRequired(fields, mapping).length && !duplicateColumns(fields, mapping).length;
  const rows = mapped ? importRows(mappedRows(file.table, mapping).map((r) => ({ ...r, row: file.lines[r.row - 1] ?? r.row }))) : [];
  const wrong = rows.filter((r) => r.problem);
  const many = rows.length > GIFT_BATCH_MAX;
  const total = rows.reduce((a, r) => a + (r.card.amount || 0), 0);
  // Sunucu satırı listedeki sırasıyla bildirir; kişi dosyadaki satırı arar.
  const refused = save.error instanceof ApiError ? (save.error.details as { rows?: number[] } | undefined)?.rows ?? [] : [];
  const list = (label: string, items: string[]) => (
    <Box component="ul" aria-label={label} sx={{ m: 0, pl: 2.5 }}>{items.slice(0, SHOWN).map((x) => <li key={x}>{x}</li>)}{items.length > SHOWN && <li>{t('ve {n} satır daha', { n: fmtNumber(items.length - SHOWN) })}</li>}</Box>
  );
  return (
    <FormDialog title={t('{ad}: dosyadan kart ekle', { ad: g.name })} submitLabel={rows.length ? t('{n} kartı ekle', { n: fmtNumber(rows.length) }) : t('Kartları ekle')} busy={save.isPending} error={readError ?? save.error} onClose={onClose}
      disabled={!rows.length || wrong.length > 0 || many || !expiry.ok}
      done={save.data && <Alert severity="success">{t('{n} kart eklendi.', { n: fmtNumber(save.data.count) })}</Alert>}
      onSubmit={() => once({ groupId: g.id, cards: rows.map((r) => r.card), ...expiry.body })}>
      <Typography>{t('Elinizdeki basılmış kartların numaralarını Excel ya da CSV dosyasından ekleyin. Dosyada hata varsa hiçbir kart eklenmez.')}</Typography>
      <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" alignItems="center">
        <Button variant="outlined" component="label">{file ? t('Başka dosya seç') : t('Dosya seç')}<input hidden type="file" accept=".xlsx,.csv" aria-label={t('Kart dosyası')} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void open(f); }} /></Button>
        <Button onClick={template}>{t('Örnek dosyayı indir')}</Button>
        {file && <Typography variant="body2" sx={{ overflowWrap: 'anywhere' }}>{file.name}</Typography>}
      </Stack>
      {file && <ColumnMapper headers={file.table[0] ?? []} sample={sampleRow(file.table)} fields={fields} mapping={mapping} onChange={setMapping} />}
      {mapped && !rows.length && <Alert severity="warning">{t('Dosyada kart satırı yok.')}</Alert>}
      {many && <Alert severity="error">{t('Bir seferde en çok {n} kart eklenir. Dosyayı bölün.', { n: fmtNumber(GIFT_BATCH_MAX) })}</Alert>}
      {wrong.length > 0 && <Alert severity="error">{t('{n} satır düzeltilmeli:', { n: fmtNumber(wrong.length) })}{list(t('Hatalı satırlar'), wrong.map((r) => t('Satır {n}: {neden}', { n: r.row, neden: r.problem! })))}</Alert>}
      {refused.length > 0 && <Alert severity="error">{t('Kabul edilmeyen satırlar:')}{list(t('Kabul edilmeyen satırlar'), refused.map((i) => `${t('Satır {n}', { n: rows[i - 1]?.row ?? i })}: ${rows[i - 1]?.card.number ?? ''}`))}</Alert>}
      {rows.length > 0 && !wrong.length && total > 0 && <Alert severity="info">{t('Toplam {tutar} bedelsiz bakiye verilecek.', { tutar: fmtMoney(total) })}</Alert>}
      {expiry.field}
    </FormDialog>
  );
}
