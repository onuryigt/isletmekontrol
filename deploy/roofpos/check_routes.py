"""Check the production routes on loopback with a disposable upstream. No DNS or certificates.

test_chain runs both proxies in a row: this directory's edge Caddyfile in front of
deploy/Caddyfile, the way the 8110 listener is used."""
from contextlib import closing, nullcontext, suppress
import http.client
import json
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import os
import random
import re
import socket
import ssl
import subprocess
import tempfile
import threading
import time

ROOT = Path(__file__).resolve().parent


def edge_config(port):
    """Both edge files as one config. Only the listeners change, never a handler."""
    text = (ROOT / 'Caddyfile').read_text() + (ROOT / 'Caddyfile.site').read_text()
    return re.sub(r'^((?:[a-z]+\.)?roofpos\.com(?:, )?)+(?= \{)',
                  lambda m: ', '.join(f'http://{name}:{port}' for name in m[0].split(', ')), text, flags=re.M)


class Probe(BaseHTTPRequestHandler):
    def do_GET(self):
        self.send_response(200)
        self.send_header('Strict-Transport-Security', 'max-age=31536000; includeSubDomains')
        self.end_headers()
        self.wfile.write((self.headers['Host'] + self.path).encode())

    def log_message(self, *_):
        pass


def test_routes():
    with tempfile.TemporaryDirectory() as tmp, ThreadingHTTPServer(('127.0.0.1', 0), Probe) as server:
        threading.Thread(target=server.serve_forever, daemon=True).start()
        port = free_port()
        config = edge_config(port)
        path = Path(tmp) / 'Caddyfile'
        path.write_text('{\n admin off\n persist_config off\n default_bind 127.0.0.1\n}\n' + config)
        env = dict(os.environ, ROOF_UPSTREAM='127.0.0.1:' + str(server.server_port),
                   ROOF_STATUS_DIR=str(ROOT / 'status'), XDG_DATA_HOME=tmp, XDG_CONFIG_HOME=tmp)
        child = subprocess.Popen([os.environ.get('CADDY', 'caddy'), 'run', '--config', str(path)], env=env, cwd=tmp)

        def answer(host, uri='/'):
            connection = http.client.HTTPConnection('127.0.0.1', port, timeout=3)
            try:
                connection.request('GET', uri, headers={'Host': host, 'X-Forwarded-Host': 'wrong.example.org'})
                response = connection.getresponse()
                return response, response.read().decode()
            finally:
                connection.close()

        def get(site, uri='/'):
            response, body = answer(site + '.roofpos.com', uri)
            return response.status, response.getheader('Location'), body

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
            for uri in ('/', '/fiyatlar', '/api/health/ready'):
                response, body = answer('roofpos.com', uri)
                assert (response.status, body) == (200, 'roofpos.com' + uri), uri
                assert response.headers.get_all('Strict-Transport-Security') == ['max-age=31536000'], uri
            moved = {'/kayit?sube=3&donem=yillik': 'app', '/panel/market': 'app', '/m/vardiya': 'app', '/satis/paket': 'pos'}
            for path in ('/giris', '/kayit', '/sifremi-unuttum', '/sifre-yenile', '/eposta-dogrula', '/eposta-degistir',
                         '/davet', '/hesaplar', '/panel', '/m'):
                moved |= {path: 'app', path + '/': 'app'}
            for uri, host in (moved | {'/satis': 'pos', '/satis/': 'pos'}).items():
                response, _ = answer('roofpos.com', uri)
                assert (response.status, response.getheader('Location')) == (302, f'https://{host}.roofpos.com{uri}'), uri
            # Similar names are ordinary pages of the site.
            for uri in ('/kayitlar', '/menu', '/mutfak', '/musteri', '/satislar', '/fiyatlar/'):
                assert answer('roofpos.com', uri)[0].status == 200, uri
            assert get('www', '/fiyatlar?kaynak=ilan')[:2] == (301, 'https://roofpos.com/fiyatlar?kaynak=ilan')
            print('Main site and www OK')
        finally:
            child.terminate()
            child.wait(timeout=5)
            server.shutdown()


class Echo(BaseHTTPRequestHandler):
    """Stands in for the API: reports what actually reached it."""
    def do_GET(self):
        self.send_response(200)
        self.end_headers()
        self.wfile.write(json.dumps({'host': self.headers['Host'], 'path': self.path,
                                     'ip': self.headers['X-Forwarded-For']}).encode())

    def log_message(self, *_):
        pass


def free_port():
    """Below the range outgoing connections use, or one of those may take it before the proxy starts."""
    while True:
        port = random.randrange(12000, 32000)
        with closing(socket.socket()) as sock, suppress(OSError):
            sock.bind(('0.0.0.0', port))
            return port


