import { describe, expect, it } from 'vitest';
import { classifyFile, diffNames, envReferences, startPaths, wantsHash } from '../src/lib/relevance';

const EXEC = 0o755;
const PLAIN = 0o644;
const kind = (path: string, mode = PLAIN, size = 1000, entries?: ReadonlySet<string>) => classifyFile(path, mode, size, entries);

describe('classifyFile', () => {
  it('knows the entrypoint by name, by directory and by what the image starts', () => {
    expect(kind('usr/local/bin/docker-entrypoint.sh', EXEC)).toBe('entrypoint');
    expect(kind('entrypoint.sh', EXEC)).toBe('entrypoint');
    expect(kind('docker-entrypoint', EXEC)).toBe('entrypoint');
    expect(kind('docker-entrypoint.d/10-listen-on-ipv6-by-default.sh', EXEC)).toBe('entrypoint');
    expect(kind('docker-entrypoint-initdb.d/init.sql')).toBe('entrypoint');
    expect(kind('app/launcher', EXEC, 500, new Set(['app/launcher']))).toBe('entrypoint');
  });

  it('knows scripts by extension, and the executables an image adds', () => {
    expect(kind('opt/tool/bin/setup.sh')).toBe('script');
    expect(kind('usr/local/bin/wait-for-it', EXEC)).toBe('script');
    expect(kind('usr/local/bin/notes')).toBeNull();
    expect(kind('run.sh', EXEC)).toBe('script');
  });

  it('ignores what the distribution ships and what packages carry', () => {
    expect(kind('usr/bin/pydoc', EXEC)).toBeNull();
    expect(kind('usr/lib/python3/dist-packages/x/setup.sh')).toBeNull();
    expect(kind('app/node_modules/pkg/install.sh', EXEC)).toBeNull();
    expect(kind('usr/share/doc/foo/example.conf')).toBeNull();
    expect(kind('usr/lib/x86_64-linux-gnu/libc.so.6', EXEC)).toBeNull();
    expect(kind('usr/share/bash-completion/completions/foo', PLAIN)).toBeNull();
  });

  it('keeps a startup script of the distribution only when it is called like one', () => {
    expect(kind('usr/bin/start.sh', EXEC)).toBe('script');
    expect(kind('usr/bin/gettext.sh', EXEC)).toBeNull();
  });

  it('knows configuration in /etc and by extension, but not the usual noise', () => {
    expect(kind('etc/mysql/my.cnf')).toBe('config');
    expect(kind('etc/nginx/conf.d/default.conf')).toBe('config');
    expect(kind('etc/profile.d/lang.sh')).toBe('script');
    expect(kind('etc/redis/redis')).toBe('config');
    expect(kind('opt/app/application.yml')).toBe('config');
    expect(kind('opt/app/.env')).toBe('config');
    expect(kind('opt/app/.env.production')).toBe('config');
    expect(kind('opt/app/settings.toml')).toBe('config');
    for (const noise of ['etc/passwd', 'etc/passwd-', 'etc/shadow', 'etc/hosts', 'etc/os-release', 'etc/ssl/certs/ca-certificates.crt', 'etc/apt/sources.list', 'etc/alternatives/java', 'etc/ld.so.cache', 'etc/nsswitch.conf', 'etc/ssl/openssl.cnf']) {
      expect(kind(noise)).toBeNull();
    }
  });

  it('takes JSON and XML only where they are settings', () => {
    expect(kind('usr/local/tomcat/conf/server.xml')).toBe('config');
    expect(kind('app/appsettings.Production.json')).toBe('config');
    expect(kind('app/config/limits.json')).toBe('config');
    expect(kind('app/data/countries.json')).toBeNull();
    expect(kind('app/package.json')).toBeNull();
    expect(kind('app/package-lock.json')).toBeNull();
    expect(kind('app/tsconfig.build.json')).toBeNull();
  });

  it('leaves out samples, big files and binaries', () => {
    expect(kind('etc/app/app.conf.example')).toBeNull();
    expect(kind('opt/app/examples/run.sh', EXEC)).toBeNull();
    expect(kind('etc/app/big.conf', PLAIN, 300 << 10)).toBeNull();
    expect(kind('usr/local/bin/app', EXEC, 300 << 10, new Set(['usr/local/bin/app']))).toBeNull();
    expect(kind('etc/app/logo.png')).toBeNull();
  });
});

