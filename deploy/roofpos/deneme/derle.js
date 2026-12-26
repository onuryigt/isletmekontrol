// API'yi düşük bellekle derler (yalnız deneme kurulumu). Tür denetimi yapmaz: aynı commit için
// onu CI yapar. "nest build" bu depoda 4 GB'tan fazla bellek ister, bu yol yaklaşık 300 MB.
// Dosyalar tek tek dönüştürülür; CI'daki bütün API testleri de aynı yolla (ts-jest, isolatedModules) koşar.
const ts = require('typescript');
const fs = require('fs');
const path = require('path');

const neden = (d) => ts.flattenDiagnosticMessageText(d.messageText, ' ');
const ayar = ts.getParsedCommandLineOfConfigFile('tsconfig.build.json', {}, {
  ...ts.sys,
  onUnRecoverableConfigFileDiagnostic: (d) => { throw new Error(neden(d)); },
});
if (ayar.errors.length) throw new Error(neden(ayar.errors[0]));

const yaz = (kaynak, uzanti, metin) => {
  const hedef = path.join('dist', path.relative('src', kaynak)).replace(/\.ts$/, uzanti);
  fs.mkdirSync(path.dirname(hedef), { recursive: true });
  fs.writeFileSync(hedef, metin);
};

fs.rmSync('dist', { recursive: true, force: true });
const dosyalar = ayar.fileNames.filter((f) => !f.endsWith('.d.ts'));
for (const f of dosyalar) {
  const r = ts.transpileModule(fs.readFileSync(f, 'utf8'), {
    fileName: f,
    reportDiagnostics: true,
    compilerOptions: { ...ayar.options, isolatedModules: true, sourceMap: false },
  });
  if (r.diagnostics.length) throw new Error(`${f}: ${neden(r.diagnostics[0])}`);
  yaz(f, '.js', r.outputText);
}
// Koddan "import" edilen JSON dosyalarını tsc kendisi taşır; burada elle.
for (const f of fs.readdirSync('src', { recursive: true })) {
  if (f.endsWith('.json')) yaz(path.join('src', f), '', fs.readFileSync(path.join('src', f)));
}
if (!fs.existsSync('dist/main.js') || !fs.existsSync('dist/demo/seed-cli.js')) throw new Error('Çıktı eksik');
console.log(`${dosyalar.length} dosya derlendi`);
