import { describe, expect, test } from 'vitest';
import { buildEnvHistory } from '../src/lib/env';
import { buildSteps } from '../src/lib/image';
import type { HistoryEntry, ImageConfig, Manifest } from '../src/lib/image';
import { applyLayer, createTree } from '../src/lib/fs';
import {
  countBySeverity, entropy, fileFindings, isConfigLike, isNoise, isPlaceholder, isSamplePath, ruleTitle, scanEnv, scanFile, scanHistory, scanText,
  maskInstruction, shouldScanContent, sortFindings, withPresence,
} from '../src/lib/secrets';
import type { Finding } from '../src/lib/secrets';
import type { TarEntry } from '../src/lib/tar';

// The tokens are put together here so that no line of the repository looks like
// a real credential to a scanner, this one included.
const j = (...parts: string[]) => parts.join('');
const mixed = (n: number) => 'aB3xK9mQ2zL7pR5tW8vC1nD4fG6hJ0sY'.repeat(Math.ceil(n / 32)).slice(0, n);
const KEY_BEGIN = j('-----BEGIN RSA ', 'PRIVATE KEY-----');
const KEY_END = j('-----END RSA ', 'PRIVATE KEY-----');
const KEY_BODY = `${mixed(64)}\n${mixed(64)}\n${mixed(30)}=`;
const PEM = `${KEY_BEGIN}\n${KEY_BODY}\n${KEY_END}\n`;

const rules = (path: string, text: string) => scanText(path, text).map((h) => h.rule);

describe('values', () => {
  test('recognises what stands for a secret instead of being one', () => {
    for (const v of ['', 'ab', 'password', 'changeme', '****', 'xxxxxxxx', '${DB_PASSWORD}', '$PASS', '{{ .Values.pass }}', '<your-password>', '%(secret)s', 'your_secret_here',
      '/run/secrets/db', 'key.pem', 'https://example.com/path', 'null', 'replace-me-please']) {
      expect(isPlaceholder(v), v).toBe(true);
    }
    for (const v of ['hunter22', 'Tr0ub4dor&3', mixed(20), 'postgres://u:p@host']) expect(isPlaceholder(v), v).toBe(false);
  });

  test('measures entropy', () => {
    expect(entropy('')).toBe(0);
    expect(entropy('aaaa')).toBe(0);
    expect(entropy('abcd')).toBeCloseTo(2);
    expect(entropy(mixed(40))).toBeGreaterThan(4);
  });
});

describe('tokens with a known format', () => {
  const cases: [string, string, string][] = [
    ['github-token', j('gh', 'p_', mixed(36)), 'ghp_****'],
    ['github-pat', j('github', '_pat_', mixed(40)), 'github_pat_****'],
    ['gitlab-token', j('gl', 'pat-', mixed(20)), 'glpat-****'],
    ['slack-token', j('xo', 'xb-', '1234567890-', mixed(24)), 'xoxb-****'],
    ['aws-access-key', j('AK', 'IA', 'ZQ7K2M5N8P3R6T9V'), 'AKIA****'],
    ['stripe-key', j('sk', '_live_', mixed(30)), 'sk_live_****'],
    ['npm-token', j('npm', '_', mixed(36)), 'npm_****'],
    ['pypi-token', j('pypi', '-AgEIcHlwaS5vcmc', mixed(60)), 'pypi-****'],
    ['sendgrid-key', j('SG', '.', mixed(22), '.', mixed(43)), 'SG.****'],
    ['openai-key', j('sk', '-proj-', mixed(50)), 'sk-****'],
    ['anthropic-key', j('sk-ant', '-api03-', mixed(90)), 'sk-ant-****'],
    ['huggingface-token', j('hf', '_', mixed(34)), 'hf_****'],
    ['google-api-key', j('AI', 'za', mixed(35)), 'AIza****'],
    ['jwt', j('ey', 'Jhbm9uZWFsZ29yaXRobQ.', 'ey', 'Jzb21lYm9keXNwYXlsb2Fk.', mixed(30)), 'eyJ****'],
  ];

  test.each(cases)('%s is found and masked', (rule, secret, masked) => {
    const text = `# config\nsomething = ${secret}\n`;
    const hits = scanText('app/notes.txt', text);
    expect(hits.map((h) => h.rule)).toEqual([rule]);
    expect(hits[0].line).toBe(2);
    expect(hits[0].snippet).toContain(masked);
    expect(hits[0].snippet).not.toContain(secret);
    expect(hits[0].snippet).not.toContain(secret.slice(secret.length - 12));
  });

  test('a secret key id needs its secret, and the famous example is ignored', () => {
    expect(rules('a.txt', 'id AKIAIOSFODNN7EXAMPLE')).toEqual([]);
    const secret = mixed(40);
    const hits = scanText('home/user/.aws/config', `aws_secret_access_key = ${secret}\n`);
    expect(hits.map((h) => h.rule)).toEqual(['aws-secret-key']);
    expect(hits[0].snippet).toBe('aws_secret_access_key = ****');
    expect(rules('a.txt', 'aws_secret_access_key = wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY')).toEqual([]);
  });

  test('a token in a URL is one finding, the most severe', () => {
    const token = j('gh', 'p_', mixed(36));
    const hits = scanText('app/.git/config', `[remote "origin"]\n\turl = https://x-access-token:${token}@github.com/acme/app.git\n`);
    expect(hits.map((h) => h.rule)).toEqual(['github-token']);
    expect(hits[0].snippet).toContain('https://x-access-token:ghp_****@github.com');
  });

  test('a fixed prefix is not enough', () => {
    expect(rules('a.txt', j('gh', 'p_', 'short'))).toEqual([]);
    expect(rules('a.txt', 'npm_config_cache=/tmp')).toEqual([]);
    expect(rules('a.txt', 'sk-learn is a library')).toEqual([]);
  });
});

