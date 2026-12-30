/**
 * Formdan başlatılan okuma sunucuda sürer: kişi sayfadan çıkabilir, bitince
 * bildirim gelir. Sunucu sözleşmesi: docs/sozlesme/formdan-fatura-okuma.md.
 */
import { Button, Card, Stack, Typography } from '@mui/material';
import { useQuery } from '@tanstack/react-query';

import { type Api, ApiError } from '../../../api/client';
import { t } from '../../../i18n';
import type { ReadResult } from '../../../lib/ebelge';
import { useSession } from '../../../lib/session';
import { UserError } from '../../../lib/userError';

const BASE = '/finance/invoice-reader/batches';
/** Sonuç bu aralıkla sorulur; art arda bu kadar yanıtsız sorudan sonra vazgeçilir. */
const POLL_MS = 1_500;
const MAX_MISSES = 8;

type ReadState = 'QUEUED' | 'READING' | 'READ' | 'FAILED' | 'CONFIRMED' | 'DISMISSED';
export interface FormRead {
  id: string;
  businessId: string;
  fileName: string;
  mimeType: string;
  hasFile: boolean;
  status: ReadState;
  error: string | null;
  code?: string;
  invoiceId: string | null;
  duplicate: string | null;
  result: ReadResult | null;
}
export interface PendingRead { id: string; fileName: string; status: ReadState; createdAt: string }

/** Sonuç alınamadı ama okuma sunucuda sürüyor: belge listeden forma alınır. */
export class ReadDetached extends UserError {}

const busy = (s: ReadState) => s === 'QUEUED' || s === 'READING';

export const formReadPath = (id: string) => `${BASE}/items/${id}/form`;

/** Kişinin formdan okutup faturaya kaydetmediği belgeler. */
export function usePendingReads(businessId: string | undefined, enabled: boolean) {
  const { api, accountId } = useSession();
  return useQuery({
    queryKey: ['invoice-form-reads', accountId, businessId],
    queryFn: () => api.get<{ items: PendingRead[] }>(`${BASE}/form-items?businessId=${businessId}`),
    enabled: !!accountId && !!businessId && enabled,
    refetchInterval: (q) => (q.state.data?.items?.some((i) => busy(i.status)) ? 3_000 : false),
  });
}

/** Belgeyi okutur ya da (varsa) aynı belgeyi yeniden okutur; okunan belgenin kimliğini verir. */
export async function startRead(api: Api, businessId: string, file: File, model: string | null, itemId: string | null): Promise<string> {
  if (itemId) {
    // Önceki okuma hâlâ sürüyorsa ikinci kez kredi harcanmaz, onun sonucu beklenir.
    const now = await api.get<FormRead>(formReadPath(itemId));
    if (!busy(now.status)) await api.post(`${BASE}/items/${itemId}/reread`, { model });
    return itemId;
  }
  const form = new FormData();
  form.append('files', file);
  const batch = await api.upload<{ items: { id: string }[] }>(`${BASE}?businessId=${businessId}&form=1${model ? `&model=${encodeURIComponent(model)}` : ''}`, form);
  return batch.items[0]!.id;
}

/** Okuma bitene kadar bekler; form kapanırsa null (okuma sunucuda sürer). Okunamayan belge hata olarak döner. */
export async function waitRead(api: Api, id: string, open: () => boolean): Promise<FormRead | null> {
  let misses = 0;
  while (open()) {
    let item: FormRead | null = null;
    try {
      item = await api.get<FormRead>(formReadPath(id));
      misses = 0;
    } catch (e) {
      // Bağlantı anlık koptuysa okuma sürüyordur.
      misses += 1;
      if (misses >= MAX_MISSES) throw new ReadDetached(t('Bağlantı koptu; okuma sunucuda sürüyor. Bağlantı gelince belgeyi aşağıdaki listeden forma alabilirsiniz.'));
      if (e instanceof ApiError && e.status >= 400 && e.status < 500 && e.status !== 429) throw e;
    }
    if (item && !busy(item.status)) {
      if (!open()) return null;
      void api.post(`${BASE}/items/${id}/seen`).catch(() => undefined);
      if (item.status === 'FAILED') throw new ApiError(item.code ? 402 : 400, item.error ?? t('Belge okunamadı.'), item.code);
      return item;
    }
    await new Promise((r) => setTimeout(r, POLL_MS));
  }
  return null;
}

/** Okunan belgenin dosyası (faturaya eklenir, istenirse başka modelle yeniden okunur). */
export async function readFileOf(api: Api, item: FormRead): Promise<File | null> {
  if (!item.hasFile) return null;
  const { blob } = await api.download(`${BASE}/items/${item.id}/file`, item.fileName);
  return new File([blob], item.fileName, { type: item.mimeType });
}

export const linkRead = (api: Api, id: string, invoiceId: string) => api.post(`${BASE}/items/${id}/link`, { invoiceId });
export const dropRead = (api: Api, id: string) => api.post(`${BASE}/items/${id}/dismiss`, { dismissed: true });

/** Yarım kalan okumalar: süren, forma alınmamış ya da okunamamış belgeler. */
export function PendingReads({ items, disabled, onTake, onDrop }: { items: PendingRead[]; disabled: boolean; onTake(i: PendingRead): void; onDrop(i: PendingRead): void }) {
  if (!items.length) return null;
  return (
    <Card variant="outlined" role="group" aria-label={t('Kaydedilmemiş okumalar')} sx={{ mt: 1, p: 1.5 }}>
      <Typography variant="body2" sx={{ fontWeight: 600 }}>{t('Okutup faturaya kaydetmediğiniz belgeler')}</Typography>
      <Stack component="ul" spacing={1} sx={{ m: 0, mt: 1, p: 0, listStyle: 'none' }}>
        {items.map((i) => (
          <Stack component="li" key={i.id} direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'center' }} justifyContent="space-between">
            <Typography variant="body2" sx={{ minWidth: 0, overflowWrap: 'anywhere' }}>
              <bdi>{i.fileName}</bdi>
              <Typography component="span" variant="body2" color="text.secondary" sx={{ display: 'block' }}>
                {busy(i.status) ? t('Okunuyor…') : i.status === 'READ' ? t('Okundu, faturaya kaydedilmedi') : t('Belge okunamadı.')}
              </Typography>
            </Typography>
            {!busy(i.status) && (
              <Stack direction="row" spacing={1} sx={{ flexShrink: 0 }}>
                <Button variant="outlined" disabled={disabled} aria-label={`${i.status === 'READ' ? t('Forma al') : t('Aç')}: ${i.fileName}`} onClick={() => onTake(i)} sx={{ minHeight: 44 }}>{i.status === 'READ' ? t('Forma al') : t('Aç')}</Button>
                <Button color="inherit" disabled={disabled} aria-label={`${t('Listeden kaldır')}: ${i.fileName}`} onClick={() => onDrop(i)} sx={{ minHeight: 44 }}>{t('Listeden kaldır')}</Button>
              </Stack>
            )}
          </Stack>
        ))}
      </Stack>
    </Card>
  );
}
