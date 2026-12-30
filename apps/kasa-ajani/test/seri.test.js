// Panelden seçilen seri terazi: bağlantı noktalarının bulunması, okuma ve ayarın köprüye uygulanması.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';

import { normalizeConfig } from '../src/config.js';
import { Bridge } from '../src/yazdirma/kopru.js';
import { listPorts, normalizeSerial, openSerial, parseWindowsPorts, serialCommand } from '../src/yazdirma/seri.js';
import { createScale } from '../src/yazdirma/tarti.js';

const setup = { port: 'COM3', baud: 9600, dataBits: 8, parity: 'NONE', stopBits: 1 };

describe('Seri bağlantı noktaları', () => {
  it('Windows, Linux ve Mac listesi yalnız gerçek seri bağlantıları verir; hata boş listedir', async () => {
    assert.deepEqual(parseWindowsPorts('\\Device\\Serial1 REG_SZ COM10\r\n\\Device\\VCP0 REG_SZ COM3\r\n'), ['COM3', 'COM10']);
    assert.deepEqual(await listPorts({ platform: 'win32', exec: (_f, _a, _o, cb) => cb(new Error('yok')) }), []);
    assert.deepEqual(await listPorts({ platform: 'linux', readdir: () => ['tty1', 'ttyUSB10', 'ttyUSB2', 'ttyACM0', 'sda'] }), ['/dev/ttyACM0', '/dev/ttyUSB2', '/dev/ttyUSB10']);
    assert.deepEqual(await listPorts({ platform: 'darwin', readdir: () => ['cu.Bluetooth-Incoming-Port', 'cu.usbserial-1410', 'tty.usbserial-1410'] }), ['/dev/cu.usbserial-1410']);
    assert.deepEqual(await listPorts({ platform: 'linux', readdir: () => { throw new Error('yok'); } }), []);
  });

  it('ayar sınırlanır ve komut metnine karışmaz', () => {
    assert.equal(normalizeSerial({ port: 'COM3; calc' }), null);
    assert.equal(normalizeSerial({ port: '/dev/../etc/passwd' }), null);
    assert.equal(normalizeSerial(null), null);
    assert.deepEqual(normalizeSerial({ port: 'COM3', baud: 123, parity: 'x' }), setup);
    const win = serialCommand(setup, 'win32');
    assert.ok(!win.args.join(' ').includes('COM3'));
    assert.equal(win.env.SERI_PORT, 'COM3');
    const args = serialCommand({ ...setup, port: '/dev/ttyUSB0', dataBits: 7, parity: 'EVEN', stopBits: 2 }, 'linux').args;
    for (const x of ['-F', '9600', 'cs7', 'parenb', '-parodd', 'cstopb']) assert.ok(args.includes(x), x);
    assert.ok(args.indexOf('raw') < args.indexOf('cs7'));
  });

  it('parça parça gelen veri satır satır okunur, kapatılınca süreç durur', () => {
    const child = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stderr: new EventEmitter(), kill: () => (child.killed = true) });
    const lines = [];
    const exits = [];
    const s = openSerial(setup, { platform: 'win32', spawn: () => child, onLine: (l) => lines.push(l), onExit: (e) => exits.push(e) });
    child.stdout.emit('data', Buffer.from('\x02 1.2'));
    child.stdout.emit('data', Buffer.from('50kg\x03\x02 1.3'));
    assert.deepEqual(lines, [' 1.250kg']);
    s.close();
    assert.equal(child.killed, true);
    child.emit('close', 0);
    assert.deepEqual(exits, []);
  });

  it('bağlantı satırın ortasında açılırsa kesik satır okunmaz: 1,250 kg hiçbir noktada 250 kg olmaz', () => {
    const line = 'ST,GS,+  1.250kg';
    for (let at = 0; at <= line.length; at++) {
      const child = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stderr: new EventEmitter(), kill: () => {} });
      const lines = [];
      openSerial(setup, { platform: 'win32', spawn: () => child, onLine: (l) => lines.push(l), onExit: () => {} });
      child.stdout.emit('data', Buffer.from(line.slice(at)));
      child.stdout.emit('data', Buffer.from(`\r\n${line}\r\n${line}\r\n`));
      assert.deepEqual(lines, [line, line], `${at}. karakterden başlayınca`);
    }
  });
});

