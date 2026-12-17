// Which language a text file is written in, from what the file says about
// itself: its name, its extension, or its first lines (a shebang, an XML
// declaration, an editor modeline). Nothing is guessed from the content of the
// body: a wrong guess paints a file in the wrong colours, and no colour is
// better than a misleading one.

export type LanguageId =
  | 'bash' | 'c' | 'cmake' | 'cpp' | 'csharp' | 'css' | 'diff' | 'dockerfile' | 'go' | 'groovy'
  | 'ini' | 'java' | 'javascript' | 'json' | 'kotlin' | 'less' | 'lua' | 'makefile' | 'markdown'
  | 'nginx' | 'perl' | 'php' | 'powershell' | 'properties' | 'protobuf' | 'python' | 'ruby'
  | 'rust' | 'scss' | 'sql' | 'swift' | 'typescript' | 'xml' | 'yaml';

export const LANGUAGE_NAMES: Record<LanguageId, string> = {
  bash: 'Shell', c: 'C', cmake: 'CMake', cpp: 'C++', csharp: 'C#', css: 'CSS', diff: 'Diff',
  dockerfile: 'Dockerfile', go: 'Go', groovy: 'Groovy', ini: 'INI', java: 'Java', javascript: 'JavaScript',
  json: 'JSON', kotlin: 'Kotlin', less: 'Less', lua: 'Lua', makefile: 'Makefile', markdown: 'Markdown',
  nginx: 'Nginx', perl: 'Perl', php: 'PHP', powershell: 'PowerShell', properties: 'Properties',
  protobuf: 'Protocol Buffers', python: 'Python', ruby: 'Ruby', rust: 'Rust', scss: 'SCSS', sql: 'SQL',
  swift: 'Swift', typescript: 'TypeScript', xml: 'XML', yaml: 'YAML',
};

// Whole file names, lower case. Most of them have no extension.
const BY_NAME: Record<string, LanguageId> = {
  dockerfile: 'dockerfile', containerfile: 'dockerfile',
  makefile: 'makefile', gnumakefile: 'makefile',
  'cmakelists.txt': 'cmake',
  'nginx.conf': 'nginx', 'mime.types': 'nginx',
  gemfile: 'ruby', rakefile: 'ruby', podfile: 'ruby', vagrantfile: 'ruby', brewfile: 'ruby', guardfile: 'ruby',
  jenkinsfile: 'groovy',
  '.bashrc': 'bash', '.bash_profile': 'bash', '.bash_logout': 'bash', '.bash_aliases': 'bash', '.profile': 'bash',
  '.zshrc': 'bash', '.zshenv': 'bash', '.zprofile': 'bash', '.kshrc': 'bash', bashrc: 'bash', profile: 'bash', '.env': 'bash',
  '.gitconfig': 'ini', '.editorconfig': 'ini', '.npmrc': 'ini', '.pylintrc': 'ini', 'pip.conf': 'ini', 'my.cnf': 'ini',
  'php.ini': 'ini', 'pytest.ini': 'ini', 'tox.ini': 'ini', 'setup.cfg': 'ini', 'supervisord.conf': 'ini',
  '.babelrc': 'json', '.eslintrc': 'json', '.prettierrc': 'json', 'composer.lock': 'json', '.jshintrc': 'json',
  'pipfile': 'ini', 'cargo.lock': 'ini', 'poetry.lock': 'ini',
};

const BY_EXTENSION: Record<string, LanguageId> = {
  sh: 'bash', bash: 'bash', zsh: 'bash', ksh: 'bash', ash: 'bash', dash: 'bash', command: 'bash', env: 'bash',
  c: 'c', h: 'c',
  cc: 'cpp', cpp: 'cpp', cxx: 'cpp', hh: 'cpp', hpp: 'cpp', hxx: 'cpp', ino: 'cpp', tpp: 'cpp',
  cs: 'csharp', csx: 'csharp',
  cmake: 'cmake',
  css: 'css', scss: 'scss', sass: 'scss', less: 'less',
  diff: 'diff', patch: 'diff',
  dockerfile: 'dockerfile', containerfile: 'dockerfile',
  go: 'go',
  gradle: 'groovy', groovy: 'groovy', gvy: 'groovy', jenkinsfile: 'groovy',
  ini: 'ini', cfg: 'ini', conf: 'ini', toml: 'ini', service: 'ini', socket: 'ini', timer: 'ini', mount: 'ini',
  target: 'ini', desktop: 'ini', repo: 'ini', cnf: 'ini', editorconfig: 'ini',
  java: 'java',
  js: 'javascript', mjs: 'javascript', cjs: 'javascript', jsx: 'javascript', es6: 'javascript',
  json: 'json', jsonc: 'json', json5: 'json', map: 'json', webmanifest: 'json', ipynb: 'json', geojson: 'json',
  kt: 'kotlin', kts: 'kotlin',
  lua: 'lua',
  mk: 'makefile', mak: 'makefile',
  md: 'markdown', markdown: 'markdown', mdown: 'markdown',
  pl: 'perl', pm: 'perl', t: 'perl', pod: 'perl',
  php: 'php', phtml: 'php', php5: 'php', php7: 'php',
  ps1: 'powershell', psm1: 'powershell', psd1: 'powershell',
  properties: 'properties',
  proto: 'protobuf',
  py: 'python', pyi: 'python', pyw: 'python', pyx: 'python', gyp: 'python', gypi: 'python', bzl: 'python', star: 'python',
  rb: 'ruby', rake: 'ruby', gemspec: 'ruby', ru: 'ruby', erb: 'xml',
  rs: 'rust',
  sql: 'sql', ddl: 'sql',
  swift: 'swift',
  ts: 'typescript', tsx: 'typescript', mts: 'typescript', cts: 'typescript',
  xml: 'xml', html: 'xml', htm: 'xml', xhtml: 'xml', svg: 'xml', xsl: 'xml', xslt: 'xml', xsd: 'xml', wsdl: 'xml',
  plist: 'xml', pom: 'xml', csproj: 'xml', vbproj: 'xml', fsproj: 'xml', props: 'xml', targets: 'xml', nuspec: 'xml',
  vue: 'xml', rss: 'xml', atom: 'xml', xaml: 'xml', config: 'xml', resx: 'xml', jsp: 'xml',
  yaml: 'yaml', yml: 'yaml',
};