describe('credentials in URLs and headers', () => {
  test('finds a password in a URL and keeps the rest of the line', () => {
    const hits = scanText('app/run.txt', 'DATABASE=postgres://app:s3cr3tPassw0rd@db.internal:5432/app\n');
    expect(hits).toEqual([{ rule: 'url-credentials', path: 'app/run.txt', line: 1, snippet: 'DATABASE=postgres://app:****@db.internal:5432/ap...' }]);
  });

  test('ignores templates, examples and URLs without a password', () => {
    for (const text of ['postgres://user:${DB_PASS}@db/app', 'https://user:password@example.com/', 'redis://:@host', 'https://host:8080/path', 'mysql://u:<password>@h/d', 'git@github.com:acme/app.git']) {
      expect(rules('a.txt', text), text).toEqual([]);
    }
  });

  test('finds an authorization header with a real token only', () => {
    const token = mixed(40);
    expect(rules('a.sh', `curl -H "Authorization: Bearer ${token}" https://api\n`)).toEqual(['auth-header']);
    expect(scanText('a.sh', `Authorization: Basic ${token}`)[0].snippet).toBe('Authorization: Basic ****');
    expect(rules('a.sh', 'curl -H "Authorization: Bearer $TOKEN" https://api')).toEqual([]);
    expect(rules('a.sh', 'Authorization: Bearer <token>')).toEqual([]);
    expect(rules('a.sh', 'Authorization: Bearer aaaaaaaaaaaaaaaaaaaa')).toEqual([]);
  });

  test('finds the npm token of an .npmrc and ignores a variable', () => {
    expect(rules('home/app/.npmrc', `//registry.npmjs.org/:_authToken=${mixed(36)}\n`)).toEqual(['npm-auth']);
    expect(rules('home/app/.npmrc', '//registry.npmjs.org/:_authToken=${NPM_TOKEN}\n')).toEqual([]);
  });
});

