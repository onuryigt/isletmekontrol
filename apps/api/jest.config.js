/** Birim testleri veritabanı istemez; db testleri gerçek PostgreSQL ister. */
// CI tüm projeyi önce tsc ile denetler. Jest dosyaları tek tek dönüştürür, Prisma tip grafiğini bellekte tutmaz.
const base = {
  moduleFileExtensions: ['js', 'json', 'ts'],
  transform: { '^.+\\.ts$': ['ts-jest', { tsconfig: 'tsconfig.jest.json' }] },
  testEnvironment: 'node',
};
module.exports = {
  // CI bölümleri dosya sayısına göre değil, ölçülen süreye göre dağılır (test/sureler.json).
  testSequencer: '<rootDir>/test/dagitici.js',
  // db testlerinin ilk dosyası uygulamayı derleyip ayağa kaldırır ve parola
  // özetler; CI makinesinde bu 5 saniyelik varsayılanı aşabiliyor. POS-5 ile
  // derlenen kod büyüdü: CI'da ilk dosyanın beforeAll'ı 30 sn'yi aştı (finance).
  testTimeout: 90_000,
  projects: [
    { ...base, displayName: 'unit', rootDir: 'src', testRegex: '.*\\.spec\\.ts$' },
    {
      ...base,
      displayName: 'db',
      rootDir: 'test',
      testRegex: '.*\\.e2e-spec\\.ts$',
      globalSetup: '<rootDir>/global-setup.ts',
      // Gün dönümünde başlayacak dosya geçişin bitmesini bekler.
      setupFiles: ['<rootDir>/gece-yarisi.js'],
      setupFilesAfterEnv: ['<rootDir>/etki-kaydi.js'],
    },
  ],
};
