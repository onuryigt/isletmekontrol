import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { encodePinCover, managedPinCover, pinCover, PIN_COVER_MAX_BYTES } from './pin-cover';

it('only decodes bounded image inputs and strips metadata', async () => {
  for (const bad of [undefined, Buffer.from('<svg/>'), Buffer.from([255, 216, 255]), Buffer.alloc(PIN_COVER_MAX_BYTES + 1)]) {
    await expect(encodePinCover(bad)).rejects.toMatchObject({ status: 400 });
  }
  const photo = await sharp({ create: { width: 2400, height: 120, channels: 3, background: 'blue' } }).withMetadata().jpeg().toBuffer();
  const result = await sharp(await encodePinCover(photo)).metadata();
  expect(result).toMatchObject({ format: 'webp', width: 1920 });
  expect(result.exif).toBeUndefined();
});

it('isolates files by both account and branch, replaces and removes the selected cover', async () => {
  const previous = process.env.UPLOAD_DIR;
  const root = await mkdtemp(join(tmpdir(), 'pin-cover-'));
  process.env.UPLOAD_DIR = root;
  try {
    const account = randomUUID(), branch = randomUUID();
    const cover = pinCover(account, branch);
    expect(() => pinCover(account, '../')).toThrow();
    await cover.replace(Buffer.from('old'));
    await cover.replace(Buffer.from('new'));
    expect(await pinCover(account, randomUUID()).read()).toBeNull();
    expect(await pinCover(randomUUID(), branch).read()).toBeNull();
    expect(await cover.read()).toEqual(Buffer.from('new'));
    await cover.replace(null);
    expect(await cover.read()).toBeNull();
  } finally {
    if (previous === undefined) delete process.env.UPLOAD_DIR;
    else process.env.UPLOAD_DIR = previous;
    await rm(root, { recursive: true, force: true });
  }
});

it('checks POS_MANAGE for the selected branch before preview, upload or removal', async () => {
  const branch = { id: randomUUID(), business: {} };
  const access = { accountId: randomUUID(), coversBranch: jest.fn(() => false) };
  const db = { run: (_: unknown, fn: Function) => fn({ branch: { findUnique: async () => branch } }) };
  for (const change of [undefined, 'remove', {}] as const) {
    await expect(managedPinCover(db as never, access as never, branch.id, change)).rejects.toMatchObject({ status: 403 });
  }
  expect(access.coversBranch).toHaveBeenCalledWith('POS_MANAGE', branch);
});
