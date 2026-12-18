import type { PrismaService } from '../../db/prisma.service';
import { EMPTY_CAPABILITIES, PosBridgeRegistry } from './bridge-registry';
import { PosBridgeService } from './bridge.service';
import type { PosPrintQueueService } from './print-queue.service';

const scope = { accountId: 'account', branchId: 'branch' };

async function openDrawer(ids: string[], bridgeTerminalId: string | null = null) {
  const registry = new PosBridgeRegistry();
  const deliveries: string[] = [];
  const pairedAt = new Date();
  let row: Record<string, unknown> = {};
  for (const id of ids) {
    registry.upsert({
      ...scope, terminalId: id, bridgeId: id, pairedAtMs: pairedAt.getTime(),
      terminalName: id, version: null, platform: null, capabilities: { ...EMPTY_CAPABILITIES, drawer: true },
    });
    registry.attach(id, (_, data) => {
      deliveries.push(id);
      row.status = 'OK';
      registry.resolveCommand((data as { id: string }).id, { ok: true });
    });
  }

  const tx = {
    posTerminal: {
      findUnique: async () => ({ bridgeTerminalId }),
      findMany: async () => ids.map(id => ({ id, pairedAt })),
    },
    posDeviceCommand: {
      createMany: async ({ data }: { data: Record<string, unknown>[] }) => { row = data[0]; },
      findUnique: async () => row,
      updateMany: async () => ({ count: 0 }),
      findUniqueOrThrow: async () => row,
    },
  };
  const db = { run: (_scope: unknown, fn: (client: typeof tx) => unknown) => fn(tx) } as unknown as PrismaService;
  const service = new PosBridgeService(db, registry, {} as PosPrintQueueService);
  const result = await service.sendCommand({ ...scope, type: 'DRAWER_OPEN', requestedTerminalId: 'pos' });
  return { result, deliveries };
}

describe('çok kasalı şubede çekmece yönlendirme', () => {
  it('belirsiz hedefi kayda geçirir ve hiçbir köprüye komut yollamaz', async () => {
    const { deliveries, result } = await openDrawer(['a', 'b']);
    expect(deliveries).toEqual([]);
    expect(result).toMatchObject({ status: 'FAILED', ok: false, errorCode: 'AMBIGUOUS_DRAWER', bridgeTerminalId: null });
    expect(result.respondedAt).toBeInstanceOf(Date);
  });

  it('bağlantı sırasından bağımsız olarak seçilen köprüyü kullanır', async () => {
    expect((await openDrawer(['a', 'b'], 'b')).deliveries).toEqual(['b']);
    expect((await openDrawer(['b', 'a'], 'b')).deliveries).toEqual(['b']);
  });

  it('eşlenmiş köprü yoksa başka kasaya geçmez', async () => {
    const { result, deliveries } = await openDrawer(['a'], 'b');
    expect(deliveries).toEqual([]);
    expect(result.status).toBe('NO_BRIDGE');
  });

  it('tek uygun köprü veya terminalin kendi köprüsü çalışır', async () => {
    expect((await openDrawer(['a'])).deliveries).toEqual(['a']);
    expect((await openDrawer(['a', 'pos'])).deliveries).toEqual(['pos']);
  });
});
