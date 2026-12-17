import {
  Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, MenuItem,
  Stack, TextField, Typography,
} from '@mui/material';
import { useEffect, useRef, useState } from 'react';

import { ApiError } from '../../../api/client';
import { SectionCard } from '../../../components/ui';
import { saveBlob } from '../../../lib/download';
import type { PosUnitBranch } from '../../../lib/posPanel';
import { useSession } from '../../../lib/session';
import { readCustomerFile, SheetError } from '../../../lib/sheet';
import { batchSize, checkCustomerFile, customerFields, customerRows, customerSheet, fields, mappingError } from './customerSheet';

type Summary = {
  total: number;
  newCustomers: number;
  newAddresses: number;
  duplicates: number;
  issues: { row: number; message: string }[];
  token: string | null;
  committed: boolean;
};

function template() {
  const header = fields.map(key => customerFields[key][0]).join(';');
  saveBlob(new Blob(['\uFEFF', header, '\r\n'], { type: 'text/csv;charset=utf-8' }), 'gopos-musteri-sablonu.csv');
}

export function LegacyCustomers({ branches }: { branches: PosUnitBranch[] }) {
  const [open, setOpen] = useState(false);
  const { accountId } = useSession();
  if (!branches.length) return null;
  return (
    <SectionCard title="GoPOS müşteri aktarımı" subtitle="Müşteri ve adresleri eski kasadan alınan dosyayla taşıyın. Mevcut bilgiler korunur.">
      <Stack direction="row" useFlexGap flexWrap="wrap" gap={1}>
        <Button variant="outlined" onClick={() => setOpen(true)}>Müşterileri içe aktar</Button>
        <Button onClick={template}>CSV şablonunu indir</Button>
      </Stack>
      {open && <ImportDialog key={JSON.stringify([accountId, ...branches.map(b => b.id).sort()])} branches={branches} close={() => setOpen(false)} />}
    </SectionCard>
  );
}

