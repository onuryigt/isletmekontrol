/**
 * İşletmenin vergi levhası: PDF ya da görsel, en fazla 5 MB. Dosya yetkili uçtan
 * jetonla indirilir; kaydedip kaldırmak işletme düzenleme yetkisi ister, görmek
 * işletme görüntüleme yetkisiyle yapılır. Her değişiklik denetim kaydına düşer.
 */
import { Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle, Stack, Typography } from '@mui/material';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ChangeEvent, useRef, useState } from 'react';

import type { Business } from '../../../api/types';
import { ConfirmDialog, ErrorAlert, errorText } from '../../../components/common';
import { saveBlob } from '../../../lib/download';
import { fmtDateTime } from '../../../lib/format';
import { useSession } from '../../../lib/session';

export const TAX_CERTIFICATE_MAX = 5 * 1024 * 1024;
export const TAX_CERTIFICATE_ACCEPT = 'application/pdf,image/png,image/jpeg,image/webp';

export type WithTaxCertificate = Business & { taxCertificateMime?: string | null; taxCertificateUpdatedAt?: string | null };

/** Seçilen dosyanın sorunu (yoksa null). Asıl denetim sunucuda dosyanın ilk baytlarıyla yapılır. */
export function taxCertificateProblem(file: { size: number; type: string }): string | null {
  if (!TAX_CERTIFICATE_ACCEPT.split(',').includes(file.type)) return 'Vergi levhası PDF, PNG, JPEG ya da WebP olmalı.';
  if (file.size > TAX_CERTIFICATE_MAX) return 'Vergi levhası en fazla 5 MB olabilir.';
  return null;
}

export function TaxCertificateDialog({ business, canUpdate, onClose }: { business: WithTaxCertificate; canUpdate: boolean; onClose(): void }) {
  const { api } = useSession();
  const qc = useQueryClient();
  const input = useRef<HTMLInputElement>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [removing, setRemoving] = useState(false);
  const [downloadError, setDownloadError] = useState('');
  const has = !!business.taxCertificateMime;
  const refresh = () => Promise.all(['businesses', 'settings-overview'].map((k) => qc.invalidateQueries({ queryKey: [k] })));
  const upload = useMutation({
    mutationFn: (file: File) => {
      const form = new FormData();
      form.append('file', file);
      return api.upload<WithTaxCertificate>(`/businesses/${business.id}/tax-certificate`, form);
    },
    onSuccess: refresh,
  });
  const remove = useMutation({
    mutationFn: () => api.delete(`/businesses/${business.id}/tax-certificate`),
    onSuccess: async () => {
      setRemoving(false);
      await refresh();
    },
  });

  function pick(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const p = taxCertificateProblem(file);
    setProblem(p);
    if (!p) upload.mutate(file);
  }

  async function download() {
    setDownloadError('');
    try {
      const file = await api.download(`/businesses/${business.id}/tax-certificate`, 'vergi-levhasi');
      saveBlob(file.blob, file.filename);
    } catch (e) {
      setDownloadError(errorText(e));
    }
  }

  const busy = upload.isPending || remove.isPending;
  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="xs" aria-labelledby="tax-certificate-title">
      <DialogTitle id="tax-certificate-title">{business.name} vergi levhası</DialogTitle>
      <DialogContent>
        <ErrorAlert error={upload.error} />
        {problem && <Alert severity="error" sx={{ mb: 2 }}>{problem}</Alert>}
        {downloadError && <Alert severity="error" sx={{ mb: 2 }}>{downloadError}</Alert>}
        {upload.isSuccess && !problem && <Alert severity="success" sx={{ mb: 2 }}>Vergi levhası kaydedildi.</Alert>}
        <Stack spacing={1}>
          <Typography role="status">
            {has
              ? `Yüklü${business.taxCertificateUpdatedAt ? ' · ' + fmtDateTime(business.taxCertificateUpdatedAt) : ''} · ${business.taxCertificateMime === 'application/pdf' ? 'PDF' : 'Görsel'}`
              : 'Henüz vergi levhası yüklenmedi.'}
          </Typography>
          <Typography variant="body2" color="text.secondary">
            PDF, PNG, JPEG veya WebP · En fazla 5 MB. Yükleme ve kaldırma işlem geçmişine yazılır.
          </Typography>
          {!canUpdate && <Typography variant="body2" color="text.secondary">Dosyayı değiştirmek için işletme düzenleme yetkisi gerekir.</Typography>}
        </Stack>
        <input ref={input} type="file" accept={TAX_CERTIFICATE_ACCEPT} hidden onChange={pick} data-testid="tax-certificate-input" />
      </DialogContent>
      <DialogActions sx={{ flexWrap: 'wrap', gap: 1 }}>
        {has && canUpdate && <Button color="error" onClick={() => setRemoving(true)} disabled={busy}>Kaldır</Button>}
        {has && <Button onClick={() => void download()} disabled={busy}>İndir</Button>}
        <Button onClick={onClose}>Kapat</Button>
        {canUpdate && (
          <Button variant="contained" onClick={() => input.current?.click()} disabled={busy}>
            {has ? 'Yenisini yükle' : 'Vergi levhası yükle'}
          </Button>
        )}
      </DialogActions>
      <ConfirmDialog
        open={removing}
        title="Vergi levhası kaldırılsın mı?"
        text="Dosya silinir. İstediğiniz zaman yeniden yükleyebilirsiniz."
        confirmLabel="Kaldır"
        danger
        busy={remove.isPending}
        error={remove.error}
        onConfirm={() => remove.mutate()}
        onClose={() => setRemoving(false)}
      />
    </Dialog>
  );
}
