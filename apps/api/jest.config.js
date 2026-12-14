/** Birim testleri veritabanı istemez; db testleri gerçek PostgreSQL ister. */
const base = {
  moduleFileExtensions: ['js', 'json', 'ts'],
  transform: { '^.+\\.ts$': ['ts-jest', { tsconfig: 'tsconfig.json' }] },
  testEnvironment: 'node',
};
module.exports = {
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
    },
  ],
};
