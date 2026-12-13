/**
 * Personel dosyasının kişisel veri dışa aktarımındaki hali (KVKK).
 *
 *  - Kişinin kendi dışa aktarımı: kendi özlük bilgileri açık halde (kimlik
 *    numarası ve IBAN dahil: veri kişinin kendisine aittir), belgeleri,
 *    kendisine açık kayıtlar ve düzeltme isteklerinin özeti.
 *  - Hesap dışa aktarımı: kimlik numarası, IBAN ve hesap numarası yalnızca
 *    maskeli; dosya yolları ve bekleyen düzeltmelerdeki değerler çıkarılır.
 */
import type { Tx } from '../db/prisma.service';
import { tryOpenField } from './field-crypto';
import { sensitiveViews } from './personnel.service';
import { PLAIN_FIELDS, SENSITIVE_COLUMN, SENSITIVE_FIELDS } from './profile-fields';

type ProfileRow = NonNullable<Awaited<ReturnType<Tx['memberProfile']['findUnique']>>>;

const plainOf = (p: ProfileRow) => Object.fromEntries(PLAIN_FIELDS.map((f) => [f, (p as Record<string, unknown>)[f] ?? null]));

/** Kişinin bir hesaptaki kendi dosyası (kendi dışa aktarımı için). */
export async function ownPersonnelFile(
  tx: Tx,
  accountId: string,
  m: { id: string; hiredOn: Date | null; shiftEnabled: boolean; leftOn: Date | null; leaveReason: string | null },
) {
  const [profile, documents, records, changes] = await Promise.all([
    tx.memberProfile.findUnique({ where: { membershipId: m.id } }),
    tx.memberDocument.findMany({
      where: { membershipId: m.id },
      select: { number: true, issuedOn: true, expiresOn: true, note: true, fileName: true, createdAt: true, type: { select: { name: true } } },
      orderBy: { createdAt: 'asc' },
    }),
    tx.memberRecord.findMany({
      where: { membershipId: m.id, visibleToMember: true },
      select: { kind: true, occurredOn: true, title: true, body: true, createdAt: true },
      orderBy: { occurredOn: 'asc' },
    }),
    tx.memberProfileChange.findMany({
      where: { membershipId: m.id },
      select: { source: true, status: true, fields: true, appliedFields: true, note: true, decidedAt: true, decisionNote: true, createdAt: true },
      orderBy: { createdAt: 'asc' },
    }),
  ]);
  const sensitive = profile
    ? Object.fromEntries(SENSITIVE_FIELDS.map((f) => [f, tryOpenField({ accountId, ownerId: m.id, field: f }, profile[SENSITIVE_COLUMN[f]])]))
    : null;
  return {
    hiredOn: m.hiredOn,
    shiftEnabled: m.shiftEnabled,
    leftOn: m.leftOn,
    leaveReason: m.leaveReason,
    profile: profile ? { ...plainOf(profile), ...sensitive, hasPhoto: !!profile.photoKey, updatedAt: profile.updatedAt } : null,
    documents: documents.map(({ type, ...d }) => ({ type: type.name, ...d })),
    records,
    changeRequests: changes,
  };
}

/** Hesap dışa aktarımı için personel dosyası tabloları (hassas alanlar maskeli). */
export async function accountPersonnelExport(tx: Tx, accountId: string) {
  const [profiles, memberRecords, personnelDocumentTypes, documents, changes] = await Promise.all([
    tx.memberProfile.findMany({ orderBy: { createdAt: 'asc' } }),
    tx.memberRecord.findMany({ orderBy: { createdAt: 'asc' } }),
    tx.personnelDocumentType.findMany({ orderBy: { createdAt: 'asc' } }),
    tx.memberDocument.findMany({ orderBy: { createdAt: 'asc' } }),
    tx.memberProfileChange.findMany({ orderBy: { createdAt: 'asc' } }),
  ]);
  return {
    memberProfiles: profiles.map((p) => ({
      id: p.id,
      membershipId: p.membershipId,
      ...plainOf(p),
      hasPhoto: !!p.photoKey,
      sensitive: sensitiveViews(accountId, p.membershipId, p, false),
      createdAt: p.createdAt,
      updatedAt: p.updatedAt,
    })),
    memberRecords,
    personnelDocumentTypes,
    memberDocuments: documents.map(({ fileKey, ...d }) => ({ ...d, hasFile: !!fileKey })),
    memberProfileChanges: changes.map(({ changes: _values, sensitiveEnc: _sealed, ...c }) => c),
  };
}
