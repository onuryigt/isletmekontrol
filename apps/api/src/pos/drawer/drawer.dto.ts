import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, ArrayUnique, IsArray, IsBoolean, IsIn, IsInt, IsISO8601, IsOptional, IsString, IsUUID, Length, Matches, Max, MaxLength, Min, ValidateNested } from 'class-validator';
import { ApprovalPinDto } from '../pos.dto';
import { REPORT_SECTIONS, type ReportSection } from '../printing/print-types';
import { POS_LANGUAGES, type PosLanguage } from '../settings';
import { FOREIGN_CODES, type ForeignCode } from '../foreign-cash';
import { COUNT_KINDS, type CountKind } from './rules';

const trim = ({ value }: { value: unknown }) => typeof value === 'string' ? value.trim() : value;

export class Opening {
  /** Yanıtı kaybolan istek aynı kimlikle yinelenir; kasa ikinci kez açılmaz (docs/pos-8.md "Aynı isteğin tekrarı"). */
  @IsOptional() @IsUUID() clientRequestId?: string;
  @IsInt() @Min(0) @Max(2_000_000_000) opening!: number;
}

export class Movement {
  /** Yanıtı kaybolan istek aynı kimlikle yinelenir; ikinci kayıt açılmaz (docs/pos-8.md "Aynı isteğin tekrarı"). */
  @IsOptional() @IsUUID() clientRequestId?: string;
  /** İşlemin girildiği ekranda açık görünen kasa oturumu. Açık kasa artık başkaysa hiçbir şey yazılmaz (docs/pos-8.md "İşlemin kasa oturumu"). */
  @IsOptional() @IsUUID() sessionId?: string;
  /** TRANSFER: para aynı şubenin başka bir açık kasasına geçer. */
  @IsIn(['IN', 'OUT', 'DROP', 'HANDOVER', 'TRANSFER']) kind!: 'IN' | 'OUT' | 'DROP' | 'HANDOVER' | 'TRANSFER';
  /** Yalnız TRANSFER: paranın gittiği kasa. */
  @IsOptional() @IsUUID() toDrawerId?: string;
  /** Yalnız TRANSFER: ekranda görülen hedef kasanın açık oturumu. Hedef kapanıp yeniden açıldıysa hiçbir şey yazılmaz. */
  @IsOptional() @IsUUID() toSessionId?: string;
  @IsOptional() @IsUUID() cashierId?: string;
  @IsOptional() @IsInt() @Min(1) @Max(2_000_000_000) amount?: number;
  @IsString() @MaxLength(300) reason!: string;
}

export class ExpenseInput {
  /** Yanıtı kaybolan istek aynı kimlikle yinelenir; ikinci kayıt açılmaz (docs/pos-8.md "Aynı isteğin tekrarı"). */
  @IsOptional() @IsUUID() clientRequestId?: string;
  /** İşlemin girildiği ekranda açık görünen kasa oturumu. Açık kasa artık başkaysa hiçbir şey yazılmaz (docs/pos-8.md "İşlemin kasa oturumu"). */
  @IsOptional() @IsUUID() sessionId?: string;
  @IsOptional() @IsUUID() id?: string;
  @IsOptional() @IsBoolean() remove?: boolean;
  @IsOptional() @IsString() @MaxLength(300) description?: string;
  @IsOptional() @IsUUID() categoryId?: string;
  @IsOptional() @IsInt() @Min(1) @Max(2_000_000_000) amount?: number;
  @IsOptional() @IsString() @MaxLength(300) reason?: string;
  @IsOptional() @ValidateNested() @Type(() => ApprovalPinDto) approval?: ApprovalPinDto;
}

