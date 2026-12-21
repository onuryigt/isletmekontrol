"""Check the production routes on loopback with a disposable upstream. No DNS or certificates."""
from contextlib import closing
import http.client
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import os
import re
import socket
import subprocess
import tempfile
import threading
import time

ROOT = Path(__file__).resolve().parent


class Probe(BaseHTTPRequestHandler):
    def do_GET(self):
        self.send_response(200)
        self.end_headers()
        self.wfile.write((self.headers['Host'] + self.path).encode())

    def log_message(self, *_):
        pass


def test_routes():
    with tempfile.TemporaryDirectory() as tmp, ThreadingHTTPServer(('127.0.0.1', 0), Probe) as server:
        threading.Thread(target=server.serve_forever, daemon=True).start()
        with closing(socket.socket()) as sock:
            sock.bind(('127.0.0.1', 0))
            port = sock.getsockname()[1]
        config = (ROOT / 'Caddyfile').read_text()
        # Only change the listeners, never rewrite a handler.
        config = re.sub(r'([a-z]+\.roofpos\.com)(?=,| \{)', rf'http://\1:{port}', config)
        path = Path(tmp) / 'Caddyfile'
        path.write_text('{\n admin off\n persist_config off\n default_bind 127.0.0.1\n}\n' + config)
        env = dict(os.environ, ROOF_UPSTREAM='127.0.0.1:' + str(server.server_port),
                   ROOF_STATUS_DIR=str(ROOT / 'status'), XDG_DATA_HOME=tmp, XDG_CONFIG_HOME=tmp)
        child = subprocess.Popen([os.environ.get('CADDY', 'caddy'), 'run', '--config', str(path)], env=env, cwd=tmp)

        def get(site, uri='/'):
            connection = http.client.HTTPConnection('127.0.0.1', port, timeout=3)
            try:
                connection.request('GET', uri, headers={'Host': site + '.roofpos.com', 'X-Forwarded-Host': 'wrong.example.org'})
                response = connection.getresponse()
                return response.status, response.getheader('Location'), response.read().decode()
            finally:
                connection.close()

        try:
            for _ in range(80):
                if child.poll() is not None:
                    raise RuntimeError('Caddy exited')
                try:
                    get('app')
                    break
                except ConnectionRefusedError:
                    time.sleep(.05)
            for site in ('hq', 'team', 'app', 'pos', 'menu'):
                assert get(site, '/api/health/ready') == (200, None, site + '.roofpos.com/api/health/ready'), site
            for site, target in {
                'market': 'https://app.roofpos.com/panel/market',
                'developers': 'https://app.roofpos.com/panel/market/api',
                'support': 'https://app.roofpos.com/panel/destek',
                'partners': 'https://app.roofpos.com/panel/destek?yeni=1&sayfa=partners',
                'pos': '/satis', 'menu': '/menu',
            }.items():
                assert get(site)[:2] == (302, target), site
            assert get('api', '/v1/me?test=1') == (200, None, 'api.roofpos.com/api/v1/me?test=1')
            assert get('api', '/api/platform/me')[0] == 404
            assert get('status', '/api/platform/me')[0] == 404
            assert get('status', '/ready') == (200, None, 'status.roofpos.com/api/health/ready')
            assert 'Servis durumu' in get('status')[2]
            print('11 Roof POS hosts OK')
        finally:
            child.terminate()
            child.wait(timeout=5)
            server.shutdown()


if __name__ == '__main__':
    test_routes()