describe('wantsHash', () => {
  it('hashes what may be compared and small executables, not the rest', () => {
    expect(wantsHash('etc/app/app.conf', PLAIN, 100)).toBe(true);
    expect(wantsHash('app/launcher', EXEC, 100)).toBe(true);
    expect(wantsHash('app/readme.txt', PLAIN, 100)).toBe(false);
    expect(wantsHash('usr/bin/pydoc', EXEC, 100)).toBe(false);
    expect(wantsHash('etc/app/empty.conf', PLAIN, 0)).toBe(false);
    expect(wantsHash('etc/app/big.conf', PLAIN, 1 << 20)).toBe(false);
    expect(wantsHash('opt/app/node_modules/x/run.sh', EXEC, 100)).toBe(false);
  });
});

describe('startPaths', () => {
  it('reads the entrypoint, the command and the shell form', () => {
    const paths = startPaths({
      WorkingDir: '/srv/app',
      Entrypoint: ['/usr/local/bin/docker-entrypoint.sh'],
      Cmd: ['/bin/sh', '-c', 'exec ./bin/start --port=80 && tail -f /var/log/app.log'],
    });
    expect(paths.has('usr/local/bin/docker-entrypoint.sh')).toBe(true);
    expect(paths.has('srv/app/bin/start')).toBe(true);
    expect(paths.has('var/log/app.log')).toBe(true);
    expect(paths.has('bin/sh')).toBe(true);
  });

  it('looks for a bare name in the usual directories and the working directory', () => {
    const paths = startPaths({ WorkingDir: '/app', Cmd: ['docker-entrypoint.sh', 'mysqld'] });
    expect(paths.has('app/docker-entrypoint.sh')).toBe(true);
    expect(paths.has('usr/local/bin/docker-entrypoint.sh')).toBe(true);
    expect(paths.has('usr/sbin/mysqld')).toBe(true);
  });

  it('skips options, assignments and expansions, and copes with no config', () => {
    const paths = startPaths({ Cmd: ['--flag', 'A=b', '$HOME/x', '${X}/y'] });
    expect([...paths]).toEqual([]);
    expect(startPaths(undefined).size).toBe(0);
  });

  it('resolves .. and a relative path against the working directory', () => {
    expect(startPaths({ WorkingDir: '/app/sub', Cmd: ['../run.sh'] }).has('app/run.sh')).toBe(true);
  });
});

describe('envReferences', () => {
  it('finds the variables of a shell script, quoted names included', () => {
    const script = `
      #!/bin/bash
      file_env 'MYSQL_USER'
      file_env "MYSQL_ROOT_PASSWORD" 'default'
      if [ -n "$MYSQL_DATABASE" ]; then echo "\${MYSQL_PASSWORD_FILE:-none}"; fi
      cd "$PWD" && echo $HOME $path $1
    `;
    expect(envReferences(script)).toEqual(['MYSQL_DATABASE', 'MYSQL_PASSWORD_FILE', 'MYSQL_ROOT_PASSWORD', 'MYSQL_USER']);
  });

  it('finds the variables other languages read', () => {
    const code = `
      const a = process.env.API_URL; const b = process.env['DB_HOST'];
      os.environ.get("PY_SETTING"); os.environ["PY_OTHER"]; os.getenv('PY_THIRD');
      System.getenv("JAVA_ONE"); ENV['RUBY_ONE']; ENV.fetch("RUBY_TWO");
      getenv("C_ONE"); Environment.GetEnvironmentVariable("DOTNET_ONE");
    `;
    expect(envReferences(code)).toEqual(['API_URL', 'C_ONE', 'DB_HOST', 'DOTNET_ONE', 'JAVA_ONE', 'PY_OTHER', 'PY_SETTING', 'PY_THIRD', 'RUBY_ONE', 'RUBY_TWO']);
  });

  it('leaves out the variables of the shell and the system', () => {
    expect(envReferences('echo $IFS $PATH $BASH_SOURCE ${RANDOM} $UID $LINENO')).toEqual([]);
  });

  it('caps what one file can report', () => {
    const many = Array.from({ length: 2000 }, (_, i) => `$VAR_${i}`).join(' ');
    expect(envReferences(many).length).toBe(500);
  });
});

describe('diffNames', () => {
  it('says what came and what went', () => {
    expect(diffNames(['A', 'B'], ['B', 'C'])).toEqual({ added: ['C'], removed: ['A'] });
  });
});