describe('private keys', () => {
  test('finds a key with a body, from the first line', () => {
    const hits = scanText('root/.ssh/deploy.pem', `${PEM}`);
    expect(hits).toEqual([{ rule: 'private-key', path: 'root/.ssh/deploy.pem', line: 1, snippet: KEY_BEGIN }]);
    expect(JSON.stringify(hits)).not.toContain(mixed(64));
  });

  test('finds the other kinds, an encrypted one and a key on one line', () => {
    expect(rules('k.pem', j('-----BEGIN OPENSSH ', 'PRIVATE KEY-----\n', KEY_BODY, '\n-----END OPENSSH ', 'PRIVATE KEY-----'))).toEqual(['private-key']);
    expect(rules('k.pem', j('-----BEGIN ', 'PRIVATE KEY-----\n', KEY_BODY))).toEqual(['private-key']);
    expect(rules('k.pem', j('-----BEGIN ENCRYPTED ', 'PRIVATE KEY-----\n', KEY_BODY, '\n-----END ENCRYPTED ', 'PRIVATE KEY-----'))).toEqual(['private-key-encrypted']);
    const oneLine = `"key": "${KEY_BEGIN}\\n${mixed(64)}\\n${mixed(64)}\\n${KEY_END}\\n"`;
    expect(rules('app/config.json', oneLine)).toEqual(['private-key']);
  });

  test('ignores the header in a manual or a library', () => {
    expect(rules('a.md', `Generate it first:\n\n    ${KEY_BEGIN}\n    ...\n    ${KEY_END}\n`)).toEqual([]);
    expect(rules('a.js', `const HEADER = "${KEY_BEGIN}";\nconst FOOTER = "${KEY_END}";\n`)).toEqual([]);
    expect(rules('a.c', `if (strstr(buf, "${KEY_BEGIN}"))`)).toEqual([]);
  });
});

describe('password hashes', () => {
  // A hash is not a credential somebody can use, so a shadow file is not a finding.
  test('are not reported', () => {
    const shadow = 'root:$6$saltsalt$abcdefghijklmnopqrstuvwxyz0123456789:19000:0:99999:7:::\ndaemon:*:19000:0:99999:7:::\n';
    expect(rules('etc/shadow', shadow)).toEqual([]);
    expect(rules('etc/passwd', 'app:$6$saltsalt$abcdefghijklmnopqrstuvwxyz0123456789:1000:1000::/home/app:/bin/sh\n')).toEqual([]);
    expect(rules('app/.htpasswd', 'admin:$apr1$xyz$0123456789abcdef\nbob:{SHA}W6ph5Mm5Pz8GgiULbPgzG37mj9g=\n')).toEqual([]);
  });
});

