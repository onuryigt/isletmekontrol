import { ChannelDecision, channelReport } from './channel-report';
import { FieldDecision, fieldReport, recordField } from './field-report';
import { RateLimit } from '../../common/rate-limit';
import { readTgoStage, TgoRead } from '../delivery/tgo-stage';
import { Body, Put, Post, HttpCode, BadRequestException, ConflictException, Controller, Get, Header, Param, ParseUUIDPipe } from '@nestjs/common';
import type { Access } from '../../access/access';
import { effectiveAccountState } from '../../billing/account-state';
import { CurrentAccess, RequirePermission } from '../../common/decorators';
import { PrismaService, type Tx } from '../../db/prisma.service';
import { syncStateOf } from '../../pos-hub/sync-state';
import { bridgeMode, marketplaces } from '../delivery/bridge';
import { adminScope, settings, type Settings } from '../delivery/settings';
import { LABELS } from '../delivery/workflow';
import { byItem } from '../catalog-rows';
import { membersWithAccess } from '../members';
import { loadStockOuts } from '../option-defs';
import { canTakePayment, effectiveSettings, isRole } from '../settings';
import { isPracticeAi } from './ai';
import { aiAccessReason } from './ai-access';
import { targetHoursFromWeek } from '../../settings/working-hours';
import { platformAiKey } from '../../platform/ai-settings.controller';

type Status = 'configured' | 'missing' | 'blocked' | 'optional';
type Check = { key: string; title: string; status: Status; detail: string; required: boolean; marketPaused?: true };
const essential = new Set(['business', 'catalog', 'staff', 'terminals', 'payments']);
const check = (key: string, title: string, status: Status, detail: string): Check =>
  ({ key, title, status, detail, required: essential.has(key) });

const pausedCheck = (key: string, title: string): Check => ({
  ...check(key, title, 'blocked', 'Bu şubede Market üzerinden duraklatıldı. Kullanılacaksa hesap sahibi Market’ten devam ettirip ayarları yeniden kontrol etsin.'),
  marketPaused: true,
});

export function marketplaceCheck(key: string, cfg: Settings, items: Set<string>): Check {
  const entry = cfg.platforms[key];
  const label = LABELS[key];
  if (!entry?.enabled) return check(key, label, 'optional', 'Kanal kapalı. Kullanıyorsanız mağaza bağlantısını ekleyin.');
  if (entry.driver !== 'bridge') return check(key, label, 'blocked', 'Örnek bağlantı. Gerçek sipariş alınamaz.');
  const origin = process.env.DELIVERY_BRIDGE_ORIGIN ?? '';
  if (!bridgeMode() || !URL.canParse(origin) || !origin.startsWith('https://') || new URL(origin).origin !== origin) {
    return check(key, label, 'blocked', 'Platform köprüsü yapılandırılmamış. Bağlantı hizmeti gerekiyor.');
  }
  if (!entry.secret || !/^[a-zA-Z0-9_-]{1,80}$/.test(entry.remoteBranch ?? '')) return check(key, label, 'blocked', 'Şube kodunu ve bağlantı anahtarını kontrol edin.');
  if (!entry.mappings.length || entry.mappings.some(m => !items.has(m.itemId))) {
    return check(key, label, 'missing', 'Ürün kodlarını şubede satışa açık ürünlerle eşleyin.');
  }
  return check(key, label, 'configured', entry.mappings.length + ' ürün kodu eşlenmiş. Sağlayıcıdan sipariş akışı doğrulanmadı.');
}

async function migrationCheck(tx: Tx, access: Access, branchId: string, businessId: string, paused: boolean): Promise<Check> {
  const title = 'GoPOS satış geçmişi';
  if (!access.moduleEnabled('SALES') || !access.coversBranch('POS_HUB_MANAGE', { id: branchId, businessId })) {
    return check('migration', title, 'optional', 'Aktarım için satış modülü ve kasa bağlantı merkezi yetkisi gerekiyor.');
  }
  if (paused) return pausedCheck('migration', title);
  const sources = await tx.salesSource.findMany({
    where: { businessId, branchId, archivedAt: null, adapter: 'GOPOS', kind: 'PULL' },
    select: { syncState: true, syncFailures: true },
  });
  if (!sources.length) return check('migration', title, 'optional', 'Bağlantı yok. Geçmiş gerekiyorsa önce tek bir kapalı günü karşılaştırın.');
  if (sources.some(s => s.syncFailures > 0)) return check('migration', title, 'blocked', 'Aktarım hatası var. Bağlantı merkezindeki olayları inceleyin.');
  const done = sources.filter(s => {
    const run = syncStateOf(s.syncState).lastRun;
    return run?.ok && run.done;
  }).length;
  return check('migration', title, done === sources.length ? 'configured' : 'missing',
    done + ' / ' + sources.length + ' dönem tamamlandı. Fiş sayılarını ve gün sonlarını kaynak raporla karşılaştırın.');
}

