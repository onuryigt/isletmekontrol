import contextlib
import copy
from pathlib import Path
import tempfile
import unittest
from unittest.mock import Mock, patch

import release as r

OLD, NEW = r.BASE[:12], r.FIRST[:12]
REFS = dict.fromkeys(r.REFS, r.FIRST)


class Guards(unittest.TestCase):
    def test_three_refs(self):
        self.assertEqual(r.approved(REFS), r.FIRST)
        for ref in r.REFS:
            with self.assertRaises(r.Stop):
                r.approved({**REFS, ref: r.BASE})
        with self.assertRaises(r.Stop):
            r.approved({})
        self.assertEqual(r.approved(dict(list(REFS.items())[:2]), True), r.FIRST)

    def test_tag_only(self):
        raw = b'KEY=abc\nIMAGE_TAG=old\nX=1\n'
        self.assertEqual(r.tag_env(raw, NEW), raw.replace(b'old', NEW.encode()))
        self.assertEqual(r.tag_env(b'KEY=abc', NEW), b'KEY=abc\nIMAGE_TAG=' + NEW.encode() + b'\n')
        with self.assertRaises(r.Stop):
            r.tag_env(raw * 2, NEW)

    def test_custom_caddy(self):
        with self.assertRaises(r.Stop):
            r.web_config(b'proxy not reviewed')
        old = r.sp.check_output(['git', 'show', r.BASE + ':deploy/Caddyfile'])
        local = old.replace(b'{$SITE_ADDRESS} {$STAFF_SITE_ADDRESS}', b':80')
        new = r.web_config(local)
        self.assertIn(b':80 {', new)
        self.assertIn(b'handle /.well-known/oauth-', new)
        self.assertEqual(r.web_config(new), new)

    def test_backup(self):
        db = 'Yedek alındı: /backups/isletme_20261221T123000Z.dump (90K)'
        photos = 'Fotoğraf arşivi: /backups/fotograf_20261221-123000.tar.gz (20K)'
        for out in ['', db, photos, db + '\nFOTOĞRAF ARŞİVİ ALINAMADI']:
            with patch.object(r, 'run', return_value=out), self.assertRaises(r.Stop):
                r.backup()
        with patch.object(r, 'run', side_effect=[db+'\n'+photos, '', '', '']) as call:
            self.assertIn('123000Z.dump', r.backup())
            self.assertIn('dene', call.call_args.args)

    def test_environment(self):
        db = 'postgresql://owner@postgres:5432/kasa'
        app = 'postgresql://app@postgres:5432/kasa'
        s = {n: {'image': f'kasa-{n}:{OLD}'} for n in r.SERVICES}
        s['postgres'] = dict(environment={'POSTGRES_DB': 'kasa'})
        s['api']['environment'] = dict(APP_RELEASE=OLD, APP_DATABASE_URL=app, APP_URL='https://' + r.DOMAIN)
        s['web']['environment'] = dict(APP_RELEASE=OLD, SITE_ADDRESS=r.DOMAIN, STAFF_SITE_ADDRESS=r.CRM,
                                       APP_ENVIRONMENT='production')
        s['web']['ports'] = [dict(host_ip='127.0.0.1', target=80, published='8110')]
        s['backup']['environment'] = dict(BACKUP_DATABASE_URL=db)
        s['migrate']['environment'] = dict(DATABASE_URL=db, APP_DATABASE_URL=app)
        cfg = dict(name='kasa', services=s)
        r.valid_config(cfg, OLD)
        for name, key, value in [('web', 'SITE_ADDRESS', r.TEST), ('web','APP_ENVIRONMENT','test'),
                                 ('api','BILLING_JOBS_INTERVAL_MINUTES','1'),
                                 ('api','LOYALTY_BIRTHDAY_INTERVAL_MINUTES','1'),
                                 ('migrate','DATABASE_URL',db+'2')]:
            bad = copy.deepcopy(cfg)
            bad['services'][name]['environment'][key] = value
            with self.assertRaises(r.Stop):
                r.valid_config(bad, OLD)
        s['web']['ports'][0]['published'] = '8100'
        with self.assertRaises(r.Stop):
            r.valid_config(cfg, OLD)


class Steps(unittest.TestCase):
    def setUp(self):
        self.stack = contextlib.ExitStack()
        self.addCleanup(self.stack.close)
        root = Path(self.stack.enter_context(tempfile.TemporaryDirectory()))
        for name in ['STATE', 'ROOT']:
            target = root / name
            target.mkdir()
            self.stack.enter_context(patch.object(r, name, target))
        for file in ['.env', 'api.env', 'Caddyfile', 'kasa.yml', 'docker-compose.yml']:
            (r.ROOT / file).write_text('original')
        ids = dict.fromkeys(r.SERVICES, 'id')
        for key, value in dict(preflight=(OLD, {}, ids, b'changed'), config={}, check_live=True,
                               refs=REFS, run='', backup='sample.dump', sources=ids, image='id',
                               activate=True, record=None).items():
            setattr(self, key, self.stack.enter_context(patch.object(r, key, return_value=value)))

    def test_success_once(self):
        r.poll()
        r.poll()
        self.backup.assert_called_once()
        self.activate.assert_called_once_with(NEW)
        self.assertEqual((r.STATE / 'current').read_text(), r.FIRST)
        self.assertFalse((r.STATE / 'pending').exists())

    def test_requires_approval(self):
        self.refs.return_value = dict(list(REFS.items())[:2])
        r.poll()
        self.preflight.assert_not_called()

    def test_pause(self):
        r.save(r.STATE / 'paused', 'operator')
        r.poll()
        self.preflight.assert_not_called()

    def test_failed_backup_blocks_once(self):
        self.backup.side_effect = r.Stop('backup')
        with self.assertRaises(r.Stop):
            r.poll()
        r.poll()
        self.backup.assert_called_once()
        self.activate.assert_not_called()
        self.assertTrue(all('migrate' not in call.args for call in self.run.call_args_list))

    def test_superseded(self):
        self.refs.side_effect = [REFS, {}]
        with self.assertRaises(r.Stop):
            r.poll()
        self.activate.assert_not_called()

    def test_migration_failure_does_not_activate(self):
        self.run.side_effect = lambda *a, **kw: r.guard('migrate' not in a, 'migration')
        with self.assertRaises(r.Stop):
            r.poll()
        self.assertTrue((r.STATE / 'pending').exists())
        self.activate.assert_not_called()

    def test_rollback(self):
        self.activate.side_effect = [r.Stop('health'), None]
        with self.assertRaises(r.Stop):
            r.poll()
        self.assertEqual([c.args[0] for c in self.activate.call_args_list], [NEW, OLD])
        self.assertEqual((r.ROOT / '.env').read_text(), 'original')
        self.assertEqual((r.ROOT / 'Caddyfile').read_text(), 'original')
        self.assertFalse((r.STATE / 'pending').exists())
        self.assertTrue((r.STATE / 'failed').exists())

    def test_rollback_failure_stops(self):
        self.activate.side_effect = r.Stop('health')
        with self.assertRaises(r.Stop):
            r.poll()
        self.assertTrue((r.STATE / 'pending').exists())
        with self.assertRaises(r.Stop):
            r.poll()
        self.backup.assert_called_once()


if __name__ == '__main__':
    unittest.main()