describe('settings in configuration files', () => {
  test('finds passwords and secrets in the usual formats', () => {
    const cases: [string, string][] = [
      ['app/application.properties', 'spring.datasource.password=Sup3rS3cret\n'],
      ['app/application.properties', 'db.password = Sup3rS3cret\n'],
      ['app/config.yml', 'database:\n  password: Sup3rS3cret\n'],
      ['app/config.yml', "  clientSecret: 'Sup3rS3cret'\n"],
      ['app/config.json', '{ "db": { "password": "Sup3rS3cret" } }\n'],
      ['app/config.json', '{"apiKey": "Sup3rS3cret"}\n'],
      ['app/settings.xml', '<server>\n  <password>Sup3rS3cret</password>\n</server>\n'],
      ['app/server.xml', '<Connector keystorePass="x" password="Sup3rS3cret" />\n'],
      ['app/.env', 'DB_PASSWORD=Sup3rS3cret\n'],
      ['app/.env', 'export SECRET_KEY_BASE="Sup3rS3cret"\n'],
      ['app/run.sh', 'export MYSQL_PASS=Sup3rS3cret\n'],
      ['etc/default/app', 'PASSWORD=Sup3rS3cret\n'],
      ['app/app.conf', 'java -Dspring.datasource.password=Sup3rS3cret -jar app.jar\n'],
      ['app/docker-compose.yml', 'environment:\n  - POSTGRES_PASSWORD=Sup3rS3cret\n'],
    ];
    for (const [path, text] of cases) {
      const hits = scanText(path, text);
      expect(hits.map((h) => h.rule), `${path}: ${text}`).toEqual(['config-secret']);
      expect(hits[0].snippet).toContain('****');
      expect(hits[0].snippet).not.toContain('Sup3rS3cret');
    }
  });

  test('keeps the name and shows the line', () => {
    const [hit] = scanText('app/application.properties', '# database\nspring.datasource.url=jdbc:mysql://db/app\nspring.datasource.password=Sup3rS3cret\n');
    expect(hit).toEqual({ rule: 'config-secret', path: 'app/application.properties', line: 3, snippet: 'spring.datasource.password=****' });
  });

  test('ignores references, templates, pointers and policies', () => {
    const quiet = [
      'password: ${DB_PASSWORD}', 'password: "${DB_PASSWORD:-}"', 'password=$DB_PASS', 'password: {{ .Values.db.password }}', 'password: <changeme>',
      'password: ""', 'password: changeme', 'password_file: /run/secrets/db', 'passwordFile=/etc/app/pass', 'token_endpoint: https://idp/token',
      'secretName: db-secret', 'password_min_length: 12', 'maxPasswordAttempts: 5', 'token_ttl: 3600', 'password = var.db_password',
      'token: process.env.TOKEN', 'password: getPassword()', 'secret: required', 'password: true', 'key: abc', 'apiKey: ""',
    ];
    for (const line of quiet) expect(rules('app/config.yml', `${line}\n`), line).toEqual([]);
  });

  test('a comment is not a setting', () => {
    for (const text of ['# password = Sup3rS3cret', '  #password=Sup3rS3cret', '; password = Sup3rS3cret', '// password: Sup3rS3cret', 'user = app # password = Sup3rS3cret',
      '<!-- <password>Sup3rS3cret</password> -->']) {
      expect(rules('app/app.conf', `${text}\n`), text).toEqual([]);
    }
    expect(rules('app/app.conf', 'password: "abc #1x"\n')).toEqual(['config-secret']);
    expect(rules('app/app.conf', "password = 'it is #1'\n")).toEqual(['config-secret']);
    expect(rules('app/app.conf', 'password = Sup3rS3cret # the old one\n')).toEqual(['config-secret']);
    // The words of a comment are not a setting of their own.
    expect(scanText('app/app.conf', 'secret = x1y2z3w4 # pass:Sup3rS3cret\n').map((h) => h.snippet)).toEqual(['secret = **** # pass:Sup3rS3cret']);
  });

  test('a variable of a script is not a literal', () => {
    expect(rules('app/run.ps1', '$token = $tokens\n$password = Get-Secret\n')).toEqual([]);
    expect(rules('app/run.ps1', '$password = "Sup3rS3cret"\n')).toEqual(['config-secret']);
    expect(rules('app/run.sh', 'PASSWORD=Sup3rS3cret\n')).toEqual(['config-secret']);
  });

  // `${NAME:?message}` makes a script stop when the variable is empty, the
  // message is text for a person. Entrypoints of database images are full of them.
  test('a shell parameter expansion is not an assignment', () => {
    const quiet = [
      ': "${MYSQL_PASSWORD:?Need to set MYSQL_PASSWORD non-empty}"',
      ': "${MYSQL_ROOT_PASSWORD:?Need to set MYSQL_ROOT_PASSWORD non-empty}"',
      '${DB_PASSWORD?Need a password}',
      'echo "${API_TOKEN:0:4}"',
      'ARGS="${DB_PASSWORD:+--password $DB_PASSWORD}"',
      'x="${DB_PASSWORD:-$OTHER_PASSWORD}"',
      'x="${DB_PASSWORD:=$OTHER_PASSWORD}"',
      'x="${DB_PASSWORD:-}"',
      'x="${DB_PASSWORD:-changeme}"',
    ];
    for (const line of quiet) expect(rules('usr/local/bin/entrypoint.sh', `${line}\n`), line).toEqual([]);
    expect(rules('usr/local/bin/entrypoint.sh', quiet.join('\n') + '\n')).toEqual([]);
  });

  test('the default of an expansion is a literal, and is reported without its operator', () => {
    for (const [line, snippet] of [
      ['x="${DB_PASSWORD:-Sup3rS3cret}"', 'x="${DB_PASSWORD:-****}"'],
      [': "${DB_PASSWORD:=Sup3rS3cret}"', ': "${DB_PASSWORD:=****}"'],
      ['x="${DB_PASSWORD=Sup3rS3cret}"', 'x="${DB_PASSWORD=****}"'],
    ]) {
      const hits = scanText('usr/local/bin/entrypoint.sh', `${line}\n`);
      expect(hits.map((h) => [h.rule, h.snippet]), line).toEqual([['config-secret', snippet]]);
    }
  });

  test('files that every distribution ships with samples are skipped', () => {
    expect(scanFile('etc/nsswitch.conf', new TextEncoder().encode('passwd: files\ngroup: files\n'))).toEqual([]);
    expect(scanFile('etc/ssl/openssl.cnf', new TextEncoder().encode('secret = pass:insta\n'))).toEqual([]);
  });

  test('settings are not read in source code', () => {
    expect(rules('app/main.py', 'password = "Sup3rS3cret"\n')).toEqual([]);
    expect(rules('app/index.js', 'const token = "Sup3rS3cret";\n')).toEqual([]);
    expect(rules('app/settings.json', '{"token": "Sup3rS3cret"}')).toEqual(['config-secret']);
    expect(rules('app/secret.txt', 'API_KEY=abc123\n')).toEqual(['config-secret']);
    expect(rules('app/notes.txt', 'API_KEY=abc123\n')).toEqual([]);
  });

  test('says which files are configuration', () => {
    for (const p of ['a/b.properties', 'a/.env', 'a/.env.production', 'a/.npmrc', 'etc/app/anything', 'home/u/.aws/credentials', 'a/credentials.txt', 'a/docker-compose.yaml']) expect(isConfigLike(p), p).toBe(true);
    for (const p of ['a/main.py', 'a/index.js', 'a/readme.md', 'a/run.go', 'a/data.csv']) expect(isConfigLike(p), p).toBe(false);
  });

  test('a secret that is also a format is reported once', () => {
    const token = j('gh', 'p_', mixed(36));
    expect(rules('app/.env', `GITHUB_TOKEN=${token}\n`)).toEqual(['github-token']);
  });
});

