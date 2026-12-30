import { ConflictException, Injectable, Logger, NotFoundException, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PosFiscalConfig, Prisma } from '@prisma/client';
import { PrismaService, Tx } from '../../db/prisma.service';
import { PosPrintQueueService } from '../printing/print-queue.service';
import { PosReceiptsService, ReceiptScope } from '../printing/receipts.service';
import { validateTaxId } from '../tax-id';
import { FEE_KIND } from '../delivery-fee';
import { isCustomItem } from '../custom-item';
import { priceOf } from '../pricing';
import { allocate, vatOf } from '../money';
import { DocumentDto, Mapping, RecipientDto } from './fiscal.dto';
import { fail, FiscalLine, MemoryOutgoing, sum } from './drivers';
import { tmsg } from '../../i18n/msg';

export const json = (v: unknown): Prisma.InputJsonValue => JSON.parse(JSON.stringify(v));
export type Scope = ReceiptScope;
export async function ticket(tx: Tx, s: Scope, id: string) {
  const row = await tx.posTicket.findFirst({ where: { id, branchId: s.branchId, businessId: s.businessId },
    include: { lines: { where: { removedAt: null }, orderBy: [{sortOrder:'asc'}, {id:'asc'}] },
      payments: { where: { status: 'SUCCESS' }, orderBy: { createdAt: 'asc' } }, refunds: true } });
  if (!row) throw new NotFoundException('Adisyon bulunamadı.');
  return row;
}
export type Ticket = Awaited<ReturnType<typeof ticket>>;

export async function lockTicket(tx: Tx, s: Scope, id: string) {
  const rows = await tx.$queryRaw<{id:string}[]>`SELECT id FROM pos_tickets WHERE account_id=${s.accountId}::uuid AND branch_id=${s.branchId}::uuid AND id=${id}::uuid FOR UPDATE`;
  if (!rows.length) throw new NotFoundException('Adisyon bulunamadı.');
}

export function linesOf(t: Ticket) {
  const price = priceOf(t);
  const rows = t.lines.map(l => {
    const p = price.lines.get(l.id)!;
    return { id: l.id, name: l.name, amount: p.net, tax: p.tax, rateBp: l.taxRateBp, menuItemId: l.menuItemId, parent: l.parentLineId };
  });
  // POS-4 ile aynı sırada, oran bazında kuver.
  const rates = [...new Set([...price.lines.keys()].map(id => rows.find(l => l.id === id)!.rateBp))];
  const shares = allocate(price.serviceCharge, rates.map(r => sum(rows.filter(l => l.rateBp === r))));
  rates.forEach((rateBp, i) => {
    if (shares[i]) rows.push({ id: 'service-' + rateBp, name: 'Servis ücreti', amount: shares[i], rateBp,
      tax: vatOf(shares[i], rateBp), parent: rows.find(l => l.rateBp === rateBp)!.id, menuItemId: null });
  });
  if (sum(rows) !== t.total) fail(409, 'FISCAL_TOTAL', tmsg('Adisyon tutarı değişti. Yenileyin.'));
  return rows;
}