def chain(extra, trusted, probe, front=None):
    """Edge -> deploy/Caddyfile -> API. The visitor connects from 127.0.0.9, the edge from 127.0.0.1.

    front: context manager given the inner port, yields the port of another edge that
    already speaks TLS (check_nginx.py). Without it the edge is this directory's Caddyfile."""
    with tempfile.TemporaryDirectory() as tmp, ThreadingHTTPServer(('127.0.0.1', 0), Echo) as api:
        threading.Thread(target=api.serve_forever, daemon=True).start()
        edge, inner = free_port(), free_port()
        web = Path(tmp) / 'srv'
        web.mkdir()
        (web / 'index.html').write_text('APP')
        (web / 'roof-pos.webmanifest').write_text('{}')
        (web / 'assets').mkdir()
        (web / 'assets' / 'ekran-1a2b.js').write_text('KOD')
        config = (ROOT.parent / 'Caddyfile').read_text()
        # Only local plumbing changes: ports, upstream, files and certificates.
        for old, new in {'api:3000': f'127.0.0.1:{api.server_port}', 'root * /srv': f'root * {web}',
                         'health_uri /health': '', 'health_interval 15s': '',
                         'email {$ACME_EMAIL}': 'admin off\n\tpersist_config off\n\tauto_https off'}.items():
            assert old in config, old
            config = config.replace(old, new)
        edge_text = '{\n admin off\n persist_config off\n}\n' + edge_config(edge)
        env = dict(os.environ, SITE_ADDRESS=f'http://kasa.example.com:{inner}', STAFF_SITE_ADDRESS='',
                   EXTRA_SITE_ADDRESSES=' '.join(f'http://{name}:{inner}' for name in extra),
                   APP_RELEASE='a1b2c3d4e5f6', TRUSTED_PROXY_ADDRESSES=trusted, ROOF_UPSTREAM=f'127.0.0.1:{inner}',
                   ROOF_STATUS_DIR=str(ROOT / 'status'), XDG_DATA_HOME=tmp, XDG_CONFIG_HOME=tmp)
        children, last = [], {}

        def get(port, host, uri):
            last.clear()
            connection = http.client.HTTPConnection('127.0.0.1', port, timeout=3, source_address=('127.0.0.9', 0))
            try:
                if front and port != inner:
                    connection.connect()
                    connection.sock = ssl._create_unverified_context().wrap_socket(connection.sock, server_hostname=host)
                connection.request('GET', uri, headers={'Host': host, 'X-Forwarded-For': '198.51.100.66'})
                response = connection.getresponse()
                last.update(response.getheaders())
                return response.status, response.read().decode()
            finally:
                connection.close()

        try:
            with front(inner) if front else nullcontext(edge) as edge:
                for name, text in (('inner', config), ('edge', edge_text))[:1 if front else 2]:
                    path = Path(tmp) / name
                    path.write_text(text)
                    children.append(subprocess.Popen(
                        [os.environ.get('CADDY', 'caddy'), 'run', '--adapter', 'caddyfile', '--config', str(path)],
                        env=env, cwd=tmp, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL))
                for port in (inner, edge):
                    for _ in range(80):
                        if any(child.poll() is not None for child in children):
                            raise RuntimeError('Caddy exited')
                        try:
                            get(port, 'app.roofpos.com', '/')
                            break
                        except ConnectionRefusedError:
                            time.sleep(.05)
                probe(lambda site, uri: get(edge, site, uri), lambda uri: get(inner, 'kasa.example.com', uri), last)
        finally:
            for child in children:
                child.terminate()
                child.wait(timeout=5)
            api.shutdown()