describe('files by name and what is skipped', () => {
  test('reports a key file by its name when nothing is inside it', () => {
    expect(scanFile('root/.ssh/id_ed25519', null)).toEqual([{ rule: 'ssh-key-file', path: 'root/.ssh/id_ed25519', line: 0, snippet: '' }]);
    expect(scanFile('etc/ssh/ssh_host_rsa_key', null).map((h) => h.rule)).toEqual(['ssh-key-file']);
    expect(scanFile('root/.ssh/id_rsa.pub', null)).toEqual([]);
    expect(scanFile('root/.ssh/known_hosts', null)).toEqual([]);
  });

  test('a file with a finding inside is not reported twice', () => {
    const bytes = new TextEncoder().encode(PEM);
    expect(scanFile('root/.ssh/id_rsa', bytes).map((h) => h.rule)).toEqual(['private-key']);
    expect(scanFile('root/.netrc', new TextEncoder().encode('machine h login u password Sup3rS3cret\n')).map((h) => h.rule)).toEqual(['netrc-file']);
    expect(scanFile('app/.env', new TextEncoder().encode('DB_PASSWORD=Sup3rS3cret\n')).map((h) => h.rule)).toEqual(['config-secret']);
    expect(scanFile('app/.env', new TextEncoder().encode('DEBUG=true\n')).map((h) => h.rule)).toEqual(['env-file']);
  });

  test('knows the files that are secret by what they are', () => {
    const named: [string, string][] = [
      ['home/u/.pgpass', 'pgpass-file'], ['home/u/.git-credentials', 'git-credentials-file'], ['home/u/.aws/credentials', 'aws-credentials-file'],
      ['home/u/.kube/config', 'kube-config-file'], ['app/terraform.tfstate', 'terraform-state-file'], ['app/server.p12', 'keystore-file'],
      ['app/certs/store.jks', 'keystore-file'], ['root/.bash_history', 'history-file'], ['root/.mysql_history', 'history-file'], ['app/.env.production', 'env-file'],
    ];
    for (const [path, rule] of named) expect(scanFile(path, null).map((h) => h.rule), path).toEqual([rule]);
    for (const path of ['app/.env.example', 'app/.env.sample', 'app/config.yml', 'app/id_rsa.pub']) expect(scanFile(path, null), path).toEqual([]);
  });

  test('skips what the distribution installs and what package managers keep', () => {
    for (const p of ['usr/share/doc/x/example.conf', 'usr/lib/python3/dist-packages/x/.env', 'var/lib/dpkg/status', 'app/node_modules/x/.env', 'root/.cache/pip/x',
      'usr/local/lib/python3.11/site-packages/x/id_rsa', 'root/.m2/repository/a/b/c.pom', 'usr/bin/script']) {
      expect(isNoise(p), p).toBe(true);
      expect(scanFile(p, new TextEncoder().encode('DB_PASSWORD=Sup3rS3cret\n'))).toEqual([]);
    }
    for (const p of ['app/main.py', 'etc/app.conf', 'root/.m2/settings.xml', 'usr/local/bin/entrypoint.sh', 'opt/app/.env', 'home/u/.ssh/id_rsa']) expect(isNoise(p), p).toBe(false);
  });

  test('reads only text files of a sensible size', () => {
    expect(shouldScanContent('app/config.yml', 200)).toBe(true);
    expect(shouldScanContent('app/config.yml', 4)).toBe(false);
    expect(shouldScanContent('app/dump.sql', 300 << 10)).toBe(false);
    expect(shouldScanContent('app/logo.png', 2000)).toBe(false);
    expect(shouldScanContent('app/lib.so', 2000)).toBe(false);
    expect(shouldScanContent('usr/share/x.conf', 200)).toBe(false);
    const binary = new Uint8Array([...new TextEncoder().encode('DB_PASSWORD=Sup3rS3cret'), 0, 1, 2]);
    expect(scanFile('app/blob.conf', binary)).toEqual([]);
  });

  test('caps the findings of one file', () => {
    const text = Array.from({ length: 200 }, (_, i) => `password${i}=Sup3rS3cret${i}`).join('\n');
    expect(scanText('app/many.properties', text).length).toBeLessThanOrEqual(20);
  });

  test('long lines show only the neighbourhood', () => {
    const [hit] = scanText('app/config.json', `{"padding": "${'x'.repeat(5000)}", "password": "Sup3rS3cret", "more": "${'y'.repeat(5000)}"}`);
    expect(hit.snippet.length).toBeLessThan(120);
    expect(hit.snippet).toContain('"password": "****"');
    expect(hit.snippet.startsWith('...')).toBe(true);
  });

  test('another secret near the first one is masked as well', () => {
    const a = j('gh', 'p_', mixed(36));
    const b = j('gl', 'pat-', mixed(20));
    const hits = scanText('app/notes.txt', `${a} ${b}\n`);
    expect(hits.map((h) => h.rule)).toEqual(['github-token', 'gitlab-token']);
    for (const h of hits) {
      expect(h.snippet).not.toContain(mixed(20));
      expect(h.snippet).toMatch(/^ghp_\*{4} glpat-\*{4}/);
    }
  });

  test('a sample, a test or a doc is recognised from the path', () => {
    for (const p of ['app/test/fixtures/key.pem', 'app/docs/setup.md', 'app/examples/.env', 'app/config.sample.yml', 'app/.env.example', 'etc/ssl/private/ssl-cert-snakeoil.key', 'src/spec/a.json']) {
      expect(isSamplePath(p), p).toBe(true);
    }
    for (const p of ['app/config.yml', 'root/.ssh/id_rsa', 'app/latest/key', 'etc/ssl/private/server.key']) expect(isSamplePath(p), p).toBe(false);
  });
});

