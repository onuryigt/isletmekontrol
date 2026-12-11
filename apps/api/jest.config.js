/** Birim testleri veritabanı istemez; db testleri gerçek PostgreSQL ister. */
const base = {
  moduleFileExtensions: ['js', 'json', 'ts'],
  transform: { '^.+\\.ts$': ['ts-jest', { tsconfig: 'tsconfig.json' }] },
  testEnvironment: 'node',
};
module.exports = {
  // db testlerinin ilk dosyası uygulamayı derleyip ayağa kaldırır ve parola
  // özetler; CI makinesinde bu 5 saniyelik varsayılanı aşabiliyor.
  testTimeout: 30_000,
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
