/**
 * Demo verisi: personel dosyası (39. aşama).
 *
 * Ana kurulumun sonunda çağrılır; her şey diğer veriler gibi API üzerinden
 * yazılır. İçerik uydurmadır. Kimlik numarası, IBAN gibi hassas alanlar
 * bilerek doldurulmaz: demo hesabında bile gerçek görünen kimlik verisi
 * üretilmez.
 *
 * Ne ekler: herkese işe giriş tarihi (kıdem), üç belge türü, kişilere
 * belgeler (biri süresi dolmuş, biri dolmak üzere, biri eksik), iki
 * not/uyarı kaydı ve onay bekleyen bir özlük düzeltmesi.
 */

interface DemoSession {
  token: string;
  accountId: string;
}

export interface DemoPersonnelContext {
  call<T = any>(session: DemoSession, method: string, path: string, body?: unknown): Promise<T>;
  owner: DemoSession;
  members: { name: string; membershipId: string; session: DemoSession }[];
  /** Bugün (şubenin yerel günü, YYYY-AA-GG). */
  today: string;
  addDays(day: string, n: number): string;
  bump(key: string, n?: number): void;
  log(line: string): void;
}

/** Kıdem dağılımı (ay): yeni başlayandan dört yıllığa. Sıra kişi listesiyle döner. */
const TENURE_MONTHS = [46, 31, 19, 14, 8, 5, 38, 26, 11, 3];

export async function seedDemoPersonnel(ctx: DemoPersonnelContext) {
  const { call, owner, members, today, addDays, bump, log } = ctx;
  if (!members.length) return;
  log('Personel dosyaları dolduruluyor…');

  // ---- İşe giriş tarihleri ----------------------------------------------
  for (const [i, m] of members.entries()) {
    const hiredOn = addDays(today, -(TENURE_MONTHS[i % TENURE_MONTHS.length] * 30 + (i % 7) * 3));
    await call(owner, 'PATCH', `/personnel/people/${m.membershipId}/employment`, { hiredOn });
  }
  bump('işe giriş tarihi', members.length);

  // ---- Belge türleri ve belgeler ----------------------------------------
  const hygiene = await call(owner, 'POST', '/personnel/document-types', { name: 'Hijyen eğitimi belgesi', hasExpiry: true, warnDays: 30, required: true });
  const safety = await call(owner, 'POST', '/personnel/document-types', { name: 'İş güvenliği eğitimi sertifikası', hasExpiry: true, warnDays: 45, required: false });
  const barista = await call(owner, 'POST', '/personnel/document-types', { name: 'Barista sertifikası', hasExpiry: false, required: false });
  bump('belge türü', 3);

  let documents = 0;
  for (const [i, m] of members.entries()) {
    // Son kişi belgesini henüz getirmedi: takip ekranında "eksik" görünür.
    if (i === members.length - 1) continue;
    // Biri dolmuş, biri dolmak üzere; kalanların süresi ileride.
    const expiresOn = i === 3 ? addDays(today, -9) : i === 6 ? addDays(today, 12) : addDays(today, 90 + ((i * 37) % 240));
    await call(owner, 'POST', `/personnel/people/${m.membershipId}/documents`, {
      typeId: hygiene.id,
      number: `HJ-${String(2400 + i * 17)}`,
      issuedOn: addDays(expiresOn, -365),
      expiresOn,
    });
    documents += 1;
    if (i % 4 === 0) {
      await call(owner, 'POST', `/personnel/people/${m.membershipId}/documents`, {
        typeId: safety.id,
        issuedOn: addDays(today, -200 - i * 5),
        expiresOn: addDays(today, 165 + i * 5),
      });
      documents += 1;
    }
    if (i % 6 === 2) {
      await call(owner, 'POST', `/personnel/people/${m.membershipId}/documents`, { typeId: barista.id, issuedOn: addDays(today, -400 - i * 9) });
      documents += 1;
    }
  }
  bump('personel belgesi', documents);

  // ---- Not ve uyarı kayıtları -------------------------------------------
  const praised = members[Math.min(2, members.length - 1)];
  await call(owner, 'POST', `/personnel/people/${praised.membershipId}/records`, {
    kind: 'COMMENDATION',
    occurredOn: addDays(today, -6),
    title: 'Yoğun hafta sonunda ekibe destek',
    body: 'Cumartesi akşamı iki kişi eksikken barı tek başına aksatmadan yürüttü.',
    visibleToMember: true,
  });
  const warned = members[Math.min(4, members.length - 1)];
  await call(owner, 'POST', `/personnel/people/${warned.membershipId}/records`, {
    kind: 'WARNING',
    occurredOn: addDays(today, -11),
    title: 'Vardiyaya geç gelme',
    body: 'Son iki haftada üç kez 15 dakikadan fazla geç giriş. Sözlü olarak konuşuldu.',
    visibleToMember: false,
  });
  bump('not ve uyarı kaydı', 2);

  // ---- Onay bekleyen özlük düzeltmesi -----------------------------------
  const requester = members[Math.min(9, members.length - 1)];
  await call(requester.session, 'POST', '/personnel/my-file/changes', {
    city: 'İzmir',
    district: 'Bornova',
    emergencyName: 'Deniz Arslan',
    emergencyRelation: 'Kardeşi',
    note: 'Taşındım, adres bilgilerimi güncelliyorum.',
  });
  bump('özlük düzeltme isteği');
}