describe('environment', () => {
  const steps = (args: string[]) => args.map((a, i) => ({ op: 'ENV', args: a, layer: null, number: i + 1 }));

  test('flags by name, by format and by what the value holds, and counts each step', () => {
    const token = j('gh', 'p_', mixed(36));
    const vars = buildEnvHistory(steps(['DB_PASSWORD=first', 'PATH=/bin', `NOTE=${token}`, 'DB_PASSWORD=second', 'JAVA_OPTS=-Dspring.datasource.password=Sup3rS3cret -Xmx1g', 'DB_PASSWORD_FILE=/run/secrets/db']), [
      'DB_PASSWORD=second', 'PATH=/bin', `NOTE=${token}`, 'JAVA_OPTS=-Dspring.datasource.password=Sup3rS3cret -Xmx1g', 'DB_PASSWORD_FILE=/run/secrets/db',
    ]);
    const found = scanEnv(vars);
    expect(found.map((f) => [f.name, f.step, f.rule, f.presence, f.snippet])).toEqual([
      ['DB_PASSWORD', 1, 'env-name', 'replaced', 'DB_PASSWORD=****'],
      ['DB_PASSWORD', 4, 'env-name', 'final', 'DB_PASSWORD=****'],
      ['JAVA_OPTS', 5, 'env-setting', 'final', 'JAVA_OPTS=-Dspring.datasource.password=**** -Xmx1g'],
      ['NOTE', 3, 'github-token', 'final', 'NOTE=ghp_****'],
    ]);
    expect(found.every((f) => f.source === 'env' && f.severity !== 'low')).toBe(true);
    // A setting inside a variable is not called a configuration file's.
    expect(found.find((f) => f.name === 'JAVA_OPTS')?.title).toBe('Password or secret in an environment variable');
    expect(JSON.stringify(found)).not.toContain('Sup3rS3cret');
    expect(JSON.stringify(found)).not.toContain('first');
  });

  test('a secret that comes with the base image has no step', () => {
    const found = scanEnv(buildEnvHistory([], ['API_TOKEN=abcdef123456', 'LANG=C.UTF-8']));
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ name: 'API_TOKEN', step: null, presence: 'final', source: 'env' });
  });

  test('says nothing about an empty value', () => {
    expect(scanEnv(buildEnvHistory(steps(['DB_PASSWORD=']), ['DB_PASSWORD=']))).toEqual([]);
  });
});

