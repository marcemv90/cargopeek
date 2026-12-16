// A tiny registry that serves one made-up image, `demo/leaky:latest`, full of
// fake secrets, so the Secrets tab has something to show for the documentation
// screenshots. Nothing here is a real credential: the tokens and the key are put
// together at run time from pieces, so no line of this file looks like one.
//
//   node scripts/demo-registry.mjs
//   CARGOPEEK_PRIVATE_HOSTS=http://127.0.0.1:5555 npm start
//   SECRETS_REF=127.0.0.1:5555/demo/leaky:latest BASE=http://localhost:8080 node scripts/docs-screenshots.mjs
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';

const PORT = Number(process.env.PORT || 5555);

function header({ name, type = '0', size = 0, mode = 0o644, uid = 0, gid = 0, mtime = 1_700_000_000, link = '' }) {
  const b = Buffer.alloc(512);
  const put = (s, o, n) => b.write(s.slice(0, n), o, 'utf8');
  const oct = (v, o, n) => put(v.toString(8).padStart(n - 1, '0'), o, n);
  put(name, 0, 100); oct(mode, 100, 8); oct(uid, 108, 8); oct(gid, 116, 8); oct(size, 124, 12); oct(mtime, 136, 12);
  b.fill(0x20, 148, 156); b[156] = type.charCodeAt(0); put(link, 157, 100); put('ustar', 257, 6); put('00', 263, 2);
  let sum = 0; for (const v of b) sum += v;
  put(sum.toString(8).padStart(6, '0') + '\0 ', 148, 8);
  return b;
}
function tar(entries) {
  const parts = [];
  for (const e of entries) {
    const body = e.content === undefined ? Buffer.alloc(0) : Buffer.from(e.content);
    const type = e.type ?? (e.dir ? '5' : '0');
    parts.push(header({ ...e, type, size: type === '0' ? body.length : 0, mode: e.mode ?? (e.dir ? 0o755 : 0o644) }));
    if (type === '0') { parts.push(body); parts.push(Buffer.alloc((512 - (body.length % 512)) % 512)); }
  }
  parts.push(Buffer.alloc(1024));
  return gzipSync(Buffer.concat(parts));
}
const f = (name, content, extra = {}) => ({ name, content, ...extra });
const d = (name, extra = {}) => ({ name, dir: true, ...extra });


const j = (...p) => p.join('');
const mixed = (n) => 'aB3xK9mQ2zL7pR5tW8vC1nD4fG6hJ0sY'.repeat(Math.ceil(n / 32)).slice(0, n);
const PEM = j('-----BEGIN RSA ', 'PRIVATE KEY-----\n', mixed(64), '\n', mixed(64), '\n', mixed(30), '=\n-----END RSA ', 'PRIVATE KEY-----\n');
const NPM = j('npm', '_', mixed(36));
const GH = j('gh', 'p_', mixed(36));
const SHADOW = 'root:$6$saltsalt$abcdefghijklmnopqrstuvwxyz0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ:19000:0:99999:7:::\ndaemon:*:19000:0:99999:7:::\n';

const layers = [
  { op: '/bin/sh -c #(nop) ADD file:abc in / ', entries: [d('etc/'), d('home/'), d('opt/'), f('etc/passwd', 'root:x:0:0:root:/root:/bin/sh\napp:x:1000:1000::/home/app:/bin/sh\n'), f('etc/group', 'root:x:0:\napp:x:1000:\n'), f('etc/shadow', SHADOW, { mode: 0o640 }), f('etc/hostname', 'base\n')] },
  { op: 'RUN |1 NPM_TOKEN=Sup3rS3cret /bin/sh -c npm ci # buildkit', entries: [d('home/app/'), d('home/app/.ssh/'), d('opt/app/'), f('home/app/.ssh/id_rsa', PEM, { mode: 0o600, uid: 1000, gid: 1000 }), f('home/app/.ssh/id_rsa.pub', 'ssh-rsa AAAAB3NzaC1yc2E app@host\n'), f('opt/app/application.properties', 'server.port=8080\nspring.datasource.url=jdbc:mysql://db/app\nspring.datasource.password=Sup3rS3cret\n'), f('opt/app/config.yml', 'database:\n  host: db\n  password: Sup3rS3cret\n'), f('opt/app/.env', 'DEBUG=false\nDB_PASSWORD=Sup3rS3cret\n'), f('root/.bash_history', 'ls\ncd /app\n')] },
  { op: 'COPY . /opt/app # buildkit', entries: [d('opt/app/test/'), d('opt/app/test/fixtures/'), f('opt/app/test/fixtures/key.pem', PEM), f('opt/app/.npmrc', '//registry.npmjs.org/:_authToken=' + NPM + '\n'), d('etc/ssl/'), d('etc/ssl/private/'), f('etc/ssl/private/ssl-cert-snakeoil.key', PEM, { mode: 0o600 })] },
  { op: 'RUN /bin/sh -c curl -u admin:Sup3rS3cret https://repo.internal/app.jar -o /opt/app/app.jar # buildkit', entries: [d('opt/app/'), f('opt/app/app.jar', 'jar')] },
  { op: 'RUN /bin/sh -c rm /home/app/.ssh/id_rsa && echo rotated > /opt/app/.env # buildkit', entries: [f('home/app/.ssh/.wh.id_rsa', ''), f('opt/app/.env', 'DEBUG=false\nDB_PASSWORD=rotated-Pa55word\n')] },
];

