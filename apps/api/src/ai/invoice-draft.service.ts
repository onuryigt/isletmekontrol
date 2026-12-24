/**
 * s-ai: asistan sohbetine fotoğraf ya da PDF fatura yükleyip taslak çıkarma.
 *
 *  - Okuma, fatura formundaki okuyucuyla aynı yoldan geçer
 *    (`EInvoiceService.readDocument`): yetki ve işletme denetimi, sürücü,
 *    kredi ya da hesabın kendi yapay zekâ anahtarı orada seçilir.
 *  - Okunan taslak, dış asistanın `fatura_taslagi_yaz` aracıyla aynı yoldan
 *    TASLAK olarak yazılır: hiçbir bakiyeyi ya da stoğu etkilemez, yazma
 *    günlüğüne "Asistan" kaynağıyla düşer ve geri alınabilir.
 *  - Soru ve yanıt konuşmaya yazılır (konu: Gelir ve gider).
 */
import { BadRequestException, ForbiddenException, HttpException, Injectable, NotFoundException } from '@nestjs/common';

import { Access } from '../access/access';
import { PrismaService } from '../db/prisma.service';
import { EInvoiceService, UploadedXml } from '../finance/e-belge/einvoice.service';
import { convertDraft, documentRate } from '../finance/e-belge/document-currency';
import type { InvoiceDraft } from '../finance/e-belge/ubl';
import { CreateInvoiceDto } from '../finance/ledger.dto';
import { dayIn } from '../workforce/dates';
import { InvoiceDraftQueryDto } from './ai.dto';
import { AiService } from './ai.service';
import { draftToInvoiceBody } from './invoice-draft';
import { AiWriteActionsService } from './write-actions.service';
import { check, INVOICE_PERMS, WriteInputError } from './write-tools';
import { resolveLines, type ResolvedLine } from '../finance/line-matches.service';
import { supplierByName } from '../finance/ledger-common';

const TOOL = 'asistan_fatura_taslagi';

@Injectable()
export class AiInvoiceDraftService {
  now: () => Date = () => new Date();

  constructor(
    private readonly db: PrismaService,
    private readonly einvoice: EInvoiceService,
    private readonly ai: AiService,
    private readonly writes: AiWriteActionsService,
  ) {}

