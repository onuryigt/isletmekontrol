import { ApiError } from '../../api/client';
import { UserError } from '../../lib/userError';
import type { PosApi } from './posApi';

type PrintJob = { status: string; retrying?: boolean; errorCode?: string | null };
type Reply = { jobs?: PrintJob[]; clientRequestId?: string; status?: string; error?: string | null; errorCode?: string | null; noBridge?: boolean };
type Translate = (tr: string, en: string) => string;

// Yanıt kaybolduğunda iş yazıcıya ulaşmış olabilir. Yeni bir baskı önermeden önce çıktıyı kontrol ettir.
export async function printRequest(api: PosApi, body: { clientRequestId: string; kind: string; paymentId?: string; ticketId?: string; printerId?: string; message?: string; tableId?: string }, tr: Translate, queued: string, current: () => boolean = () => true) {
  const uncertain = () => new UserError(tr('Teslim belirsiz. Çıktıyı kontrol edin.', 'Delivery uncertain. Check the printout.'));
  // Eski sunucular kimlik döndürmeyebilir. Varsa yalnız bizim isteğimizi kabul et.
  const wrongId = (reply: Reply) => reply.clientRequestId !== undefined && reply.clientRequestId !== body.clientRequestId;
  let result: Reply | undefined;
  try {
    result = await api.kitchenPost<Reply>('print/requests', body);
  } catch (error) {
    const lost = error instanceof TypeError || error instanceof SyntaxError || (error instanceof ApiError &&
      (error.status === 0 || error.status === 408 || error.status >= 500));
    if (!lost) throw error;
  }
  if (!result || wrongId(result) || (!result.status && !result.errorCode && !result.error && result.noBridge === undefined)) {
    if (!current()) throw uncertain();
    try {
      // Ödeme fişi ödeme kimliğiyle tekilleşir. Otomatik fiş için istek sorgusu bulunmayabilir.
      result = body.kind === 'PAYMENT_RECEIPT' && body.paymentId
        ? await api.kitchenPost<Reply>('print/requests', body)
        : await api.kitchenGet<Reply>('print/requests/' + encodeURIComponent(body.clientRequestId));
    } catch {
      // İlk istek hâlâ ulaşabilir. 404 bile yeni bir baskının güvenli olduğunu göstermez.
      throw uncertain();
    }
  }
  if (!result || wrongId(result) || result.errorCode === 'DELIVERY_UNKNOWN') throw uncertain();
  // Bir istek birden fazla mutfak yazıcısına gidebilir. Üstteki durum
  // basılan ve iptal edilen işleri tek bir PRINTED sonucunda birleştirir.
  if (result.jobs !== undefined) {
    const jobs = result.jobs;
    if (!Array.isArray(jobs) || !jobs.length || jobs.some(j => !j || j.errorCode === 'DELIVERY_UNKNOWN')) throw uncertain();
    if (jobs.some(j => j.retrying)) {
      throw new UserError(tr('Yeniden baskı otomatik denenecek. Tekrar göndermeyin.', 'Printing will retry automatically. Do not send again.'));
    }
    const states = new Set(jobs.map(j => j.status));
    if (!result.status || !states.has(result.status)) throw uncertain();
    if (states.size > 1) {
      // Sırada bekleyen veya yolda olan işler henüz tamamlanmamıştır.
      if (result.status !== 'PENDING' && result.status !== 'DISPATCHED') throw uncertain();
      if (jobs.some(j => !['PENDING', 'DISPATCHED', 'PRINTED'].includes(j.status))) throw uncertain();
    }
  }
  if (result.status === 'CANCELLED') throw new UserError(tr('Baskı iptal edildi.', 'Printing cancelled.'));
  if (result.status !== 'FAILED' && (result.noBridge || result.errorCode === 'NO_BRIDGE')) {
    throw new UserError(body.kind === 'REPRINT_BILL'
      ? tr('Yazıcı köprüsü yok. Fiş sırada bekliyor.', 'Receipt queued. Printer offline.')
      : tr('Yazıcı köprüsü yok. İş sırada bekliyor.', 'Job queued. Printer offline.'));
  }
  if (result.status === 'FAILED' || result.error || result.errorCode) {
    throw new UserError(tr('Baskı başarısız. Yazıcıyı kontrol edin.', 'Printing failed. Check the printer.'));
  }
  if (result.status === 'PRINTED') return body.kind === 'REPRINT_BILL' ? tr('Fiş basıldı.', 'Receipt printed.') : tr('Baskı tamamlandı.', 'Printing completed.');
  if (result.status === 'DISPATCHED') return tr('Yazıcıya gönderildi.', 'Sent to printer.');
  // Eski sunucu durum yerine yalnız bu iki alanı döndürür.
  if (result.status === 'PENDING' || (result.status === undefined && result.noBridge === false && result.error === null)) return queued;
  throw uncertain();
}