class Denomination {
  @IsInt() value!: number;
  @IsInt() @Min(0) @Max(1_000_000) count!: number;
}
const OTHER_KINDS = COUNT_KINDS.filter(k => k !== 'CASH');
/** Nakit dışındaki bir ödeme türünde sayılan toplam. İade satışı aşabilir, tutar eksi olabilir. */
class CountLine {
  @IsIn(OTHER_KINDS) kind!: CountKind;
  @IsInt() @Min(-2_000_000_000) @Max(2_000_000_000) amount!: number;
}
/** Kasadaki döviz; dövizin yüzde biri. */
class ForeignCountLine {
  @IsIn(FOREIGN_CODES) code!: ForeignCode;
  @IsInt() @Min(0) @Max(2_000_000_000) amount!: number;
}
/** Ara sayım: kasa kapanmaz, eldeki nakit ve istenirse öteki ödeme türleri sayılır. Aynı `clientRequestId` ikinci kayıt açmaz. */
export class SpotCount {
  @IsUUID() clientRequestId!: string;
  /** Sayımı yapan ekranda açık görünen kasa oturumu. Kasa bu arada kapanıp açıldıysa sayım yazılmaz. */
  @IsUUID() sessionId!: string;
  @IsOptional() @IsInt() @Min(0) @Max(2_000_000_000) cash?: number;
  @IsOptional() @IsArray() @ArrayMaxSize(12) @ValidateNested({ each: true }) @Type(() => Denomination) denominations?: Denomination[];
  /** Nakit dışındaki türler. Gönderilmezse yalnız nakit sayılır (eski ekran). */
  @IsOptional() @IsArray() @ArrayMaxSize(OTHER_KINDS.length) @ArrayUnique((c: CountLine | null) => c?.kind) @ValidateNested({ each: true }) @Type(() => CountLine) counts?: CountLine[];
  /** Kasadaki dövizler; `cash` ve `denominations` yalnız işletmenin birimidir. */
  @IsOptional() @IsArray() @ArrayMaxSize(FOREIGN_CODES.length) @ArrayUnique((c: ForeignCountLine | null) => c?.code) @ValidateNested({ each: true }) @Type(() => ForeignCountLine) foreign?: ForeignCountLine[];
  @IsOptional() @IsString() @MaxLength(300) note?: string;
}
/** Ara sayımın onayı ya da reddi. Ret gerekçe ister. */
export class SpotCountDecision {
  @IsIn(['APPROVED', 'REJECTED']) decision!: 'APPROVED' | 'REJECTED';
  @IsOptional() @IsString() @MaxLength(300) note?: string;
}
class Bank {
  @IsString() @MaxLength(80) name!: string;
  @IsInt() @Min(-2_000_000_000) @Max(2_000_000_000) amount!: number;
}
/** Kuyruğunda gönderilmemiş ödeme olan cihaz, onay verilirken ekranda göründüğü biçimiyle. */
class SeenQueue {
  @IsUUID() terminalId!: string;
  @IsInt() @Min(0) @Max(100_000) payments!: number;
  @IsInt() @Min(0) @Max(2_000_000_000) amount!: number;
}
export class DayEnd {
  @IsUUID() sessionId!: string;
  @IsInt() @Min(0) @Max(2_000_000_000) carryOver!: number;
  @IsOptional() @IsInt() @Min(0) @Max(2_000_000_000) cash?: number;
  @IsOptional() @IsArray() @ArrayMaxSize(12) @ValidateNested({ each: true }) @Type(() => Denomination) denominations?: Denomination[];
  /** `SpotCount.foreign` ile aynı. */
  @IsOptional() @IsArray() @ArrayMaxSize(FOREIGN_CODES.length) @ArrayUnique((c: ForeignCountLine | null) => c?.code) @ValidateNested({ each: true }) @Type(() => ForeignCountLine) foreign?: ForeignCountLine[];
  @IsArray() @ArrayMaxSize(50) @ValidateNested({ each: true }) @Type(() => Bank) banks!: Bank[];
  @IsInt() @Min(-2_000_000_000) @Max(2_000_000_000) mobile!: number;
  @IsOptional() @IsString() @MaxLength(300) reason?: string;
  @IsOptional() @IsBoolean() print?: boolean;
  /** POS-10b: cihaz kuyruğunda gönderilmemiş çevrimdışı ödeme olduğu bilinerek kapat. */
  @IsOptional() @IsBoolean() offlineQueueAck?: boolean;
  /** Onay verilirken ekranda görünen kuyruklar. Kayıt anında yeni cihaz ya da farklı tutar varsa hiçbir şey yazılmaz. */
  @IsOptional() @IsArray() @ArrayMaxSize(500) @ValidateNested({ each: true }) @Type(() => SeenQueue) offlineQueueSeen?: SeenQueue[];
  /** false: yalnız bu kasa sayılır, gün sürer. Verilmezse kasayla birlikte gün sonu da alınır. */
  @IsOptional() @IsBoolean() endDay?: boolean;
}
/** Kasaları sayılmış günün gün sonu. `businessDate` yalnız unutulan gün için gönderilir. */
export class FinishDay {
  @IsOptional() @Matches(/^\d{4}-\d\d-\d\d$/) @IsISO8601({ strict: true }) businessDate?: string;
  @IsOptional() @IsBoolean() print?: boolean;
  @IsOptional() @IsBoolean() offlineQueueAck?: boolean;
  /** `DayEnd.offlineQueueSeen` ile aynı. */
  @IsOptional() @IsArray() @ArrayMaxSize(500) @ValidateNested({ each: true }) @Type(() => SeenQueue) offlineQueueSeen?: SeenQueue[];
}

