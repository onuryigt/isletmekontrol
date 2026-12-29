"""İşaretleme adımını gerçek GitHub erişimi veya depo kopyası olmadan sına."""
import subprocess
import tempfile
import textwrap
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
JOB = (ROOT / '.github/workflows/ci.yml').read_text().split('\n  pos-ready:\n', 1)[1]
SCRIPT = textwrap.dedent(JOB.split('run: |\n', 1)[1])
SHA = '1' * 40
REPO = 'onuryigt/isletmekontrol'
STUB = """
gh() {
  case "$*" in
    "api repos/$GITHUB_REPOSITORY/git/ref/heads/test/pos --jq .object.sha")
      [[ "$SCENARIO" != read_error ]] || return 1
      echo "$TIP" ;;
    "api --method PATCH repos/$GITHUB_REPOSITORY/git/refs/heads/release/pos-ci -f sha=$GITHUB_SHA -F force=false --jq .object.sha")
      echo update >&2
      [[ "$SCENARIO" != refused ]] || return 1
      if [[ "$SCENARIO" == mismatch ]]; then echo "$TIP_OTHER"; else echo "$GITHUB_SHA"; fi ;;
    *) echo "Beklenmeyen komut: $*" >&2; return 2 ;;
  esac
}
"""


class Ready(unittest.TestCase):
    def test_scope(self):
        self.assertNotIn('actions/checkout', JOB)
        self.assertIn("github.event_name == 'push'", JOB)
        self.assertIn("github.ref == 'refs/heads/test/pos'", JOB)
        self.assertIn("github.repository == 'onuryigt/isletmekontrol'", JOB)
        self.assertIn('needs: [secim, api, api-unit, web, mobile, deploy, sunucu-betikleri, gecisler]', JOB)

    def test_marker(self):
        for case, tip, success, writes in [
            ('current', SHA, True, 1), ('stale', '2' * 40, True, 0),
            ('read_error', SHA, False, 0), ('invalid', '', False, 0),
            ('refused', SHA, False, 1), ('mismatch', SHA, False, 1),
        ]:
            with self.subTest(case=case), tempfile.TemporaryDirectory() as tmp:
                summary = Path(tmp) / 'summary'
                summary.touch()
                result = subprocess.run(['/bin/bash', '-c', STUB + SCRIPT], cwd=tmp,
                    env=dict(PATH='', GITHUB_SHA=SHA, GITHUB_REPOSITORY=REPO,
                             GITHUB_STEP_SUMMARY=str(summary), SCENARIO=case,
                             TIP=tip, TIP_OTHER='2' * 40), text=True, capture_output=True)
                self.assertEqual(result.returncode == 0, success, result.stderr)
                self.assertEqual(result.stderr.splitlines().count('update'), writes)
                self.assertEqual('Testler geçti.' in summary.read_text(), case == 'current')


if __name__ == '__main__':
    unittest.main()
