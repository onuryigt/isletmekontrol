import sharp from 'sharp';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import type { AccountFileStorage } from '../../account/account-files';
import type { Tx } from '../../db/prisma.service';
import { defaultBlocks, sampleBill } from './receipt-blocks';
import { PosReceiptsService } from './receipts.service';

const scope = { accountId: 'a', businessId: 'b', branchId: 'c' };
const read = jest.fn();
const service = new PosReceiptsService({ read } as unknown as AccountFileStorage);
const tx = { business: { findFirst: async () => ({ logoKey: 'a/settings/logo/b/mark.png' }) },
  posReceiptTemplate: { findMany: async () => [] } } as unknown as Tx;
const preview = (logoOnReceipt = true) => service.render(tx, scope,
  ['BILL', defaultBlocks('BILL'), sampleBill(), 32, { logoOnReceipt }], true);

it.each(['png', 'jpeg', 'webp'] as const)('logo %s: örnek, baskı belgesi ve gerçek kasa ajanı aynı noktaları kullanır', async format => {
  const input = await sharp(Buffer.from([0, 255]), { raw: { width: 2, height: 1, channels: 1 } }).toFormat(format).toBuffer();
  read.mockResolvedValue(input);
  const example = await preview();
  expect(example.logoPreview).toMatch(/^data:image\/png;base64,/);
  const settings = jest.spyOn(service, 'printSettings').mockResolvedValue({ values: { logoOnReceipt: true } } as never);
  const bill = sampleBill();
  bill.business.logoUrl = '/businesses/b/logo';
  const { document } = await service.document(tx, scope, 'BILL', bill, { columns: 32 });
  settings.mockRestore();
  const raster = document.lines.find(l => l.kind === 'image')!.raster!;
  expect(raster).toEqual(example.document.lines.find(l => l.kind === 'image')!.raster);
  expect(raster.stride).toBe(30);
  const data = Buffer.from(raster.bits, 'base64');
  expect(data[0]).toBe(255);
  expect(data[29]).toBe(0);
  const bytes = execFileSync(process.execPath, ['--input-type=module', '-e',
    "import { encodeDocument } from './escpos.js'; import fs from 'node:fs'; process.stdout.write(encodeDocument(JSON.parse(fs.readFileSync(0,'utf8'))))"],
    { cwd: resolve(__dirname, '../../../../kasa-ajani/src/yazdirma'), input: JSON.stringify(document) });
  expect(bytes.includes(Buffer.concat([Buffer.from([29, 118, 48, 0, 30, 0, raster.height, 0]), data]))).toBe(true);
});

it('kapalı ayarda dosya okunmaz, bozuk logo fişi durdurmaz', async () => {
  read.mockClear();
  expect((await preview(false)).logoWarning).toContain('kapalı');
  expect(read).not.toHaveBeenCalled();
  read.mockResolvedValue(Buffer.from('bad'));
  const failed = await preview();
  expect(failed.logoWarning).toContain('hazırlanamadı');
  expect(failed.document.lines.some(l => l.kind === 'image')).toBe(false);
  expect(failed.document.lines.some(l => l.text)).toBe(true);
});
