import { describe, expect, test } from 'vitest';
import { buildEnvHistory, envAt, expandValue, listDelta, looksSecret, parseEnvArgs } from '../src/lib/env';
import type { Step } from '../src/lib/image';

const step = (number: number, op: string, args: string): Step => ({ op, args, layer: null, number });

describe('reading ENV instructions', () => {
  test('reads pairs, quotes and escapes', () => {
    expect(parseEnvArgs('A=1 B="two words" C=\'x y\' D=a\\ b E=')).toEqual([
      { name: 'A', value: '1' }, { name: 'B', value: 'two words' }, { name: 'C', value: 'x y' }, { name: 'D', value: 'a b' }, { name: 'E', value: '' },
    ]);
    expect(parseEnvArgs('PATH=/usr/local/bin:/usr/bin LANG=C.UTF-8')).toEqual([{ name: 'PATH', value: '/usr/local/bin:/usr/bin' }, { name: 'LANG', value: 'C.UTF-8' }]);
    expect(parseEnvArgs('A="x"y')).toEqual([{ name: 'A', value: 'xy' }]);
  });

  test('reads the old form and instructions split over lines', () => {
    expect(parseEnvArgs('GREETING hello there')).toEqual([{ name: 'GREETING', value: 'hello there' }]);
    expect(parseEnvArgs('GREETING "hello there"')).toEqual([{ name: 'GREETING', value: 'hello there' }]);
    expect(parseEnvArgs('A=1 \\\n    B=2')).toEqual([{ name: 'A', value: '1' }, { name: 'B', value: '2' }]);
    expect(parseEnvArgs('')).toEqual([]);
  });

  test('keeps the words an old builder left unquoted with the value they belong to', () => {
    expect(parseEnvArgs('MOTD=hello big world USER=app')).toEqual([{ name: 'MOTD', value: 'hello big world' }, { name: 'USER', value: 'app' }]);
  });

  test('expands what is set and leaves the rest as written', () => {
    const env = new Map([['PATH', '/bin'], ['EMPTY', '']]);
    expect(expandValue('/opt/bin:$PATH', env)).toBe('/opt/bin:/bin');
    expect(expandValue('${PATH}:/x', env)).toBe('/bin:/x');
    expect(expandValue('$VERSION', env)).toBe('$VERSION');
    expect(expandValue('${NOPE:-fallback}', env)).toBe('fallback');
    expect(expandValue('${EMPTY:-fallback} ${EMPTY-kept}|', env)).toBe('fallback |');
    expect(expandValue('${PATH:+set}${NOPE:+unset}', env)).toBe('set');
    expect(parseEnvArgs('A=\\$HOME B=\'$HOME\'').map((p) => expandValue(p.value, new Map([['HOME', '/root']])))).toEqual(['$HOME', '$HOME']);
  });
});