function ImportDialog({ branches, close }: { branches: PosUnitBranch[]; close(): void }) {
  const { api } = useSession();
  const fileInput = useRef<HTMLInputElement>(null);
  const [branchId, setBranchId] = useState(branches.length === 1 ? branches[0].id : '');
  const branch = branches.find(b => b.id === branchId);
  const [sheet, setSheet] = useState<ReturnType<typeof customerSheet>>();
  const lock = useRef(false);
  const [expires, setExpires] = useState(0);
  const [preflight, setPreflight] = useState<ReturnType<typeof checkCustomerFile>>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [summary, setSummary] = useState<Summary>();
  const [offset, setOffset] = useState(0);
  const problem = sheet && mappingError(sheet.mapping);
  const more = !!sheet && offset + batchSize < sheet.data.length;
  const ready = summary && !summary.committed && !summary.issues.length && summary.newCustomers + summary.newAddresses > 0 && !!summary.token;
  const finished = summary && !summary.issues.length && (summary.committed || summary.newCustomers + summary.newAddresses === 0);
  const target = branch && `${branch.businessName} · ${branch.name}`;

  const expired = 'Önizleme süresi doldu. Kayıt yapmadan önce yeniden önizleyin.';
  useEffect(() => {
    if (!ready || busy) return;
    const timer = window.setTimeout(() => {
      setSummary(undefined);
      setError(expired);
    }, Math.max(0, expires - Date.now()));
    return () => window.clearTimeout(timer);
  }, [ready, expires, busy]);

  async function pick(file: File) {
    if (lock.current) return;
    lock.current = true;
    setPreflight(undefined);
    setBusy(true);
    setSummary(undefined);
    setSheet(undefined);
    setError('');
    setOffset(0);
    try {
      const { table, lines } = await readCustomerFile(file);
      setSheet(customerSheet(table, lines));
    } catch (e) {
      setError(e instanceof SheetError ? e.message : 'Dosya okunamadı. CSV veya Excel biçiminde yeniden kaydedin.');
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  async function submit(commit: boolean) {
    if (lock.current || !branch || !sheet || problem || (commit && !ready)) return;
    if (commit && expires <= Date.now()) {
      setError(expired);
      setSummary(undefined);
      return;
    }
    lock.current = true;
    setError('');
    setBusy(true);
    try {
      if (!preflight) {
        const checked = checkCustomerFile(sheet);
        setPreflight(checked);
        if (checked.issues.length) return;
      }
      const deadline = Date.now() + 15 * 60_000;
      const result = await api.post<Summary>(`/pos/delivery/${branch.id}/legacy/${commit ? 'commit' : 'preview'}`, {
        source: 'GOPOS', rows: customerRows(sheet.data, sheet.mapping, offset), token: commit ? summary?.token : undefined,
      });
      if (result.total !== Math.min(batchSize, sheet.data.length - offset) || result.committed !== commit ||
          !Array.isArray(result.issues) || (!commit && !result.issues.length && result.newCustomers + result.newAddresses > 0 && !result.token)) {
        throw new Error('Beklenmeyen yanıt');
      }
      setExpires(deadline);
      setSummary(result);
    } catch (e) {
      setSummary(undefined);
      setError(e instanceof ApiError && e.status >= 400 && e.status < 500 ? e.message : commit
        ? 'Aktarım sonucu alınamadı. Tekrar önizleyerek hangi satırların zaten kayıtlı olduğunu kontrol edin.'
        : 'Önizleme alınamadı. Bağlantınızı kontrol edip tekrar deneyin.');
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  return (
    <Dialog open fullWidth maxWidth="sm" onClose={busy ? undefined : close} aria-labelledby="legacy-title">
      <DialogTitle id="legacy-title">GoPOS müşteri aktarımı</DialogTitle>
      <DialogContent dividers>
        <Stack spacing={2}>
          {branches.length > 1 && !offset && !summary?.committed ?
            <TextField select label="Hedef şube" disabled={busy} value={branch?.id ?? ''} onChange={e => {
              setSummary(undefined); setPreflight(undefined); setSheet(undefined);
              setError(''); setBranchId(e.target.value);
            }}>
              {branches.map(b => <MenuItem key={b.id} value={b.id}>{b.businessName} · {b.name}</MenuItem>)}
            </TextField> : <Typography fontWeight={600}>{target}</Typography>}
          {(!offset || !!summary?.issues.length || !!error) && !summary?.committed && <>
            {offset > 0 && <Alert severity="info">Önceki bölümler kayıtlı kalır. Düzeltilen dosya ilk bölümden kontrol edilir ve aynı kayıtlar atlanır.</Alert>}
            <Typography variant="body2">
              CSV veya Excel (.xlsx) dosyasında ilk sayfanın ilk satırı sütun adları olmalı. Her adresi ayrı bir satıra yazın.
              Türkiye cep telefonu numarası ve ad soyad zorunlu.
            </Typography>
            <input type="file" hidden accept=".csv,.xlsx" ref={fileInput} aria-label="GoPOS müşteri dosyası" disabled={busy || !branch}
              onChange={e => { const file = e.target.files?.[0]; e.target.value = ''; if (file) void pick(file); }} />
            <Button variant="outlined" disabled={busy || !branch} onClick={() => fileInput.current?.click()}>
              {sheet ? 'Farklı dosya seç' : 'Dosya seç'}
            </Button>
          </>}
          {sheet && <>
            <Typography variant="body2">{sheet.data.length} veri satırı
              {sheet.data.length > batchSize && ` · Şu an ${offset + 1}–${Math.min(offset + batchSize, sheet.data.length)}`}</Typography>
            {sheet.data.length > batchSize && <Alert severity="info">
              Her {batchSize} satır için ayrı onay alınır. Önceki bölümler kayıtlı kalır. Kesinti olursa aynı dosyayla yeniden başlayabilirsiniz.
            </Alert>}
            {!offset && !summary?.committed && <>
              <Typography variant="body2">Yalnız eşleştirdiğiniz alanlar önizleme sırasında sunucuya gönderilir.</Typography>
              <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' }, gap: 1.5 }}>
                {fields.map(key => <TextField select key={key} size="small" label={customerFields[key][0]} value={sheet.mapping[key]}
                  disabled={busy} onChange={e => {
                    setSheet({ ...sheet, mapping: { ...sheet.mapping, [key]: Number(e.target.value) } });
                    setSummary(undefined); setPreflight(undefined); setError('');
                  }}>
                  <MenuItem value={-1}>{['name', 'phone'].includes(key) ? 'Sütun seçin' : 'Aktarma'}</MenuItem>
                  {sheet.headers.map((name, i) => <MenuItem key={i} value={i}>{i + 1}. {name || 'Başlıksız'}</MenuItem>)}
                </TextField>)}
              </Box>
              {problem && <Alert severity="warning">{problem}</Alert>}
            </>}
          </>}
          {!!preflight?.issues.length && sheet && <Alert severity="warning">
            Dosya gönderilmedi. İlk 50 hataya kadar gösterilir. Sütunları kontrol edin veya dosyayı düzeltip yeniden seçin.
            <Box component="ul" sx={{ maxHeight: 160, overflow: 'auto', pl: 2 }}>
              {preflight.issues.map(issue => <li key={issue.row}>Satır {sheet.lines[issue.row - 1]} · {issue.message}</li>)}
            </Box>
          </Alert>}
          {preflight && !preflight.issues.length && preflight.duplicates > 0 && <Alert severity="info">
            Dosyanın tamamında {preflight.duplicates} tekrar var. Aynı kayıtlar yeniden eklenmez. Aynı müşterinin farklı adresleri ayrı tutulur.
          </Alert>}
          {summary && <Box aria-live="polite">
            {summary.issues.length ? <Alert severity="warning">
              Bu bölüm kaydedilmedi. Dosyayı düzeltip tekrar seçin. Satır numarası dosyadaki başlangıç satırını gösterir.
              <Box component="ul" sx={{ maxHeight: 160, overflow: 'auto', pl: 2 }}>
                {summary.issues.map((issue, i) => <li key={i}>Satır {sheet?.lines[offset + issue.row - 1]} · {offset + issue.row}. kayıt · {issue.message}</li>)}
              </Box>
            </Alert> : <Alert severity={finished ? 'success' : 'info'}>
              {summary.committed ? 'Aktarıldı.' : finished ? 'Bu bölümde yeni kayıt yok.' : 'Önizleme hazır. Henüz kayıt yapılmadı.'}
              <Typography variant="body2">{summary.newCustomers} yeni müşteri · {summary.newAddresses} yeni adres · {summary.duplicates} tekrar</Typography>
              {ready && <Typography variant="body2">Hedef şube {target}. Onay 15 dakika geçerlidir.</Typography>}
            </Alert>}
          </Box>}
          {error && <Alert severity="error">{error}</Alert>}
        </Stack>
      </DialogContent>
      <DialogActions sx={{ flexWrap: 'wrap', gap: 1 }}>
        <Button disabled={busy} onClick={close}>Kapat</Button>
        {finished ? more && <Button variant="contained" onClick={() => {
          setOffset(offset + batchSize); setSummary(undefined);
        }}>Sonraki bölüme geç</Button> : ready ?
          <Button disabled={busy || !branch} variant="contained" onClick={() => void submit(true)}>Onayla ve aktar</Button> :
          <Button disabled={busy || !branch || !sheet || !!problem || !!summary?.issues.length || !!preflight?.issues.length} variant="contained" onClick={() => void submit(false)}>Önizle</Button>}
      </DialogActions>
    </Dialog>
  );
}