export async function fiscalLines(tx: Tx, t: Ticket, exceptions: Record<string,string>): Promise<FiscalLine[]> {
  const groups = await tx.posTaxGroup.findMany({ where: { businessId: t.businessId } });
  const products = await tx.posMenuItem.findMany({ where: { businessId: t.businessId, id: { in: t.lines.flatMap(l => l.menuItemId ? [l.menuItemId] : []) } },
    select: { id: true, fiscalTaxGroupId: true } });
  const rows = linesOf(t);
  // Teslimat ücretinin ve menüde olmayan ürünün menü kaydı yoktur: onlar da onlara dağılan servis de aynı KDV oranındaki departmana yazılır.
  const fees = new Set(t.lines.filter(l => l.kind === FEE_KIND || isCustomItem(l)).map(l => l.id));
  for (const l of rows) if (l.parent && fees.has(l.parent)) fees.add(l.id);
  const byDepartment = groups.filter(g => g.fiscalDepartment).sort((a, b) => a.fiscalDepartment! - b.fiscalDepartment!);
  // Kendi KDV oranı olan seçenek (ve ona dağılan servis) ürünün grubunda değildir: o oranın departmanına yazılır.
  const own = new Set(rows.filter(l => !l.menuItemId && l.parent && rows.some(r => r.id === l.parent && (r.rateBp !== l.rateBp))).map(l => l.id));
  for (const l of rows) if (l.parent && own.has(l.parent)) own.add(l.id);
  return rows.map(l => {
    const parent = rows.find(r => r.id === l.parent);
    const item = products.find(p => p.id === (l.menuItemId ?? parent?.menuItemId));
    const ofRate = own.has(l.id) || fees.has(l.id) ? byDepartment.find(g => g.rateBp === l.rateBp) : undefined;
    const override = exceptions[l.id] ?? (l.parent && !(own.has(l.id) && ofRate) && exceptions[l.parent]);
    const id = override || (own.has(l.id) && ofRate?.id) || item?.fiscalTaxGroupId;
    const group = id ? groups.find(g => g.id === id) : ofRate;
    if (!group?.fiscalDepartment) fail(422, 'FISCAL_DEPARTMENT', l.name + ' için ürün KDV grubunu ve ÖKC departmanını eşleyin.');
    const rateBp = override ? group.rateBp : l.rateBp;
    const history = group.history as {rateBp:number; fiscalDepartment:number|null}[];
    // Şubenin kendi oranı ürünün grubununkinden farklı olabilir: bugün o orana bağlı departman geçer. Oranı değişen grubun eski fişi geçmişten okunur.
    const department = group.rateBp === rateBp ? group.fiscalDepartment
      : (byDepartment.find(g => g.rateBp === rateBp) ?? [...history].reverse().find(h => h.rateBp === rateBp))?.fiscalDepartment;
    if (!department) fail(422, 'FISCAL_DEPARTMENT', l.name + ' için kayıtlı KDV oranını eşleyin.');
    return { id:l.id, name:l.name, amount:l.amount, rateBp, department, tax:vatOf(l.amount,rateBp) };
  });
}

export function recipientName(kind: 'TCKN' | 'VKN', dto: RecipientDto & { name?: string }, partyName?: string) {
  if (kind === 'TCKN') {
    const firstName = dto.firstName?.trim(), middleName = dto.middleName?.trim() || undefined, lastName = dto.lastName?.trim();
    if (!firstName || !lastName) fail(422, 'BUYER_NAME', tmsg('Ad ve soyadı ayrı ayrı girin.'));
    return { firstName, middleName, lastName, name: [firstName, middleName, lastName].filter(Boolean).join(' ') };
  }
  const title = (partyName ?? dto.title ?? dto.name)?.trim();
  if (!title) fail(422, 'BUYER_NAME', tmsg('Şirket unvanını girin.'));
  return { title, name: title };
}

/** Kesilen belgenin alıcısı ile istenen alıcı her alanda aynı mı (boş alan ile yazılmamış alan birdir). */
const sameBuyer = (a: Record<string, unknown>, b: Record<string, unknown>) =>
  [...new Set([...Object.keys(a), ...Object.keys(b)])].every((k) => (a[k] ?? '') === (b[k] ?? ''));

export const windowStart = (now: Date) => new Date(now.getTime() - 48 * 3600000);
export function paymentMap(t: Pick<Ticket,'payments'>, mappings: Mapping[]) {
  return t.payments.map(p => {
    const key = p.source === 'DELIVERY' ? 'delivery-' + p.kind : p.paymentMethodId;
    const m = mappings.find(m => m.id === key);
    return { amount:p.amount, kind:p.kind, method:p.name, source:p.source, type:m?.type, account:m?.account };
  });
}

@Injectable()
export class SalesDocuments implements OnModuleInit, OnModuleDestroy {
  private timer?: ReturnType<typeof setInterval>;
  constructor(private readonly db: PrismaService, private readonly driver: MemoryOutgoing,
    private readonly receipts: PosReceiptsService, private readonly queue: PosPrintQueueService) {}

  async print(tx: Tx, s: Scope, ticketId: string, required = false) {
    const printer = await tx.posPrinter.findFirst({ where: { branchId:s.branchId, kind:'PRINTER', isDefault:true, archivedAt:null } });
    if (!printer) {
      if (required) throw new ConflictException('Önce şubeye varsayılan yazıcı atayın.');
      return false;
    }
    const docs = await tx.posFiscalDocument.count({ where:{ ticketId, branchId:s.branchId, status:'OK', kind:{in:['ARCHIVE','INVOICE','ADDITION','RECEIPT','REFUND']} } });
    if (!docs) throw new ConflictException('Yazdırılacak belge yok.');
    const data = await this.receipts.billData(tx, s, ticketId, 'RECEIPT');
    const slip = await this.receipts.document(tx, s, 'BILL', data, { columns:printer.columns });
    await this.queue.enqueue(tx, { accountId:s.accountId, branchId:s.branchId, ticketId, printerId:printer.id, kind:'RECEIPT', ...slip });
    return true;
  }

