/**
 * ETKI_KLASORU verilirse her deneme dosyasının gerçekten çalıştırdığı kaynak dosyaları yazar.
 * scripts/etki-haritasi.cjs bunları test/etki.json'da birleştirir. Verilmezse hiçbir iş yapmaz.
 */
if (process.env.ETKI_KLASORU) {
  const { Session } = require('node:inspector');
  const { writeFileSync } = require('node:fs');
  const { basename, join } = require('node:path');
  const KAYNAK = join(__dirname, '..', 'src') + '/';
  const oturum = new Session();
  oturum.connect();
  const cagir = (ad, p) => new Promise((ok, hata) => oturum.post(ad, p, (e, r) => (e ? hata(e) : ok(r))));
  beforeAll(async () => {
    await cagir('Profiler.enable');
    await cagir('Profiler.startPreciseCoverage', { callCount: false, detailed: false });
  });
  afterAll(async () => {
    const { result } = await cagir('Profiler.takePreciseCoverage');
    const calisan = {};
    for (const { url, functions } of result) {
      const yol = url.replace(/^file:\/\//, '');
      if (!yol.startsWith(KAYNAK)) continue;
      // Yalnız yüklenirken çalışanlar (bezeyiciler, dışa aktarımlar) her denemede aynıdır; haritada ayıklanır.
      const islevler = functions.filter((f) => f.functionName && f.ranges[0].count > 0).map((f) => f.functionName + '@' + f.ranges[0].startOffset);
      if (islevler.length) calisan[yol.slice(KAYNAK.length)] = islevler;
    }
    writeFileSync(join(process.env.ETKI_KLASORU, basename(expect.getState().testPath) + '.json'), JSON.stringify(calisan));
    oturum.disconnect();
  });
}