// A copy of a file keeps its type: `nginx.conf.default`, `app.json.example`.
const COPY_SUFFIXES = new Set(['sample', 'example', 'default', 'dist', 'orig', 'bak', 'backup', 'template', 'in', 'new', 'old', 'save']);

// Interpreters, by the name the shebang gives (version digits removed).
const BY_INTERPRETER: Record<string, LanguageId> = {
  sh: 'bash', bash: 'bash', dash: 'bash', ash: 'bash', zsh: 'bash', ksh: 'bash', mksh: 'bash', busybox: 'bash',
  python: 'python', python2: 'python', python3: 'python', pypy: 'python', pypy3: 'python',
  node: 'javascript', nodejs: 'javascript', deno: 'javascript', bun: 'javascript',
  perl: 'perl', ruby: 'ruby', php: 'php', lua: 'lua', luajit: 'lua', pwsh: 'powershell', powershell: 'powershell',
  tsx: 'typescript', 'ts-node': 'typescript',
  groovy: 'groovy', kotlin: 'kotlin',
};

const basename = (path: string): string => path.slice(path.lastIndexOf('/') + 1);

// The language a `#!` line names, or null. `#!/usr/bin/env -S python3 -u` and
// `#!/usr/bin/env FOO=1 node` both name the program after the options and the
// variables.
export function shebangLanguage(firstLine: string): LanguageId | null {
  if (!firstLine.startsWith('#!')) return null;
  const words = firstLine.slice(2).trim().split(/\s+/);
  let program = words[0] ?? '';
  const named = (path: string) => basename(path).toLowerCase();
  if (named(program) === 'env') {
    const rest = words.slice(1).filter((word) => !word.startsWith('-') && !word.includes('='));
    program = rest[0] ?? '';
  }
  const name = named(program);
  return BY_INTERPRETER[name] ?? BY_INTERPRETER[name.replace(/[0-9.]+$/, '')] ?? null;
}

// `-*- mode: python -*-` (Emacs) and `vim: set ft=yaml:` (Vim) on the first
// lines of a file.
const MODES: Record<string, LanguageId> = {
  python: 'python', sh: 'bash', shell: 'bash', 'shell-script': 'bash', bash: 'bash', yaml: 'yaml', json: 'json',
  ruby: 'ruby', perl: 'perl', lua: 'lua', c: 'c', 'c++': 'cpp', cpp: 'cpp', java: 'java', javascript: 'javascript',
  js: 'javascript', xml: 'xml', html: 'xml', nginx: 'nginx', conf: 'ini', dockerfile: 'dockerfile', make: 'makefile',
  makefile: 'makefile', sql: 'sql', php: 'php', markdown: 'markdown', css: 'css', ini: 'ini', toml: 'ini',
};

export function modelineLanguage(lines: readonly string[]): LanguageId | null {
  for (const line of lines.slice(0, 5)) {
    const emacs = /-\*-.*?\bmode:\s*([\w+-]+)/i.exec(line) ?? /-\*-\s*([\w+-]+)\s*-\*-/i.exec(line);
    const vim = /\bvim?:.*?\b(?:ft|filetype)=([\w+-]+)/i.exec(line);
    const found = (emacs ?? vim)?.[1]?.toLowerCase();
    if (found && MODES[found]) return MODES[found];
  }
  return null;
}

function headerLanguage(text: string): LanguageId | null {
  const head = text.slice(0, 512);
  const lines = head.split('\n');
  const first = lines[0].replace(/^\uFEFF/, '').trimEnd();
  const shebang = shebangLanguage(first);
  if (shebang) return shebang;
  if (/^<\?xml[\s?]/i.test(first)) return 'xml';
  if (/^<\?php\b/i.test(first)) return 'php';
  if (/^<!doctype\s+html\b/i.test(first) || /^<html[\s>]/i.test(first)) return 'xml';
  if (/^diff --git |^--- .+\n\+\+\+ /.test(head)) return 'diff';
  return modelineLanguage(lines);
}

// The language of the file at `path` with this `text`, or null when the file
// does not say.
export function detectLanguage(path: string, text: string): LanguageId | null {
  let name = basename(path).toLowerCase();
  const known = BY_NAME[name];
  if (known) return known;
  // `Dockerfile.dev`, `Dockerfile.alpine`, `.env.production`.
  if (/^(docker|container)file\./.test(name)) return 'dockerfile';
  if (/^\.env\./.test(name)) return 'bash';
  // The `.conf` files of nginx, wherever the image keeps them.
  if (name.endsWith('.conf') && /(^|\/)nginx\//.test(path)) return 'nginx';
  for (;;) {
    const dot = name.lastIndexOf('.');
    if (dot <= 0) break;
    const extension = name.slice(dot + 1);
    if (!COPY_SUFFIXES.has(extension)) {
      const byExtension = BY_EXTENSION[extension];
      if (byExtension) return byExtension;
      break;
    }
    name = name.slice(0, dot);
    const again = BY_NAME[name];
    if (again) return again;
  }
  return headerLanguage(text);
}
