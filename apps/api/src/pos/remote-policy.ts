import { HttpException, Injectable } from '@nestjs/common';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayUnique, IsArray, IsBoolean, IsIn, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min, ValidateNested } from 'class-validator';
import type { PosApprovalRequest } from '@prisma/client';

import { MemoryPushSender } from '../notifications/push';
import { MemorySmsSender } from '../phone/sms';
import { PreviewRuleDto } from './ops.dto';
import { ACTION_PERMISSION, APPROVAL_ACTIONS } from './ops-policy';
import type { MemberAccess } from './members';
import { tmsg } from '../i18n/msg';

class DestinationDto {
  @IsUUID() membershipId!: string;
  /** Tek kasa (eski istemci). Yeni istemci `terminalIds` gönderir. */
  @IsOptional() @IsUUID() terminalId?: string;
  @IsOptional() @IsArray() @ArrayMaxSize(20) @ArrayUnique() @IsUUID('all', { each: true }) terminalIds?: string[];
  /** Telefona da bildirim gitsin. Yazılmadıysa yalnız kasa seçilmemiş kişinin telefonuna gider. */
  @IsOptional() @IsBoolean() app?: boolean;
}

export class RemotePolicyDto {
  @IsInt() @Min(1) @Max(120) minutes!: number;
  @IsIn(['WAIT', 'REJECT']) timeout!: 'WAIT' | 'REJECT';
  @IsArray() @ArrayMaxSize(100) @ArrayUnique() @IsUUID('all', { each: true }) roles!: string[];
  @IsArray() @ArrayMaxSize(200) @ArrayUnique((p) => p?.membershipId) @Type(() => DestinationDto) @ValidateNested({ each: true }) people!: DestinationDto[];
  @IsArray() @ArrayMaxSize(APPROVAL_ACTIONS.length) @ArrayUnique((p) => p?.action) @Type(() => PreviewRuleDto) @ValidateNested({ each: true }) rules!: PreviewRuleDto[];
}

export class DecisionDto {
  @IsIn(['APPROVED', 'REJECTED', 'CANCELED']) decision!: 'APPROVED' | 'REJECTED' | 'CANCELED';
  @IsOptional() @IsString() @MaxLength(500) note?: string;
  @IsOptional() @IsIn(['APP', 'PANEL', 'VENUE_PANEL']) channel?: string;
  @IsOptional() @IsString() @MaxLength(100) signature?: string;
}

export const defaults: RemotePolicyDto = { minutes: 5, timeout: 'WAIT', roles: [], people: [], rules: [] };

export function deadlines(now: Date, policy: RemotePolicyDto) {
  const smsAt = new Date(now.getTime() + policy.minutes * 60_000);
  // Bekletme de sınırlı: SMS için bir karar aralığı daha.
  const expiresAt = new Date(smsAt.getTime() + (policy.timeout === 'WAIT' ? policy.minutes * 60_000 : 0));
  return { smsAt, expiresAt };
}

/** Şubenin uzaktan onay ayarında onaycı mı (kimse seçilmemişse herkes)? */
export const chosen = (m: Pick<MemberAccess, 'access' | 'membershipId'>, policy: RemotePolicyDto) =>
  !policy.roles.length && !policy.people.length || policy.roles.includes(m.access.roleId) || policy.people.some(p => p.membershipId === m.membershipId);

export function eligible(m: Pick<MemberAccess, 'access' | 'membershipId'>, branch: { id: string; businessId: string }, action: string, policy: RemotePolicyDto) {
  const permission = ACTION_PERMISSION[action as keyof typeof ACTION_PERMISSION];
  return chosen(m, policy) && !!permission && m.access.coversBranch('POS_APPROVE', branch) && m.access.coversBranch(permission, branch);
}

/**
 * Uzaktan karar verebilir mi. İadede ve ödeme silmede hesap sahibi, seçili
 * kişiler arasında olmasa da karar verebilir; talep ona yalnız başka kimse
 * kalmayınca gider.
 */
export const canDecide: typeof eligible = (m, branch, action, policy) => eligible(m, branch, action, policy) || ((action === 'REFUND' || action === 'PAYMENT_DELETE') && m.access.isOwner);