describe('build history', () => {
  const manifest: Manifest = { layers: [0, 1, 2, 3].map((i) => ({ mediaType: 'x', digest: `sha256:${i}`, size: 1000 })) };
  const build = (history: HistoryEntry[]) => {
    const config: ImageConfig = { history };
    return scanHistory(history, buildSteps(manifest, config));
  };

  test('finds secrets given to a step as build arguments, with the step and layer', () => {
    const found = build([
      { created_by: 'RUN /bin/sh -c apt-get update # buildkit' },
      { created_by: 'ARG NPM_TOKEN', empty_layer: true },
      { created_by: 'RUN |2 NPM_TOKEN=Sup3rS3cret APP_VERSION=1.2.3 /bin/sh -c npm ci # buildkit' },
      { created_by: '|1 DB_PASSWORD=Sup3rS3cret /bin/sh -c ./configure' },
    ]);
    expect(found.map((f) => [f.step, f.layer, f.rule, f.snippet])).toEqual([
      [3, 1, 'build-arg', 'NPM_TOKEN=****'],
      [4, 2, 'build-arg', 'DB_PASSWORD=****'],
    ]);
    expect(JSON.stringify(found)).not.toContain('Sup3rS3cret');
  });

  test('finds the default of an ARG instruction', () => {
    const found = build([{ created_by: '/bin/sh -c #(nop)  ARG DB_PASSWORD=Sup3rS3cret', empty_layer: true }, { created_by: 'ARG PORT=8080', empty_layer: true }]);
    expect(found.map((f) => [f.step, f.layer, f.rule])).toEqual([[1, null, 'build-arg']]);
  });

  test('finds secrets typed in a command', () => {
    const token = j('gh', 'p_', mixed(36));
    const found = build([
      { created_by: `RUN /bin/sh -c git clone https://oauth2:${token}@github.com/acme/app.git # buildkit` },
      { created_by: 'RUN /bin/sh -c curl -u admin:Sup3rS3cret https://repo/app.jar -o app.jar # buildkit' },
      { created_by: "RUN /bin/sh -c echo 'app:Sup3rS3cret' | chpasswd # buildkit" },
      { created_by: 'RUN /bin/sh -c ./login --password=Sup3rS3cret --user app # buildkit' },
      { created_by: 'RUN /bin/sh -c export API_TOKEN=Sup3rS3cret && ./deploy # buildkit' },
      { created_by: 'RUN /bin/sh -c sshpass -p Sup3rS3cret ssh app@host # buildkit' },
    ]);
    expect(found.map((f) => [f.step, f.rule])).toEqual([
      [1, 'github-token'], [2, 'cli-user'], [3, 'chpasswd'], [4, 'cli-secret'], [5, 'config-secret'], [6, 'sshpass'],
    ]);
    expect(JSON.stringify(found)).not.toContain('Sup3rS3cret');
    expect(found[1].snippet).toContain('-u admin:****');
    expect(found[3].snippet).toContain('--password=****');
  });

  test('leaves ENV to the environment scan, and quiet commands alone', () => {
    expect(build([
      { created_by: 'ENV DB_PASSWORD=Sup3rS3cret', empty_layer: true },
      { created_by: 'RUN /bin/sh -c apt-get install -y curl --no-install-recommends # buildkit' },
      { created_by: 'RUN /bin/sh -c curl -u "$USER:$PASS" https://x --password "$PW" # buildkit' },
      { created_by: 'COPY . /app # buildkit' },
      { created_by: '' },
    ])).toEqual([]);
  });
});