describe('following variables through the steps', () => {
  const steps = [
    step(1, 'ADD', 'rootfs.tar /'),
    step(2, 'ENV', 'PATH=/usr/local/bin:/usr/bin'),
    step(3, 'ENV', 'LANG=C.UTF-8 VERSION=1.0'),
    step(4, 'RUN', 'make'),
    step(5, 'ENV', 'PATH=/opt/app/bin:$PATH'),
    step(6, 'ENV', 'VERSION=2.0 NAME=$VERSION'),
    step(7, 'ENV', 'LANG=C.UTF-8'),
    step(8, 'ENV', 'API_TOKEN=abc'),
  ];
  const config = ['PATH=/opt/app/bin:/usr/local/bin:/usr/bin', 'LANG=C.UTF-8', 'VERSION=2.0', 'NAME=1.0', 'API_TOKEN=abc', 'HOSTNAME_DEFAULT=box'];
  const vars = buildEnvHistory(steps, config);
  const byName = Object.fromEntries(vars.map((v) => [v.name, v]));

  test('lists every variable of the config, sorted', () => {
    expect(vars.map((v) => v.name)).toEqual(['API_TOKEN', 'HOSTNAME_DEFAULT', 'LANG', 'NAME', 'PATH', 'VERSION']);
  });

  test('records each step that changes a variable, with the value expanded', () => {
    expect(byName.PATH.events.map((e) => [e.step, e.kind, e.value])).toEqual([
      [2, 'added', '/usr/local/bin:/usr/bin'],
      [5, 'modified', '/opt/app/bin:/usr/local/bin:/usr/bin'],
    ]);
    // Same value set again is not a change. NAME sees VERSION as it was before step 6.
    expect(byName.LANG.events).toHaveLength(1);
    expect(byName.NAME.events.map((e) => e.value)).toEqual(['1.0']);
    expect(byName.VERSION.events.map((e) => [e.step, e.value])).toEqual([[3, '1.0'], [6, '2.0']]);
  });

  test('a variable without an ENV step comes from the base or the builder', () => {
    expect(byName.HOSTNAME_DEFAULT.events).toEqual([{ step: null, op: '', args: '', value: 'box', kind: 'added' }]);
  });

  test('the config decides the final value', () => {
    const overridden = buildEnvHistory([step(1, 'ENV', 'VERSION=$BUILD_ARG')], ['VERSION=3.4']);
    expect(overridden[0].value).toBe('3.4');
    expect(overridden[0].events[0].value).toBe('3.4');
  });

  test('drops what reading the history invented', () => {
    expect(buildEnvHistory([step(1, 'ENV', 'A=1 B')], ['A=1']).map((v) => v.name)).toEqual(['A']);
    // Without a config to compare to, the history is all there is.
    expect(buildEnvHistory([step(1, 'ENV', 'A=1')], undefined).map((v) => v.name)).toEqual(['A']);
    expect(buildEnvHistory([], null)).toEqual([]);
  });

  test('gives the environment after any step', () => {
    const at = (n: number | null) => Object.fromEntries(envAt(vars, n).map((v) => [v.name, `${v.value}@${v.step}x${v.changes}`]));
    expect(Object.keys(at(1))).toEqual(['HOSTNAME_DEFAULT']);
    expect(at(2).PATH).toBe('/usr/local/bin:/usr/bin@2x1');
    expect(at(4).VERSION).toBe('1.0@3x1');
    expect(at(null).VERSION).toBe('2.0@6x2');
    expect(at(null).PATH).toBe('/opt/app/bin:/usr/local/bin:/usr/bin@5x2');
  });
});

test('shows what a change added to a list', () => {
  expect(listDelta('/usr/bin:/bin', '/opt/bin:/usr/bin:/bin')).toEqual({ added: ['/opt/bin'], removed: [] });
  expect(listDelta('/usr/bin:/bin', '/usr/bin:/sbin')).toEqual({ added: ['/sbin'], removed: ['/bin'] });
  expect(listDelta('a', 'b')).toBeNull();
  expect(listDelta('/a:/b', '/a:/b')).toBeNull();
  // A colon inside a value is not a list: JVM options, a URL, host:port.
  expect(listDelta('-Dx=/conf/app', '-Dx=/conf/app -XX:-UseBASE64Intrinsics')).toBeNull();
  expect(listDelta('http://a:80', 'http://b:80')).toBeNull();
  expect(listDelta('db:5432', 'db:5433')).toBeNull();
});

test('flags names that usually hold a credential', () => {
  for (const name of ['API_KEY', 'APIKEY', 'DB_PASSWORD', 'GITHUB_TOKEN', 'secret', 'AWS_ACCESS_KEY_ID', 'PRIVATE_KEY', 'DB_PASS', 'SMTP_PASS', 'JWT_SIGNING_KEY', 'MASTER_KEY', 'SECRET_KEY_BASE', 'CLIENT_SECRET_ID']) expect(looksSecret(name), name).toBe(true);
  for (const name of ['PATH', 'KEYBOARD', 'TOKENIZER_MODE', 'PYTHON_VERSION', 'SECRETARY', 'DOCKER_CREDENTIAL_GCR_CONFIG', 'DB_PASSWORD_FILE', 'VAULT_TOKEN_PATH',
    'PASSWORD_MIN_LENGTH', 'TOKEN_TTL', 'TOKEN_TYPE', 'SECRET_NAME', 'PASSWORD_ENCODER', 'MAX_PASSWORD_ATTEMPTS', 'PASSWORD_POLICY', 'COMPASS', 'BYPASS_CACHE']) expect(looksSecret(name), name).toBe(false);
  expect(looksSecret('DB_PASSWORD', '')).toBe(false);
});