  async fromUpload(access: Access, q: InvoiceDraftQueryDto, file: UploadedXml | undefined) {
    if (!INVOICE_PERMS.every((p) => access.has(p))) throw new ForbiddenException('Fatura taslağı için fatura oluşturma yetkisi gerekir.');
    if (!file?.buffer?.length) throw new BadRequestException('Dosya seçilmedi.');
    if (q.conversationId) await this.ai.assertOwnConversation(access, q.conversationId);
    const branch = await this.db.run(access, (tx) => tx.branch.findUnique({ where: { id: q.branchId }, select: { id: true, businessId: true, archivedAt: true, business: { select: { currency: true } } } }));
    if (!branch || branch.archivedAt) throw new NotFoundException('Şube bulunamadı.');
    // Şube kapsamı fatura servisinde (taslak yazılırken) denetlenir; işletme kapsamı okuyucuda.

    const fileName = (file.originalname ?? 'belge').slice(0, 120);
    // Okuyucu: yetki, işletme kapsamı, sürücü ve kredi / kendi anahtar burada.
    const read = (await this.einvoice.readDocument(access, branch.businessId, file)) as { via: 'XML' | 'READER' | 'TEXT'; model: string | null; durationMs: number; draft: InvoiceDraft; party: { id: string; name: string } | null };
    const kind = q.kind ?? 'PURCHASE';
    const now = this.now();
    const userText = `Bu faturadan ${kind === 'PURCHASE' ? 'alış' : 'satış'} faturası taslağı çıkar.`;

    let answer: string;
    let sources: { label: string; path: string }[] = [];
    let result: Record<string, unknown>;
    let resolved: ResolvedLine[] | null = null;
    try {
      // Döviz tutarı TL diye yazılmaz: kur verilmediyse taslak açılmaz, nedeni söylenir.
      const draft = convertDraft(read.draft, documentRate(read.draft.currency, branch.business.currency, { exchangeRate: q.exchangeRate }, read.draft.exchangeRate ?? null));
      // Alış faturası cari ister. Vergi numarasıyla bulunamadıysa adla aranır; o da yoksa
      // okunan adla tedarikçi kartı açılır (yazma günlüğüne düşer, ayrıca geri alınabilir).
      let party = read.party;
      const extra: string[] = [];
      const supplierName = read.draft.supplierName?.trim().slice(0, 120);
      if (kind === 'PURCHASE' && !party && supplierName) {
        const found = await this.db.run(access, (tx) =>
          supplierByName(tx, branch.businessId, supplierName),
        );
        if (found) party = found;
        else {
          const taxId = read.draft.supplierTaxId?.trim() || null;
          const p = await this.writes.writeAssistantDraft(access, TOOL, 'PARTY_CREATE', { businessId: branch.businessId, name: supplierName, isSupplier: true, ...(taxId ? { taxId } : {}) }, `Tedarikçi kartı: ${supplierName}`);
          if (p.ok) {
            party = { id: p.entityId, name: supplierName };
            extra.push(`Belgedeki tedarikçi için yeni cari kart açıldı (${supplierName}); bilgilerini tamamlayın.`);
          }
        }
      }
      if (kind === 'PURCHASE' && access.moduleEnabled('STOCK'))
        resolved = await this.db.run(access, (tx) =>
          resolveLines(tx, branch.businessId, { taxId: read.draft.supplierTaxId ?? null, partyId: party?.id }, draft.lines.map((l) => ({ name: l.productName, barcode: l.barcode ?? null, code: l.sellerCode ?? null }))),
        );
      const body = draftToInvoiceBody({ draft, resolved, branchId: branch.id, kind, partyId: party?.id ?? null, fileName, today: dayIn(now, 'Europe/Istanbul'), now });
      body.notes.push(...extra);
      await check(CreateInvoiceDto, body.payload);
      const w = await this.writes.writeAssistantDraft(access, TOOL, 'INVOICE_DRAFT', body.payload, body.summary);
      if (w.ok) {
        const notes = [...body.notes, ...w.warnings];
        answer = [
          `${body.summary} yazıldı. Taslak kesinleşmedi; bakiye ve stok etkilenmez.`,
          party ? `Cari: ${party.name}.` : '',
          notes.length ? `Kontrol edin:\n${notes.map((n) => `• ${n}`).join('\n')}` : '',
          'Taslağı açıp kontrol ettikten sonra onaya gönderebilirsiniz. Yanlışsa Yapay zekâ ▸ Bağlantı ▸ Son yazma işlemleri’nden geri alabilirsiniz.',
        ]
          .filter(Boolean)
          .join('\n\n');
        sources = w.path ? [{ label: 'Taslak faturayı aç', path: w.path }] : [];
        result = { status: 'APPLIED', actionId: w.actionId, invoiceId: w.entityId, path: w.path, notes };
      } else {
        answer = `Taslak yazılamadı: ${w.error}`;
        result = { status: 'FAILED', actionId: w.actionId, error: w.error };
      }
    } catch (e) {
      const message = e instanceof WriteInputError || e instanceof Error ? e.message : 'Taslak yazılamadı.';
      answer = `Taslak yazılamadı: ${message}`;
      const refused = e instanceof HttpException ? (e.getResponse() as { code?: string; documentCurrency?: string; businessCurrency?: string; suggestedRate?: number | null }) : null;
      result = { status: 'FAILED', error: message, ...(refused?.code ? { code: refused.code, documentCurrency: refused.documentCurrency, businessCurrency: refused.businessCurrency, suggestedRate: refused.suggestedRate } : {}) };
    }

    const exchange = await this.ai.appendExchange(access, {
      conversationId: q.conversationId ?? null,
      userText,
      attachmentName: fileName,
      answer,
      sources,
      intent: 'invoice_draft',
      topic: 'FINANCE',
    });
    return {
      ...exchange,
      via: read.via,
      result,
      /** Taslak kartının alanları. Eşleşme bakılmadıysa (satış, Stok modülü kapalı, taslak açılamadı) `unmatchedLineCount` null. */
      reading: {
        supplierName: read.draft.supplierName,
        documentNo: read.draft.documentNo,
        documentTotal: read.draft.expectedTotal,
        currency: read.draft.currency ?? null,
        lineCount: read.draft.lines.length,
        unmatchedLineCount: resolved ? resolved.filter((r) => !r.match).length : null,
        uncertainFields: read.draft.uncertainFields ?? [],
        model: read.model,
        durationMs: read.durationMs,
      },
    };
  }
}