/** Bugün alınan gün sonunu geri açar; tarih gönderilmez. `approval`, isteyen yönetici değilse gerekir. */
/** Ekranda görülen kapanış: arada gün değiştiyse ya da yeniden kapandıysa istek reddedilir. */
export class ExpectedDay {
  @Matches(/^\d{4}-\d{2}-\d{2}$/) day!: string;
  @IsInt() @Min(1) @Max(1000) part!: number;
}

export class ReopenDay {
  @IsOptional() @IsString() @MaxLength(300) reason?: string;
  @IsOptional() @ValidateNested() @Type(() => ApprovalPinDto) approval?: ApprovalPinDto;
  @IsOptional() @ValidateNested() @Type(() => ExpectedDay) expected?: ExpectedDay;
}

export const TICKET_STATES = ['OPEN', 'CLOSED'] as const;
export type TicketState = typeof TICKET_STATES[number];
export class ReportFilter {
  @IsOptional() @IsISO8601() from?: string;
  @IsOptional() @IsISO8601() to?: string;
  @IsOptional() @IsUUID() memberId?: string;
  @IsOptional() @IsUUID() terminalId?: string;
  @IsOptional() @IsIn(['shift', 'branch']) scope?: string;
  /** Yalnız bu salonun masalarındaki adisyonlar. Masasız satış ve cari tahsilat hiçbir salona girmez. */
  @IsOptional() @IsUUID() areaId?: string;
  /** Açık ya da kapanmış (ödenmiş, iptal) adisyonlar; verilmezse ikisi de. */
  @IsOptional() @IsIn(TICKET_STATES) ticketState?: TicketState;
  @IsOptional() @IsIn(['yes']) print?: string;
  /** Yalnız `print` ile: fişin basılacağı yazıcı. Verilmezse şubenin varsayılanı. */
  @IsOptional() @IsUUID() printerId?: string;
}

/** X raporunu yazdırma isteği. Aynı `clientRequestId` ikinci fiş bastırmaz. */
export class ReportPrint {
  @IsUUID() clientRequestId!: string;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(3) @ArrayUnique() @IsIn(REPORT_SECTIONS, { each: true }) sections!: ReportSection[];
  @IsIn(['shift', 'branch']) scope!: 'shift' | 'branch';
  @IsOptional() @IsISO8601() from?: string | null;
  @IsOptional() @IsISO8601() to?: string | null;
  @IsOptional() @IsUUID() memberId?: string | null;
  @IsOptional() @IsUUID() terminalId?: string | null;
  /** `ReportFilter.areaId` ile aynı. */
  @IsOptional() @IsUUID() areaId?: string | null;
  /** `ReportFilter.ticketState` ile aynı. */
  @IsOptional() @IsIn(TICKET_STATES) ticketState?: TicketState | null;
  /** Fişin basılacağı yazıcı; verilmezse terminalin adisyon yazıcısı. */
  @IsOptional() @IsUUID() printerId?: string | null;
  @IsOptional() @IsArray() @ArrayMaxSize(50) @IsString({ each: true }) @MaxLength(200, { each: true }) categories?: string[] | null;
  @IsOptional() @IsBoolean() options?: boolean | null;
  @IsOptional() @IsIn(POS_LANGUAGES) language?: PosLanguage | null;
}

export class DrawerRules {
  @IsInt() @Min(0) @Max(1000) noSaleLimit!: number;
  @IsInt() @Min(0) @Max(100) treatPoints!: number;
  @IsInt() @Min(0) @Max(10000) deviation!: number;
  @IsBoolean() resetStock!: boolean;
  /** Kasa en çok kaç saat açık kalsın. null: kapalı; gönderilmezse kayıtlı değer değişmez. */
  @IsOptional() @IsInt() @Min(1) @Max(48) maxOpenHours?: number | null;
}
/** Şubenin yeni kasası (docs/sozlesme/cok-kasa.md). */
export class TillInput {
  @Transform(trim) @IsString() @Length(1, 40) name!: string;
}
export class TillUpdate {
  @IsOptional() @Transform(trim) @IsString() @Length(1, 40) name?: string;
  @IsOptional() @IsInt() @Min(0) @Max(1000) sortOrder?: number;
}
export class Resolution {
  @IsUUID() saleId!: string;
  @IsString() @MaxLength(300) note!: string;
}
