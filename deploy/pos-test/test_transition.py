import copy
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import Mock, patch

import transition as t


class Transition(unittest.TestCase):
    def setUp(self):
        self.before = {'services': {'api': {'environment': {'A': 'old'}}}}
        self.after = copy.deepcopy(self.before)
        self.after['services']['api']['environment'].update(t.TIMERS)

    def test_only_reviewed_settings(self):
        t.compare(self.before, self.after)
        for key, value in [('BILLING_JOBS_INTERVAL_MINUTES', '1'), ('A', 'changed'), ('OTHER', '1')]:
            other = copy.deepcopy(self.after)
            other['services']['api']['environment'][key] = value
            with self.assertRaises(RuntimeError):
                t.compare(self.before, other)

    def test_preserve_http(self):
        def source(ref):
            return subprocess.check_output(['git', 'show', ref + ':deploy/Caddyfile'])
        old, new = source(t.OLD), source(t.NEW)
        change = lambda b: b.replace(b'{$SITE_ADDRESS} {$STAFF_SITE_ADDRESS}', b':80')
        self.assertEqual(t.merge_caddy(change(old), old, new), change(new))
        with self.assertRaises(RuntimeError):
            t.merge_caddy(old.replace(b'camera=()', b'camera=(self)'), old, new)

    def test_approval(self):
        u = Mock()
        u.candidate.return_value = 'stale'
        with self.assertRaisesRegex(RuntimeError, 'CI'):
            t.plan(u)
        u.build.assert_not_called()

    def test_release(self):
        for fail in ['config', 'build', 'stale', 'backup', 'migrate', 'activation', 'health', None]:
            with self.subTest(fail=fail), tempfile.TemporaryDirectory() as tmp:
                root = Path(tmp)
                backup = root / 'backup'
                backup.mkdir()
                file = root / 'Caddyfile'
                file.write_bytes(b'old')
                (root / 'failed').write_text(t.NEW)
                (root / 'current').write_text(t.OLD)
                u = Mock(TEST=root)
                u.config_for.return_value = self.after if fail != 'config' else self.before
                u.healthy.return_value = True
                u.candidate.return_value = 'stale' if fail == 'stale' else t.NEW
                u.preflight.return_value = 'bad' if fail == 'health' else t.TAG
                u.write.side_effect = lambda p,v: p.write_text(v)
                if fail == 'build':
                    u.build.side_effect = RuntimeError()
                if fail == 'backup':
                    u.dc.side_effect = RuntimeError()
                if fail == 'migrate':
                    u.dc.side_effect = [None, RuntimeError()]
                if fail == 'activation':
                    u.activate.side_effect = [RuntimeError(), None]
                with patch.object(t, 'STATE', root):
                    args = (u, {file: (b'old', b'new')}, self.before, backup)
                    if fail:
                        with self.assertRaises(RuntimeError):
                            t.deploy(*args)
                    else:
                        t.deploy(*args)
                self.assertEqual(file.read_bytes(), b'old' if fail else b'new')
                self.assertEqual((root / 'current').read_text(), t.OLD if fail else t.NEW)
                self.assertEqual((root / 'failed').exists(), bool(fail))
                self.assertFalse((root / 'pending').exists())
                if fail in ['activation', 'health']:
                    self.assertEqual(u.activate.call_args.args[0], t.OLD[:12])
                elif fail:
                    u.activate.assert_not_called()
                else:
                    u.activate.assert_called_once_with(t.TAG)


if __name__ == '__main__':
    unittest.main()