describe('Seri terazi', () => {
  function fake() {
    const st = { opened: 0, now: 1000 };
    st.openSerial = (_t, h) => {
      st.opened++;
      st.h = h;
      return { close: () => (st.closed = true) };
    };
    st.scale = createScale({ baglanti: 'seri', ...setup }, { openSerial: st.openSerial, now: () => st.now, waitMs: 20 });
    return st;
  }

  it('taze ağırlığı verir; eskiyen ağırlık yerine nedenini söyler', async () => {
    const st = fake();
    st.h.onData();
    st.h.onLine('ST,GS,+  1.250kg');
    assert.deepEqual(await st.scale.read(), { weightKg: 1.25, stable: true });
    st.now += 5000;
    await assert.rejects(() => st.scale.read(), (e) => e.code === 'TIMEOUT');
    st.h.onData();
    st.h.onLine('~~~');
    await assert.rejects(() => st.scale.read(), (e) => e.code === 'DRIVER_ERROR');
    const waiting = st.scale.read();
    st.h.onLine('0,40 kg');
    assert.equal((await waiting).weightKg, 0.4);
  });

  it('kablo çıkınca eski ağırlık verilmez, sonraki okuma yeniden bağlanır', async () => {
    const st = fake();
    st.h.onLine('1.250kg');
    st.h.onExit('Erişim engellendi');
    const again = st.scale.read();
    assert.equal(st.opened, 2);
    st.h.onExit('Erişim engellendi');
    await assert.rejects(() => again, (e) => e.code === 'OFFLINE' && /COM3.*Erişim engellendi/.test(e.message));
  });
});

describe('Köprüde panelden seçilen terazi', () => {
  function bridge(answers, kopru = {}) {
    const dir = mkdtempSync(join(tmpdir(), 'kasa-seri-'));
    const cfg = normalizeConfig({ sunucu: 'http://localhost', adaptor: 'yok', kopru: { etkin: true, token: 'ipt_deneme123', ...kopru }, yazdirma: { yazicilar: [] } }, dir);
    const sent = [];
    const deps = {
      log: () => {},
      listPorts: async () => ['COM3'],
      openSerial: (_t, h) => (h.onLine('0.500kg'), { close() {} }),
      fetch: async (url, o) => {
        sent.push({ url: String(url), body: JSON.parse(o.body) });
        return Response.json(String(url).endsWith('/hello') ? { bridgeId: 'b1', printers: [], ...(answers.shift() ?? {}) } : { ok: true });
      },
    };
    return { b: new Bridge(cfg, deps), sent, again: () => new Bridge(cfg, deps), hellos: () => sent.filter((x) => x.url.endsWith('/hello')).map((x) => x.body.capabilities) };
  }

  it('bağlanınca gelen ayar uygulanır, yetenek yeniden bildirilir ve yeniden açılınca durur', async () => {
    const t = bridge([{ scale: setup }, { scale: setup }]);
    await t.b.hello();
    assert.deepEqual(t.hellos().map((c) => c.scale), [false, true]);
    assert.equal(t.hellos()[0].scaleSetup, true);
    assert.deepEqual(t.hellos()[0].scalePorts, ['COM3']);
    assert.ok(t.hellos()[0].device.memoryMb > 0);
    assert.deepEqual((await t.b.runCommand({ type: 'SCALE_READ' })).data, { weightKg: 0.5, stable: true });
    assert.equal(t.again().capabilities().scale, true);
  });

  it('alanı bilmeyen sunucu ayarı silmez; panelden kaldırılınca dosyadaki terazi geri gelir', async () => {
    const t = bridge([{ scale: setup }, {}, {}, {}], { tarti: { baglanti: 'sahte', agirlikKg: 2 } });
    await t.b.hello();
    await t.b.hello();
    assert.equal((await t.b.runCommand({ type: 'SCALE_READ' })).data.weightKg, 0.5);
    assert.deepEqual(await t.b.runCommand({ type: 'SCALE_SETUP', payload: { scale: null } }), { ok: true });
    assert.equal((await t.b.runCommand({ type: 'SCALE_READ' })).data.weightKg, 2);
    await assert.rejects(() => t.b.runCommand({ type: 'SCALE_SETUP', payload: { scale: { port: '/etc/passwd' } } }), /geçersiz/);
  });
});