/** Talebin gideceği kişiler: seçili onaycılar; hiçbiri kalmazsa ve `ownerDecides` ise (iade, sınırı aşan ödeme silme) hesap sahibi. */
export function remoteApprovers(members: MemberAccess[], branch: { id: string; businessId: string }, action: string, policy: RemotePolicyDto, allows: (m: MemberAccess) => boolean, ownerDecides: boolean) {
  const open = members.filter(allows);
  const picked = open.filter(m => eligible(m, branch, action, policy));
  return picked.length || !ownerDecides ? picked : open.filter(m => canDecide(m, branch, action, policy));
}

export function signature(row: PosApprovalRequest, member: string) {
  const key = process.env.POS_SESSION_SECRET || process.env.JWT_SECRET;
  if (!key) throw new Error('Oturum anahtarı tanımsız.');
  return createHmac('sha256', key).update(['pos-sms', row.accountId, row.id, member, row.expiresAt.getTime()].join(':')).digest('base64url');
}

export function validSignature(row: PosApprovalRequest, member: string, value: string) {
  const a = Buffer.from(signature(row, member));
  const b = Buffer.from(value);
  return a.length === b.length && timingSafeEqual(a, b);
}

export const approvalError = (statusCode: number, code: string, message: string) => new HttpException({ statusCode, code, message }, statusCode);

export function assertPending(row: PosApprovalRequest, now: Date) {
  if (row.decision === 'EXPIRED' || (row.decision === 'PENDING' && row.expiresAt <= now)) {
    throw approvalError(409, 'APPROVAL_EXPIRED', tmsg('Onay süresi doldu.'));
  }
  if (row.decision !== 'PENDING') throw approvalError(409, 'already_decided', tmsg('Talep daha önce sonuçlandı.'));
}

export function failureCode(error: unknown, action: string) {
  const code = error instanceof HttpException ? (error.getResponse() as { code?: string }).code : null;
  if (error instanceof HttpException && error.getStatus() === 404) return 'targets_changed';
  switch (code) {
    case 'POS_TICKET_CLOSED': case 'TICKET_CLOSED': return 'receipt_closed';
    case 'LINE_PAID': case 'TICKET_OVERPAID': case 'POS_TICKET_PAID': case 'paid_amount_exceeded': return 'paid_amount_exceeded';
    case 'TICKET_FISCAL_LOCKED': case 'TICKET_LOCKED': case 'receipt_locked': return 'receipt_locked';
    case 'POS_APPROVER_INVALID': case 'not_approver': return 'not_approver';
    case 'NOTE_REQUIRED': return 'note_required';
    case 'POS_PAYMENT_STATE': case 'POS_PAYMENT_NOT_FOUND': case 'POS_REFUND_INVALID':
    case 'POS_TARGET_AMBIGUOUS': case 'POS_UNDO_STALE': case 'TABLE_OCCUPIED':
    case 'TICKET_VERSION': case 'targets_changed': return 'targets_changed';
    default: return action === 'PRICE_DROP' || action === 'PRICE_INCREASE' ? 'price_change_failed' : action === 'PAYMENT_DELETE' ? 'payment_removal_failed' : 'apply_error';
  }
}

/** Dış kanallar deneme sürücüsünde kalır. */
@Injectable()
export class ApprovalDevices {
  readonly push = new MemoryPushSender();
  readonly sms = new MemorySmsSender();
}

/** Kişiye haber giden ve karar verebildiği yollar: telefon ve seçili kasalar. Rolden gelen kişinin yolu telefondur. */
export function channelsOf(person?: DestinationDto) {
  const terminals = [...new Set([...(person?.terminalId ? [person.terminalId] : []), ...(person?.terminalIds ?? [])])];
  return { terminals, app: person?.app ?? !terminals.length };
}

export const channelsFor = (policy: RemotePolicyDto, memberId: string) => channelsOf(policy.people.find(p => p.membershipId === memberId));

export function canDecideHere(policy: RemotePolicyDto, memberId: string, terminalId?: string) {
  return terminalId === undefined || (!!terminalId && channelsFor(policy, memberId).terminals.includes(terminalId));
}

export function requireVersion(value?: string) {
  const minimum = Number(process.env.POS_MIN_CLIENT_VERSION || 1);
  // Başlıksız POS-1 sürümü.
  const version = value === undefined ? 1 : Number(value);
  if (!Number.isSafeInteger(version) || version < minimum) {
    throw new HttpException({ statusCode: 426, code: 'POS_UPDATE_REQUIRED', minimum, message: 'Satış ekranını güncelleyin.' }, 426);
  }
  return minimum;
}
