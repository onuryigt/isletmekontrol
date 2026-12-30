/** POS-6 terminalden yazdırma istekleri (docs/pos-6.md §3.2). */
import { IsIn, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min } from 'class-validator';

export const PRINT_REQUEST_KINDS = ['REPRINT_BILL', 'TEST', 'MESSAGE', 'REPRINT_KITCHEN', 'PAYMENT_RECEIPT'] as const;
export type PrintRequestKind = (typeof PRINT_REQUEST_KINDS)[number];

/** Kasadan ürün etiketi. */
export class LabelRequestDto {
  @IsUUID() clientRequestId!: string;
  @IsUUID() menuItemId!: string;
  @IsOptional() @IsInt() @Min(1) @Max(100) copies?: number;
}

export class PrintRequestDto {
  /** İstemcinin ürettiği UUID: çevrimdışı kuyruk aynı isteği aynı kimlikle yeniden yollar. */
  @IsUUID() clientRequestId!: string;
  @IsIn(PRINT_REQUEST_KINDS) kind!: PrintRequestKind;
  @IsOptional() @IsUUID() ticketId?: string;
  /** PAYMENT_RECEIPT: fişi istenen ödeme. */
  @IsOptional() @IsUUID() paymentId?: string;
  @IsOptional() @IsUUID() printerId?: string;
  /** MESSAGE: en çok 200 karakter (fazlası 400 POS_MESSAGE_TOO_LONG; doğrulama serviste). */
  @IsOptional() @IsString() @MaxLength(2000) message?: string;
  @IsOptional() @IsUUID() tableId?: string;
}
