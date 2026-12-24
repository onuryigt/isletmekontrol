"""deploy/yayin-gecisleri.py: geçici depolarda yayımlanmış geçiş denetimi."""
import os
import shutil
import subprocess
import sys
import tempfile
import unittest

BETIK = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'yayin-gecisleri.py')
KOK = 'apps/api/prisma/migrations'
YAYIN = 'origin/release/roofpos'


class YayinGecisleri(unittest.TestCase):
    def setUp(self):
        self.kok = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, self.kok, True)
        self.uzak, self.depo = os.path.join(self.kok, 'uzak'), os.path.join(self.kok, 'depo')
        self.git('init', '-q', '-b', 'main', self.uzak, yer=self.kok)
        self.yaz('1_ilk', 'CREATE TABLE a ();\n', self.uzak)
        self.yaz('2_ek', 'ALTER TABLE a ADD b int;\n', self.uzak)
        self.kaydet(self.uzak)
        self.git('branch', 'release/roofpos', yer=self.uzak)
        self.git('clone', '-q', self.uzak, self.depo, yer=self.kok)

    def git(self, *args, yer=None):
        env = {**os.environ, 'GIT_CONFIG_GLOBAL': os.devnull, 'GIT_CONFIG_SYSTEM': os.devnull}
        subprocess.run(['git', '-c', 'user.name=t', '-c', 'user.email=t@example.com', *args], cwd=yer or self.depo, env=env, check=True, capture_output=True)

    def yaz(self, ad, icerik, depo=None):
        yol = os.path.join(depo or self.depo, KOK, ad)
        os.makedirs(yol, exist_ok=True)
        with open(os.path.join(yol, 'migration.sql'), 'w') as f:
            f.write(icerik)

    def kaydet(self, depo=None):
        self.git('add', '-A', yer=depo)
        self.git('commit', '-q', '--allow-empty', '-m', 'x', yer=depo)

    def bekle(self, kod, *parca, depo=None, args=()):
        r = subprocess.run([sys.executable, '-B', BETIK, '--depo', depo or self.depo, *args], capture_output=True, text=True)
        self.assertEqual(r.returncode, kod, r.stdout + r.stderr)
        for p in parca:
            self.assertIn(p, r.stdout)

    def test_yeni_gecis_serbest(self):
        self.yaz('3_yeni', 'SELECT 1;\n')
        self.kaydet()
        self.bekle(0, 'Yayımlanmış 2 geçiş')
        # Yayımlanmamış geçiş sonradan da değişebilir.
        self.yaz('3_yeni', 'SELECT 2;\n')
        self.kaydet()
        self.bekle(0)

    def test_degisen(self):
        self.yaz('1_ilk', 'CREATE TABLE a (); -- not\n')
        self.kaydet()
        self.kaydet()  # değişiklik son kayıtta olmasa da yakalanır
        self.bekle(1, f'::error::Yayımlanmış geçiş değiştirilmiş: {KOK}/1_ilk/migration.sql')

    def test_silinen(self):
        shutil.rmtree(os.path.join(self.depo, KOK, '2_ek'))
        self.kaydet()
        self.bekle(1, f'silinmiş: {KOK}/2_ek/migration.sql')

    def test_adi_degisen(self):
        self.git('mv', f'{KOK}/2_ek', f'{KOK}/9_ek')
        self.kaydet()
        self.bekle(1, f'adı değiştirilmiş: {KOK}/2_ek/migration.sql -> {KOK}/9_ek/migration.sql')

    def test_geride_kalan_dal_silmis_sayilmaz(self):
        self.git('checkout', '-q', 'release/roofpos', yer=self.uzak)
        self.yaz('3_yayin', 'SELECT 3;\n', self.uzak)
        self.kaydet(self.uzak)
        self.git('fetch', '-q')
        self.bekle(0, 'Bu dalda henüz yok', '3_yayin')
        # Aynı adla başka içerik: birleşince yayımlanan dosyayı ezer.
        self.yaz('3_yayin', 'SELECT 4;\n')
        self.kaydet()
        self.bekle(1, 'değiştirilmiş', '3_yayin')

    def test_ortak_atadan_sonra_eklenip_silinen(self):
        # Birleştirme tek kayda sıkıştırılınca geçiş ortak atada yoktur; dal onu yine de silmiştir.
        self.yaz('3_yayin', 'SELECT 3;\n')
        self.kaydet()
        self.git('checkout', '-q', 'release/roofpos', yer=self.uzak)
        self.kaydet(self.uzak)
        self.yaz('3_yayin', 'SELECT 3;\n', self.uzak)
        self.kaydet(self.uzak)
        self.git('fetch', '-q')
        self.bekle(0)
        shutil.rmtree(os.path.join(self.depo, KOK, '3_yayin'))
        self.kaydet()
        self.bekle(1, f'silinmiş: {KOK}/3_yayin/migration.sql')

    def test_yayin_dali_yoksa_gecmez(self):
        self.git('update-ref', '-d', f'refs/remotes/{YAYIN}')
        self.bekle(2, '::error::', f'{YAYIN} bu kopyada yok')

    def test_sig_gecmiste_gecmez(self):
        self.kaydet(self.uzak)
        sig = os.path.join(self.kok, 'sig')
        self.git('clone', '-q', '--depth', '1', '--no-single-branch', 'file://' + self.uzak, sig, yer=self.kok)
        self.bekle(2, 'geçmişi sığ', depo=sig)

    def test_ortak_gecmis_yoksa_gecmez(self):
        self.git('checkout', '-q', '--orphan', 'ayri')
        self.yaz('3_ayri', 'SELECT 1;\n')
        self.kaydet()
        self.bekle(2, 'ortak geçmiş yok')

    def test_yol_bossa_gecmez(self):
        self.git('checkout', '-q', 'release/roofpos', yer=self.uzak)
        self.git('mv', KOK, 'baska', yer=self.uzak)
        self.kaydet(self.uzak)
        self.git('fetch', '-q')
        self.bekle(2, 'boş')


if __name__ == '__main__':
    unittest.main()