/** Read stored configuration only. Never provision payment defaults, probe devices or call a provider here. */
export async function readiness(tx: Tx, access: Access, id: string, now = new Date()) {
  const scope = await adminScope(tx, access, id);
  const { accountId, branchId, businessId } = scope;
  const branch = { id: branchId, businessId };
  const atBranch = { accountId, branchId };
  const paired = { ...atBranch, pairedAt: { not: null }, tokenHash: { not: null }, revokedAt: null };
  const account = await tx.account.findUniqueOrThrow({
    where: { id: accountId },
    select: { status: true, trialEndsAt: true, accessEndsAt: true, freeAccessFrom: true, freeAccessUntil: true, deletionScheduledFor: true },
  });
  const writable = ['ACTIVE', 'TRIAL'].includes(effectiveAccountState(account, now).status);
  const sales = access.moduleEnabled('SALES') && access.moduleEnabled('POS');
  const cfg = await settings(tx, scope);
  // Kurulum sihirbazıyla aynı ölçü: haftalık saat ya da ciro hedefinin saati.
  const hours = targetHoursFromWeek(await tx.branchWorkingHours.findMany({ where: { branchId }, orderBy: { weekday: 'asc' } })) ??
    await tx.branchSalesTarget.findFirst({ where: { branchId }, select: { openHour: true } });
  const members = (await membersWithAccess(tx, accountId)).filter(m => m.access.coversBranch('POS_SELL', branch));
  const cashiers = members.filter(m => m.access.coversBranch('POS_TAKE_PAYMENT', branch));
  const pinCount = await tx.posStaffPin.count({ where: {
    accountId, membershipId: { in: cashiers.map(m => m.membershipId) },
    OR: [{ lockedUntil: null }, { lockedUntil: { lte: now } }],
  } });
  const tables = await tx.posTable.count({ where: { ...atBranch, archivedAt: null, area: { archivedAt: null } } });
  const terminals = await tx.posTerminal.findMany({
    where: { ...paired, OR: [{ directPinLockedUntil: null }, { directPinLockedUntil: { lte: now } }] },
    select: { settings: true, profile: { select: { role: true, settings: true, archivedAt: true } } },
  });
  const business = await tx.posSettings.findUnique({ where: { businessId }, select: { settings: true } });
  const registers = terminals.filter(t => {
    const profile = t.profile?.archivedAt ? null : t.profile;
    if (profile && isRole(profile.role) && !canTakePayment(profile.role)) return false;
    const { values } = effectiveSettings({ business: business?.settings, profile: profile?.settings, terminal: t.settings });
    return values.quickSales || (values.tableSales && tables > 0);
  }).length;
  const products = await tx.posMenuItem.findMany({
    where: { accountId, businessId, active: true, archivedAt: null },
    select: { id: true, price: true, openPrice: true },
  });
  const stockOuts = await loadStockOuts(tx, branchId);
  const pricesOf = byItem(await tx.posMenuItemPrice.findMany({ where: { branchId }, select: { itemId: true, price: true, available: true } }));
  const available = products.filter(p => pricesOf(p.id).every(row => row.available !== false) && !stockOuts.items.has(p.id) && (p.openPrice || (pricesOf(p.id)[0]?.price ?? p.price) > 0));
  const methods = await tx.posPaymentMethod.count({ where: { accountId, businessId, archivedAt: null, kind: 'CASH' } });
  const printers = await tx.posPrinter.findMany({
    where: { ...atBranch, businessId, archivedAt: null, kind: 'PRINTER', deviceType: { not: 'LABEL' } },
    select: { lastPrintedAt: true, lastErrorAt: true },
  });
  const faults = printers.filter(p => p.lastErrorAt && (!p.lastPrintedAt || p.lastPrintedAt < p.lastErrorAt)).length;
  const untested = printers.filter(p => !p.lastPrintedAt).length;
  const fiscal = await tx.posFiscalDevice.count({ where: atBranch });
  // A missing Market row leaves existing installations under their original settings.
  // Fetch only paused keys, never the customer file or connection credentials.
  const pauses = await tx.$queryRaw<{key: string}[]>`SELECT integration_key AS key FROM market_installations
    WHERE account_id=${accountId}::uuid AND branch_id=${branchId}::uuid AND NOT enabled
      AND integration_key IN ('QR_MENU','ANDROID_CALLER_ID','GOPOS_CUSTOMERS','GOPOS')`;
  const paused = new Set(pauses.map(row => row.key));
  const caller = paused.has('ANDROID_CALLER_ID') ? 0 : await tx.posCallerDevice.count({ where: paired });
  const customers = paused.has('GOPOS_CUSTOMERS') ? 0 : await tx.posCustomer.count({ where: atBranch });
  const couriers = members.filter(m => cfg.branch.couriers.includes(m.membershipId)).length;
  const ai = !aiAccessReason(access, branch, writable) && (isPracticeAi() || !!(await platformAiKey(tx, branchId)));
  const ids = new Set(available.map(p => p.id));
  const checks: Check[] = [
    check('business', 'İşletme ve şube', writable && sales ? 'configured' : 'blocked',
      !writable ? 'Hesap satış işlemlerine kapalı.' : !sales ? 'Satış ve POS modüllerini açın.' : hours ? 'Şube ve satış modülleri açık. Çalışma saatleri kayıtlı.' : 'Şube ve satış modülleri açık. Çalışma saatleri girilmedi.'),
    await migrationCheck(tx, access, branchId, businessId, paused.has('GOPOS')),
    paused.has('GOPOS_CUSTOMERS') ? pausedCheck('customers', 'GoPOS müşteri ve adres aktarımı') :
      check('customers', 'Müşteri ve adresler', customers ? 'configured' : 'optional',
        customers ? customers + ' müşteri kayıtlı. Aktarımın tamlığını kaynakla karşılaştırın.' : 'Gerekirse müşteri dosyasını önizleyin.'),
    check('catalog', 'Satış kataloğu', available.length ? 'configured' : 'missing',
      available.length ? available.length + ' ürün satışa açık. Fiyatları ve KDV oranlarını kontrol edin.' : 'Şubede stokta ve fiyatı tanımlı bir ürün hazırlayın.'),
    check('ai', 'Menü asistanı', ai ? 'configured' : 'optional',
      ai && isPracticeAi() ? 'Yerel deneme. Yalnızca örnek sonuçlar gösterilir.' : ai ? 'Modül, kullanım yetkisi ve sağlayıcı anahtarı var. Sağlayıcıya istek gönderilmedi.' : 'Yapay zekâ kapalı. Ürün ve fotoğrafları elle ekleyebilirsiniz.'),
    paused.has('QR_MENU') ? pausedCheck('qr', 'QR menü') :
      check('qr', 'QR menü', cfg.qr.published ? 'configured' : 'optional',
        cfg.qr.published ? 'Yayın açık. Menü bağlantısını telefonda kontrol edin.' : 'Menü yayını kapalı.'),
    check('floor', 'Salon ve masalar', tables ? 'configured' : 'optional',
      tables ? tables + ' etkin masa var.' : 'Masalı satış için salona masa ekleyin.'),
    check('staff', 'Personel ve PIN', pinCount ? 'configured' : 'missing',
      pinCount ? pinCount + ' personelde satış, tahsilat yetkisi ve açık PIN var.' : 'Satış ve tahsilat yetkili personele PIN tanımlayın. PIN kilidini kontrol edin.'),
    check('terminals', 'Kasa eşleştirme', registers ? 'configured' : 'missing',
      registers ? registers + ' kasa eşleşmiş. Cihazda PIN ile giriş yapın.' : 'Kasa profilinde terminal eşleyin. Hızlı satış kapalıysa masa ekleyin.'),
    check('payments', 'Deneme tahsilatı', methods ? 'configured' : 'missing',
      methods ? 'Nakit yöntemi açık. Banka ve kart bağlantısı doğrulanmadı.' : 'Ödeme yöntemlerini açın ve nakit yöntemini etkinleştirin.'),
    check('printers', 'Yazıcılar', faults ? 'blocked' : untested ? 'missing' : printers.length ? 'configured' : 'optional',
      faults ? faults + ' yazıcıda son işlem hatalı. Bağlantıyı kontrol edin.' : untested ? untested + ' yazıcı denenmedi. Deneme fişi yazdırın.' : printers.length ? printers.length + ' yazıcı çıktı verdi.' : 'Fiş veya mutfak çıktısı gerekiyorsa yazıcı tanımlayın.'),
    check('fiscal', 'ÖKC ve mali fiş', 'blocked', fiscal + ' cihaz tanımlı. Gerçek mali fiş sürücüsü ve fiziksel doğrulama gerekiyor.'),
    paused.has('ANDROID_CALLER_ID') ? pausedCheck('caller', 'Android arayan kimliği') :
      check('caller', 'Android arayan kimliği', !cfg.branch.phone ? 'optional' : caller ? 'configured' : 'optional',
        !cfg.branch.phone ? 'Telefon siparişi kapalı.' : caller ? caller + ' telefon eşleşmiş. Ayrı test hattından doğrulayın.' : 'Kullanacaksanız test telefonunu eşleyin.'),
    ...marketplaces.map(key => marketplaceCheck(key, cfg, ids)),
    check('courier', 'Kendi kuryem', !cfg.branch.assign ? 'optional' : couriers ? 'configured' : 'missing',
      !cfg.branch.assign ? 'Kurye atama kapalı.' : couriers ? couriers + ' yetkili kurye seçili.' : 'Kurye atama açık. Yetkili personel seçin.'),
  ];
  return { branchId, businessId, checkedAt: now.toISOString(), readyForLive: false,
    readyForTrial: checks.every(c => !c.required || c.status === 'configured'), checks };
}

