import unittest
from unittest.mock import patch, Mock
import tempfile
from pathlib import Path
import check
import update

SHA = '1' * 40


class Guard(unittest.TestCase):
    def test_scope_of_publisher(self):
        self.assertEqual(check.BRANCH, 'refs/heads/test/pos')
        self.assertEqual(check.CI, 'refs/heads/release/pos-ci')
        self.assertEqual(check.DOMAIN, 'test.theroofoffice.com')
        self.assertEqual(update.STATE, check.TEST / 'pos-ci')

    def test_ref(self):
        tip = SHA + '\t' + check.BRANCH
        for second, expected in [('', None), ('2' * 40, None), (SHA, SHA)]:
            refs = tip + ('\n' + second + '\t' + check.CI if second else '')
            with patch('check.git', return_value=refs):
                self.assertEqual(check.candidate(), expected)

    def test_scope(self):
        port = {'target': 80, 'published': '8100', 'host_ip': '127.0.0.1'}
        services = {s: {'image': 'isletme-' + s + ':abc'} for s in ('web', 'api', 'migrate')}
        services['web'].update(ports=[port], environment={'APP_ENVIRONMENT': 'test'})
        services['api']['environment'] = {'APP_URL': 'https://' + check.DOMAIN}
        config = {'name': 'isletme', 'services': services}
        check.validate(config, 'abc')
        for obj, key, value in [(port, 'host_ip', '0.0.0.0'), (port, 'published', '80'),
                                (services['web']['environment'], 'APP_ENVIRONMENT', 'production'),
                                (services['api']['environment'], 'APP_URL', 'https://example.org')]:
            with patch.dict(obj, {key: value}), self.assertRaises(RuntimeError):
                check.validate(config, 'abc')

    def test_rollout(self):
        for failure in ('backup', 'health', 'stale', None):
            with tempfile.TemporaryDirectory() as d:
                calls = []
                def dc(tag, action, *args):
                    calls.append(action)
                    if failure == 'backup':
                        raise RuntimeError()
                def activate(tag):
                    calls.append(tag)
                    if tag != 'latest' and failure == 'health':
                        raise RuntimeError()
                with patch.multiple(update, STATE=Path(d), healthy=Mock(return_value=True),
                                    build=Mock(), preflight=Mock(return_value='latest'), dc=dc,
                                    candidate=Mock(return_value=None if failure == 'stale' else SHA), activate=activate):
                    if failure:
                        with self.assertRaises(RuntimeError):
                            update.release(SHA, 'latest')
                    else:
                        update.release(SHA, 'latest')
                    self.assertEqual(calls, {'stale': [], 'backup': ['exec'], 'health': ['exec', 'run', SHA[:12], 'latest'],
                                             None: ['exec', 'run', SHA[:12]]}[failure])
                    self.assertEqual((Path(d)/'current').exists(), not failure)


if __name__ == '__main__':
    unittest.main()
