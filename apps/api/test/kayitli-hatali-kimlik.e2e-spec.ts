import { Client } from 'pg';

import { as, createTestApp, signup, testEnv } from './helpers';
import { posKit } from './pos-helpers';

/** Denetim hanesi sonradan aranmaya başladı: eski kayıtta duran hatalı değer kartın öteki alanlarını kilitlemez. */
it('hatalı IBAN ve vergi numarası yeni girilemez, eski kayıtta duran değer düzenlemeyi engellemez', async () => {
  const app = await createTestApp();
  const A = await signup(app, 'Eski Kart');
  const db = new Client({ connectionString: testEnv().ownerUrl });
  await db.connect();
  for (const m of ['POS', 'FINANCE']) await as(app, A.token, A.accountId).put('/modules/' + m).send({ enabled: true }).expect(200);
  try {
    const api = posKit(() => app, () => A).api(A);
    const businessId = A.businessId;
    const kotuIban = 'TR330006100519786457841362';
    const kotuVkn = '1234567891';
    const cari = (await api.post('/finance/parties').send({ businessId, name: 'Eski Toptancı' }).expect(201)).body.id;
    await db.query('UPDATE ledger_parties SET iban = $2, tax_id = $3 WHERE id = $1', [cari, kotuIban, kotuVkn]);
    await api.patch('/finance/parties/' + cari).send({ phone: '0212 000 00 00', iban: kotuIban, taxId: kotuVkn }).expect(200);
    await api.patch('/finance/parties/' + cari).send({ iban: 'TR330006100519786457841371' }).expect(400);
    await api.patch('/finance/parties/' + cari).send({ iban: 'TR33 0006 1005 1978 6457 8413 26' }).expect(200);
    await api.patch('/finance/parties/' + cari).send({ iban: kotuIban }).expect(400);

    const sirket = (await api.post('/finance/corporate/companies').send({ businessId, title: 'Eski Şirket' }).expect(201)).body.id;
    await db.query('UPDATE corporate_companies SET tax_id = $2 WHERE id = $1', [sirket, kotuVkn]);
    await api.patch('/finance/corporate/companies/' + sirket).send({ contactName: 'Ayşe', taxId: kotuVkn }).expect(200);
    await api.patch('/finance/corporate/companies/' + sirket).send({ taxId: '9876543211' }).expect(400);
  } finally {
    await db.end();
    await app.close();
  }
}, 60_000);