@Controller('pos/onboarding/:branchId')
@RequirePermission('POS_MANAGE')
export class ReadinessController {
  constructor(private db: PrismaService) {}

  @Get('channel-lab')
  @Header('Cache-Control', 'no-store')
  channels(@CurrentAccess() access: Access, @Param('branchId', new ParseUUIDPipe()) id: string) {
    return this.db.run(access, tx => channelReport(tx,access,id));
  }

  @Put('channel-lab')
  @Header('Cache-Control', 'no-store')
  testChannel(@CurrentAccess() access: Access, @Param('branchId', new ParseUUIDPipe()) id: string, @Body() body: ChannelDecision) {
    return this.db.run(access, tx => channelReport(tx,access,id,body));
  }

  @Post('channel-lab/tgo-read')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @RateLimit({name:'tgo-test-read',limit:6,windowSec:60,by:['user']})
  async readTestPackage(@CurrentAccess() access:Access, @Param('branchId',new ParseUUIDPipe()) id:string, @Body() body:TgoRead) {
    const verify = () => this.db.run(access, async tx => {
      const report = await channelReport(tx,access,id);
      const channel = report.channels.find(c=>c.platform===body.platform);
      if (!channel || channel.revision!==body.revision) throw new ConflictException('Test sonucunu yenileyin.');
      if (!channel.localAt || !channel.checks.some(c=>c.key==='tgo_package') || !channel.checks.every(c=>c.passed))
        throw new BadRequestException('Önce güncel yerel kontrolleri tamamlayın.');
      return {accountId:access.accountId,branchId:report.branchId};
    });
    // Do not keep a transaction or branch lock open during network I/O.
    const result = await readTgoStage(await verify(),body);
    await verify();
    return result;
  }

  @Get('field')
  @Header('Cache-Control', 'no-store')
  field(@CurrentAccess() access: Access, @Param('branchId', new ParseUUIDPipe()) id: string) {
    return this.db.run(access, async tx => {
      const {accountId,branchId}=await adminScope(tx,access,id);
      return {branchId,items:await fieldReport(tx,accountId,branchId)};
    });
  }

  @Put('field')
  @Header('Cache-Control', 'no-store')
  save(@CurrentAccess() access: Access, @Param('branchId', new ParseUUIDPipe()) id: string, @Body() body: FieldDecision) {
    return this.db.run(access, tx => recordField(tx,access,id,body));
  }

  @Get('readiness')
  @Header('Cache-Control', 'no-store')
  read(@CurrentAccess() access: Access, @Param('branchId', new ParseUUIDPipe()) id: string) {
    return this.db.run(access, tx => readiness(tx, access, id));
  }
}