const blobs = new Map();
const add = (buf) => { const digest = 'sha256:' + createHash('sha256').update(buf).digest('hex'); blobs.set(digest, buf); return { digest, size: buf.length }; };

const layerDescs = layers.map((l) => ({ mediaType: 'application/vnd.oci.image.layer.v1.tar+gzip', ...add(tar(l.entries)) }));
const nop = (created_by) => ({ created: '2026-01-01T00:00:00Z', created_by, empty_layer: true });
const hist = (i) => ({ created: '2026-01-01T00:00:00Z', created_by: layers[i].op });
const config = { architecture: 'amd64', os: 'linux', created: '2026-01-01T00:00:00Z',
  config: { User: 'app', Cmd: ['/bin/sh'], Env: ['PATH=/usr/local/bin:/usr/bin', 'LANG=C.UTF-8', 'DB_PASSWORD=hunter2', 'GH_NOTE=' + GH, 'JAVA_OPTS=-Dspring.datasource.password=Sup3rS3cret -Xmx1g', 'DB_PASSWORD_FILE=/run/secrets/db', 'EMPTY='] },
  history: [hist(0), nop('ARG NPM_TOKEN'), nop('ENV PATH=/usr/local/bin:/usr/bin LANG=C.UTF-8 DB_PASSWORD=first # buildkit'), hist(1), nop('ENV DB_PASSWORD=hunter2 GH_NOTE=' + GH + ' JAVA_OPTS="-Dspring.datasource.password=Sup3rS3cret -Xmx1g" DB_PASSWORD_FILE=/run/secrets/db EMPTY= # buildkit'),
    hist(2), hist(3), hist(4)],
  rootfs: { type: 'layers', diff_ids: [] } };
const configDesc = { mediaType: 'application/vnd.oci.image.config.v1+json', ...add(Buffer.from(JSON.stringify(config))) };
const manifest = Buffer.from(JSON.stringify({ schemaVersion: 2, mediaType: 'application/vnd.oci.image.manifest.v1+json', config: configDesc, layers: layerDescs }));
const manifestDigest = 'sha256:' + createHash('sha256').update(manifest).digest('hex');

createServer((req, res) => {
  const { pathname } = new URL(req.url, 'http://x');
  if (pathname === '/v2/' || pathname === '/v2') { res.writeHead(200); return res.end('{}'); }
  const m = pathname.match(/^\/v2\/demo\/leaky\/manifests\/(.+)$/);
  if (m) { res.writeHead(200, { 'content-type': 'application/vnd.oci.image.manifest.v1+json', 'docker-content-digest': manifestDigest }); return res.end(manifest); }
  const b = pathname.match(/^\/v2\/demo\/leaky\/blobs\/(sha256:[0-9a-f]{64})$/);
  if (b && blobs.has(b[1])) { res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': blobs.get(b[1]).length }); return res.end(blobs.get(b[1])); }
  res.writeHead(404); res.end('{}');
}).listen(PORT, '127.0.0.1', () => console.log(`demo registry on http://127.0.0.1:${PORT}, image demo/leaky:latest, ${layers.length} layers`));