def test_chain(front=None):
    names = tuple(name + '.roofpos.com' for name in ('hq', 'team', 'app', 'pos', 'menu', 'api', 'status'))

    def ready(get, direct, last):
        for site in (*names[:5], 'roofpos.com'):
            status, body = get(site, '/api/health/ready')
            assert status == 200, site
            # The API sees the original host and the visitor, not the edge proxy or a forged header.
            assert json.loads(body) == {'host': site, 'path': '/health/ready', 'ip': '127.0.0.9'}, body
            assert get(site, '/giris' if site != 'roofpos.com' else '/fiyatlar') == (200, 'APP'), site
            assert 'window.__APP_RELEASE__="a1b2c3d4e5f6";' in get(site, '/runtime-config.js')[1], site
        assert json.loads(get('api.roofpos.com', '/v1/me')[1])['path'] == '/v1/me'
        assert json.loads(get('status.roofpos.com', '/ready')[1])['path'] == '/health/ready'
        assert json.loads(direct('/api/health')[1])['ip'] == '127.0.0.9'
        # Search engines get the address they asked for; the old address keeps its own.
        for ask, host in ((lambda uri: get('roofpos.com', uri), 'roofpos.com'), (direct, 'kasa.example.com')):
            assert f'Sitemap: https://{host}/sitemap.xml' in ask('/robots.txt')[1], host
            found = re.findall(r'<loc>https://([^/]+)/', ask('/sitemap.xml')[1])
            assert found == [host] * 4, found
        # Home-screen shortcuts need their own type; a missing one must not pretend to be a shortcut.
        assert get('pos.roofpos.com', '/roof-pos.webmanifest') == (200, '{}')
        assert (last['Content-Type'], last['Cache-Control']) == ('application/manifest+json', 'no-cache'), last
        assert get('pos.roofpos.com', '/roof-yok.webmanifest') == (200, 'APP')
        assert last['Content-Type'].startswith('text/html'), last
        # A real screen file is kept for a year; a missing one must not be stored as if it were the page.
        assert get('pos.roofpos.com', '/assets/ekran-1a2b.js') == (200, 'KOD')
        assert last['Cache-Control'] == 'public, max-age=31536000, immutable', last
        assert get('pos.roofpos.com', '/assets/ekran-eski.js') == (404, ''), last
        assert last['Cache-Control'] == 'no-store', last

    def missing(get, *_):
        # Why a 200 alone proves nothing: an unlisted name gets an empty page.
        assert get('hq.roofpos.com', '/api/health/ready') == (200, '')

    def untrusted(get, *_):
        assert json.loads(get('hq.roofpos.com', '/api/health/ready')[1])['ip'] == '127.0.0.1'

    chain((*names, 'roofpos.com'), '127.0.0.1/32', ready, front)
    chain((), '127.0.0.1/32', missing, front)
    chain(names, '', untrusted, front)
    print('Edge and app proxy chain OK')


HEADERS = ('X-Pos-Session', 'X-Platform-Session', 'X-Member-Session', 'X-App-Token', 'X-Menu-Token',
           'X-ApiKey', 'X-Join-Token', 'X-Support-Inbound-Secret', 'Authorization')


def test_log():
    """Log fields of deploy/Caddyfile, for an answered request and for one the API never answers."""
    config = (ROOT.parent / 'Caddyfile').read_text()
    for old, new in {'health_uri /health': '', 'health_interval 15s': '',
                     'email {$ACME_EMAIL}': 'admin off\n\tpersist_config off\n\tauto_https off'}.items():
        assert old in config, old
        config = config.replace(old, new)
    with tempfile.TemporaryDirectory() as tmp, ThreadingHTTPServer(('127.0.0.1', 0), Echo) as api:
        threading.Thread(target=api.serve_forever, daemon=True).start()
        for upstream, status, logger in ((api.server_port, 200, 'http.log.access'), (free_port(), 502, 'http.log.error')):
            port, path, out = free_port(), Path(tmp) / 'Caddyfile', Path(tmp) / f'log-{status}'
            path.write_text(config.replace('api:3000', f'127.0.0.1:{upstream}'))
            env = dict(os.environ, SITE_ADDRESS=f'http://kasa.example.com:{port}', STAFF_SITE_ADDRESS='', EXTRA_SITE_ADDRESSES='',
                       TRUSTED_PROXY_ADDRESSES='', XDG_DATA_HOME=tmp, XDG_CONFIG_HOME=tmp)
            with out.open('w') as sink:
                child = subprocess.Popen([os.environ.get('CADDY', 'caddy'), 'run', '--adapter', 'caddyfile', '--config', str(path)],
                                         env=env, cwd=tmp, stdout=sink, stderr=sink)
                try:
                    for _ in range(80):
                        connection = http.client.HTTPConnection('127.0.0.1', port, timeout=3)
                        try:
                            connection.request('GET', '/api/health', headers={
                                'Host': 'kasa.example.com', 'User-Agent': 'deneme', **{name: 'deger-' + name.lower() for name in HEADERS}})
                            assert connection.getresponse().status == status
                            break
                        except ConnectionRefusedError:
                            time.sleep(.05)
                        finally:
                            connection.close()
                    else:
                        raise RuntimeError('Caddy did not answer: ' + out.read_text()[-2000:])
                    # The record is written after the answer is sent.
                    for _ in range(100):
                        if f'"logger":"{logger}' in out.read_text():
                            break
                        time.sleep(.05)
                finally:
                    child.terminate()
                    child.wait(timeout=5)
            text = out.read_text()
            rows = [json.loads(line) for line in text.splitlines() if line.startswith('{')]
            assert any(row.get('logger', '').startswith(logger) for row in rows), (status, logger)
            kept = [row['request']['headers'] for row in rows if 'request' in row]
            # The rest of the record stays useful.
            assert kept and all(row['User-Agent'] == ['deneme'] for row in kept), status
            assert not [name for name in HEADERS if 'deger-' + name.lower() in text], status
        api.shutdown()
    print('Log fields OK')


if __name__ == '__main__':
    test_routes()
    test_chain()
    test_log()