  async lookup(tx: Tx, s: Scope, raw: string) {
    const parsed = validateTaxId(raw);
    if (!parsed.ok) fail(422, 'TAX_ID_INVALID', parsed.message);
    const business = await tx.business.findFirst({ where: { accountId: s.accountId, id: s.businessId, archivedAt: null }, select: { city: true } });
    if (!business) throw new NotFoundException('İşletme bulunamadı.');
    const saved = await tx.posFiscalBuyer.findFirst({
      where: { accountId: s.accountId, businessId: s.businessId, taxId: parsed.value }, select: { details: true },
    });
    const party = await tx.ledgerParty.findFirst({ where: { accountId:s.accountId, businessId:s.businessId, archivedAt:null, taxId:parsed.value, OR:[{isCustomer:true},{posAccount:true}] },
      select: { id:true, name:true, city:true, taxOffice:true, posAccount:true } });
    return { taxId:parsed.value, kind:parsed.kind, taxpayer:this.driver.taxpayer(parsed.value), party,
      businessCity: business.city, saved: saved?.details ?? null };
  }

  private async recipient(tx: Tx, s: Scope, dto: RecipientDto, who: Awaited<ReturnType<SalesDocuments['lookup']>>) {
    const office = dto.officeId ? await tx.posTaxOffice.findFirst({ where: { accountId: s.accountId, id: dto.officeId } }) : null;
    if (dto.officeId && !office) throw new NotFoundException('Vergi dairesi bulunamadı.');
    const city = dto.city?.trim() || office?.city || who.party?.city || who.businessCity || undefined;
    if (office && office.city.toLocaleLowerCase('tr') !== city?.toLocaleLowerCase('tr')) fail(422, 'BUYER_OFFICE', tmsg('Vergi dairesi seçilen şehirde değil.'));
    return {
      taxId: who.taxId, ...recipientName(who.kind, dto, who.party?.name),
      phone: dto.phone || undefined, email: dto.email || undefined, city,
      district: dto.district?.trim() || undefined, country: dto.country?.trim() || undefined, address: dto.address?.trim() || undefined,
      officeId: office?.id, office: office?.name ?? who.party?.taxOffice ?? undefined, officeCode: office?.code ?? undefined,
    };
  }

  async saveBuyer(tx: Tx, s: Scope, dto: RecipientDto) {
    const who = await this.lookup(tx, s, dto.taxId);
    const saved = await this.recipient(tx, s, dto, who);
    const key = { accountId: s.accountId, businessId: s.businessId, taxId: who.taxId };
    const details = json(saved);
    await tx.posFiscalBuyer.upsert({
      where: { accountId_businessId_taxId: key }, create: { ...key, details }, update: { details },
    });
    return { ...who, saved };
  }

  async issue(tx: Tx, s: Scope, id: string, dto: DocumentDto) {
    const who = await this.lookup(tx,s,dto.taxId);
    await lockTicket(tx,s,id);
    const t = await ticket(tx,s,id);
    const addition = dto.kind === 'ADDITION';
    if (t.status !== (addition ? 'OPEN' : 'PAID') || !t.lines.length) throw new ConflictException('e-Adisyon açık, fatura ödenmiş adisyon ister.');
    // Karttan gelen cari yalnız öneridir; fatura ancak borç başka cariye yazıldıysa engellenir.
    const partyId = t.payments.find(p => p.partyId)?.partyId;
    if (partyId && partyId !== who.party?.id) throw new ConflictException('Adisyonun cari müşterisini seçin.');
    if (dto.kind === 'INVOICE' && ((!who.party && !who.saved) || !who.taxpayer)) throw new ConflictException('Kayıtlı e-Fatura müşterisi seçin.');
    const buyer = await this.recipient(tx, s, dto, who);
    const {accountId,branchId,businessId} = s;
    const key = (addition ? 'addition:' : 'invoice:') + id;
    const where = { accountId_key:{accountId,key} };
    const prior = await tx.posFiscalDocument.findUnique({ where });
    if (prior?.status === 'OK') {
      if (prior.kind !== dto.kind) throw new ConflictException('Bu adisyon zaten faturalı.');
      // Yanıtı kaybolan aynı istek önceki sonucu alır; ikinci kasanın başka alıcısı "kesildi" sanmamalı. Kesilen alıcı söylenmez.
      const issued = (prior.payload as {buyer?:Record<string,unknown>} | null)?.buyer;
      if (issued?.taxId && issued.taxId !== buyer.taxId) fail(409,'POS_DOCUMENT_BUYER',tmsg('Bu adisyonun belgesi başka bir alıcıya düzenlenmiş. Belge listesini yenileyin.'));
      if (issued && !sameBuyer(issued, buyer)) fail(409,'POS_DOCUMENT_BUYER',tmsg('Bu adisyonun belgesi aynı vergi numarasıyla ama başka alıcı bilgileriyle düzenlenmiş. Belge listesini yenileyin.'));
      return prior;
    }
    const settings = await tx.eInvoiceSettings.findUnique({ where:{businessId}, select:{provider:true} });
    const input = { key, kind:dto.kind, buyer, provider:settings?.provider ?? 'NONE', amount:t.total, detail:linesOf(t) };
    const result = this.driver.issue(input);
    const data = { amount:t.total, kind:dto.kind, payload:json(input), status:result ? 'OK':'FAILED', ...result,
      error:result ? null : 'Ne yapmalı? E-belge entegratörünü ve deneme sürücüsünü kontrol edip yeniden deneyin.' };
    const doc = await tx.posFiscalDocument.upsert({ where, create:{...data,accountId,branchId,key,ticketId:id}, update:{...data,attempts:{increment:1}} });
    if (result) await this.print(tx,s,id);
    return doc;
  }

