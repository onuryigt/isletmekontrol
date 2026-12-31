/**
 * Bildirimi alacaklar, uçların izin kuralıyla seçilir: izni kişiye özel kaldırılan almaz,
 * rolünde olmayan izin kişiye verilmişse alır. Kişi, sunucunun ona göstermediği adı bildirimde de görmez.
 */
import { Access } from '../src/access/access';
import { PrismaService } from '../src/db/prisma.service';
import { EInvoiceService } from '../src/finance/e-belge/einvoice.service';
import { NetworkDocumentsService } from '../src/network/network-documents.service';
import { memberAccesses } from '../src/notifications/recipients';
import { PersonnelDocumentsService } from '../src/personnel/personnel-documents.service';
import { Kisi, merkezKit, MerkezKit } from './merkez-kit';

const HOUR = 3_600_000;
const gun = (n: number) => new Date(Date.now() + 3 * HOUR + n * 24 * HOUR).toISOString().slice(0, 10);

describe('bildirim alıcıları kişiye özel izne uyar', () => {
  let k: MerkezKit;
  let duran: Kisi; // rolündeki izin duruyor
  let kaldirilan: Kisi; // aynı rol, izin kişiden kaldırıldı
  let verilen: Kisi; // rolünde izin yok, kişiye verildi
  let personel: Kisi; // rolünde izin yok

  const kaldir = (p: Kisi, izin: string) => k.api(k.A).put(`/members/${p.membershipId}/permission-overrides/${izin}`).send({ effect: 'REVOKE' }).expect(200);
  const ver = (p: Kisi, izin: string, scope = 'BRANCH') => k.api(k.A).put(`/members/${p.membershipId}/permission-overrides/${izin}`).send({ effect: 'GRANT', scope }).expect(200);
  /** Bildirimi duran, kaldırılan, verilen ve sıradan kişi sırasıyla kaç kez aldı. */
  const sayilar = async (tur: string) => {
    const out: number[] = [];
    for (const p of [duran, kaldirilan, verilen, personel]) {
      out.push(Number((await k.db.query('SELECT count(*) FROM notifications WHERE membership_id = $1 AND kind = $2', [p.membershipId, tur])).rows[0].count));
    }
    return out;
  };

  beforeAll(async () => {
    k = await merkezKit('Kişisel İzin');
    const sube = [{ branchId: k.A.branchId }];
    duran = await k.davet('Şube Müdürü', 'Duran Müdür', sube);
    kaldirilan = await k.davet('Şube Müdürü', 'Kaldırılan Müdür', sube);
    verilen = await k.davet('Personel', 'Verilen Personel', sube);
    personel = await k.davet('Personel', 'Sıradan Personel', sube);
  });
  afterAll(() => k.kapat());

  it('personel belgesinin süresi: kişi adı yalnız personeli görebilene gider', async () => {
    await kaldir(kaldirilan, 'PERSONNEL_VIEW');
    await ver(verilen, 'PERSONNEL_VIEW');
    const tur = (await k.api(k.A).post('/personnel/document-types').send({ name: 'Hijyen Belgesi', hasExpiry: true, warnDays: 30 }).expect(201)).body.id;
    await k.api(k.A).post(`/personnel/people/${personel.membershipId}/documents`).send({ typeId: tur, expiresOn: gun(10) }).expect(201);
    await k.app.get(PersonnelDocumentsService).notifyAccount(k.A.accountId);
    // Sıradan personel kendi belgesinin bildirimini alır.
    expect(await sayilar('PERSONNEL_DOCUMENT_EXPIRING')).toEqual([1, 0, 1, 1]);
  });

  it('gelen e-fatura: gönderen adı yalnız fatura girebilene gider', async () => {
    await kaldir(kaldirilan, 'INVOICE_CREATE');
    await ver(verilen, 'INVOICE_CREATE');
    const prisma = k.app.get(PrismaService);
    const servis = k.app.get(EInvoiceService) as unknown as { notifyIncoming(tx: unknown, a: Access, b: string, n: number, f: object): Promise<void> };
    await prisma.run({ accountId: k.A.accountId }, async (tx) => {
      const sahip = (await memberAccesses(tx, k.A.accountId)).find((a) => a.isOwner)!;
      await servis.notifyIncoming(tx, sahip, k.A.businessId, 1, { id: 'x', senderName: 'Hal Sebze Ltd.' });
    });
    expect(await sayilar('FINANCE_EINVOICE_INCOMING')).toEqual([1, 0, 1, 0]);
  });

  it('şube belgesinin süresi yalnız şube belgelerini yönetene gider', async () => {
    await kaldir(kaldirilan, 'BRANCH_UPDATE');
    await ver(verilen, 'BRANCH_UPDATE');
    await k.api(k.A).post('/network/documents').send({ branchId: k.A.branchId, kind: 'LEASE', title: 'Kira', expiresOn: gun(10), warnDays: 30 }).expect(201);
    await k.app.get(NetworkDocumentsService).notifyAccount(k.A.accountId);
    expect(await sayilar('BRANCH_DOCUMENT_EXPIRING')).toEqual([1, 0, 1, 0]);
  });

  it('açık vardiya duyurusu, vardiya görmesi kaldırılan kişiye gitmez', async () => {
    await kaldir(kaldirilan, 'SHIFT_VIEW');
    const bas = Math.ceil(Date.now() / HOUR) * HOUR + 48 * HOUR;
    await k.api(k.A).post('/open-shifts').send({ branchId: k.A.branchId, startsAt: new Date(bas).toISOString(), endsAt: new Date(bas + 5 * HOUR).toISOString() }).expect(201);
    expect(await sayilar('SHIFT_OPEN_POSTED')).toEqual([1, 0, 1, 1]);
  });

  it('süresi dolmuş kişisel izin alıcıyı değiştirmez', async () => {
    await k.db.query(`UPDATE member_permission_overrides SET expires_at = now() - interval '1 minute' WHERE membership_id = ANY($1::uuid[]) AND permission = 'SHIFT_VIEW'`, [[kaldirilan.membershipId]]);
    const bas = Math.ceil(Date.now() / HOUR) * HOUR + 72 * HOUR;
    await k.api(k.A).post('/open-shifts').send({ branchId: k.A.branchId, startsAt: new Date(bas).toISOString(), endsAt: new Date(bas + 5 * HOUR).toISOString() }).expect(201);
    expect(await sayilar('SHIFT_OPEN_POSTED')).toEqual([2, 1, 2, 2]);
  });
});