describe('instructions shown with their secrets masked', () => {
  test('masks what the scan finds and leaves the rest', () => {
    const token = j('gh', 'p_', mixed(36));
    expect(maskInstruction('RUN', 'curl -u admin:Sup3rS3cret https://repo/app.jar -o app.jar')).toBe('curl -u admin:**** https://repo/app.jar -o app.jar');
    expect(maskInstruction('RUN', `git clone https://x:${token}@github.com/acme/app.git && make`)).toBe('git clone https://x:ghp_****@github.com/acme/app.git && make');
    expect(maskInstruction('RUN', 'apt-get update && apt-get install -y curl')).toBe('apt-get update && apt-get install -y curl');
    expect(maskInstruction('ENV', 'DB_PASSWORD=hunter22 PATH=/bin')).toBe('DB_PASSWORD=**** PATH=/bin');
    expect(maskInstruction('ENV', 'JAVA_OPTS="-Dspring.datasource.password=Sup3rS3cret -Xmx1g" LANG=C')).toBe('JAVA_OPTS=**** LANG=C');
    expect(maskInstruction('ENV', 'LANG=C.UTF-8')).toBe('LANG=C.UTF-8');
    expect(maskInstruction('ARG', 'NPM_TOKEN')).toBe('NPM_TOKEN');
    expect(maskInstruction('ARG', 'API_TOKEN=Sup3rS3cret')).toBe('API_TOKEN=****');
  });
});

describe('findings of the files', () => {
  const entry = (path: string): TarEntry => ({ path, type: 'file', size: 1, mode: 0o644, mtime: 0, uid: 0, gid: 0, uname: '', gname: '', link: '' });
  const hit = (path: string, rule = 'config-secret', line = 1) => ({ rule, path, line, snippet: 'x=****' });

  test('a later layer that deletes or rewrites a file does not take the secret out of the image', () => {
    const layers = [
      { entries: [entry('app/a.env'), entry('app/b.env'), entry('app/c.env')], secrets: [hit('app/a.env'), hit('app/b.env'), hit('app/c.env')] },
      { entries: [{ ...entry('app/.wh.a.env'), size: 0 }, entry('app/b.env')], secrets: [] },
    ];
    const tree = createTree();
    layers.forEach((l, i) => applyLayer(tree, l.entries, i));
    const found = withPresence(fileFindings(layers), tree);
    expect(found.map((f) => [f.path, f.layer, f.presence])).toEqual([['app/a.env', 0, 'deleted'], ['app/b.env', 0, 'replaced'], ['app/c.env', 0, 'final']]);
  });

  test('turns the severity of a sample down', () => {
    const [real, sample] = fileFindings([{ secrets: [hit('app/.ssh/id_rsa', 'private-key'), hit('app/test/key.pem', 'private-key')] }]);
    expect([real.severity, real.sample, real.title]).toEqual(['critical', false, 'Private key']);
    expect([sample.severity, sample.sample]).toEqual(['low', true]);
  });

  test('sorts by severity, then environment, history and files, and counts', () => {
    const f = (source: Finding['source'], severity: Finding['severity'], step: number | null = null): Finding => ({
      key: `${source}${severity}${step}`, source, rule: 'x', title: 'x', severity, snippet: '', name: null, step, layer: null, path: null, line: 0, presence: null, sample: false,
    });
    const list = [f('file', 'high'), f('env', 'medium'), f('history', 'high', 2), f('env', 'high', 5), f('env', 'critical'), f('file', 'low'), f('env', 'high', 1)];
    expect(sortFindings(list).map((x) => [x.source, x.severity, x.step])).toEqual([
      ['env', 'critical', null], ['env', 'high', 1], ['env', 'high', 5], ['history', 'high', 2], ['file', 'high', null], ['env', 'medium', null], ['file', 'low', null],
    ]);
    expect(countBySeverity(list)).toEqual({ critical: 1, high: 4, medium: 1, low: 1 });
  });

  test('every rule has a title', () => {
    for (const rule of ['private-key', 'config-secret', 'env-name', 'build-arg', 'cli-user', 'env-file', 'ssh-key-file', 'url-credentials']) {
      expect(ruleTitle(rule)).not.toBe(rule);
    }
    expect(ruleTitle('unknown-rule')).toBe('unknown-rule');
  });
});