  async transfer(tx: Tx, t: Ticket, cfg: PosFiscalConfig) {
    const { accountId, branchId, id:ticketId } = t;
    if (t.status !== 'PAID' || cfg.accounting === 'NONE') throw new ConflictException('Ödenmiş adisyon ve muhasebe bağlantısı gerekli.');
    const key = 'transfer:' + ticketId;
    const where = {accountId_key:{accountId,key}};
    const prior = await tx.posFiscalDocument.findUnique({ where });
    if (prior?.status === 'OK') return prior;
    const payments = paymentMap(t,cfg.mappings as unknown as Mapping[]);
    const input = { key, kind:'TRANSFER', provider:cfg.accounting, amount:t.total, detail:{ lines:linesOf(t), payments, refunds:t.refunds.filter(r => r.saleId).map(r => r.amount) } };
    const missing = payments.filter(p => !p.type || !p.account);
    const error = missing.length ? 'Kasa/banka eşlemesi eksik · ' + missing.map(p => p.method).join(', ') :
      this.driver.transfer(input) ? null : 'Muhasebe bağlantısını denetleyin ve yeniden deneyin.';
    const data = { kind:input.kind, status:error ? 'FAILED':'OK', amount:t.total, payload:json(input), error };
    return tx.posFiscalDocument.upsert({ where, create:{...data,accountId,branchId,key,ticketId}, update:{...data,attempts:{increment:1}} });
  }

  async batch(s: Scope, now = new Date()) {
    const ids = await this.db.run(s, tx => tx.posTicket.findMany({ where:{ branchId:s.branchId, businessId:s.businessId, status:'PAID',
      closedAt:{gte:windowStart(now),lte:now} }, select:{id:true} }));
    let failed = 0;
    for (const {id} of ids) {
      const doc = await this.db.run(s,async tx => {
        await lockTicket(tx,s,id);
        return this.transfer(tx,await ticket(tx,s,id),await tx.posFiscalConfig.findUniqueOrThrow({where:{branchId:s.branchId}}));
      });
      if (doc.status === 'FAILED') failed++;
    }
    return { count:ids.length, failed };
  }
  async tick() {
    const accounts = await this.db.run({},tx => tx.$queryRaw<{accountId:string}[]>`SELECT pos_fiscal_due_accounts() AS "accountId"`);
    for (const {accountId} of accounts) {
      const branches = await this.db.run({accountId},async tx => {
        const configs = await tx.posFiscalConfig.findMany({where:{accounting:{not:'NONE'}}});
        return tx.branch.findMany({where:{id:{in:configs.map(c => c.branchId)},archivedAt:null},select:{id:true,businessId:true}});
      });
      for (const b of branches) await this.batch({accountId,branchId:b.id,businessId:b.businessId})
        .catch(() => Logger.error('Muhasebe aktarımı tamamlanamadı.'));
    }
  }
  onModuleInit() {
    if (process.env.NODE_ENV !== 'test') {
      this.timer = setInterval(() => void this.tick().catch(() => Logger.error('Aktarım sırası okunamadı.')),3600000);
      this.timer.unref();
    }
  }
  onModuleDestroy() { clearInterval(this.timer); }
}
