import { describe, expect, test } from 'vitest';
import { detectLanguage, modelineLanguage, shebangLanguage } from '../src/lib/language';

describe('language of a file', () => {
  test('by extension, whatever the case', () => {
    expect(detectLanguage('app/main.py', '')).toBe('python');
    expect(detectLanguage('app/Main.PY', '')).toBe('python');
    expect(detectLanguage('src/index.tsx', '')).toBe('typescript');
    expect(detectLanguage('usr/lib/x/config.yml', '')).toBe('yaml');
    expect(detectLanguage('etc/docker/daemon.json', '')).toBe('json');
    expect(detectLanguage('usr/share/doc/x/README.md', '')).toBe('markdown');
    expect(detectLanguage('etc/systemd/system/app.service', '')).toBe('ini');
    expect(detectLanguage('app/pom.xml', '')).toBe('xml');
  });

  test('by the name of the file', () => {
    expect(detectLanguage('Dockerfile', '')).toBe('dockerfile');
    expect(detectLanguage('build/Dockerfile.alpine', '')).toBe('dockerfile');
    expect(detectLanguage('app/Makefile', '')).toBe('makefile');
    expect(detectLanguage('home/app/.bashrc', '')).toBe('bash');
    expect(detectLanguage('app/.env', '')).toBe('bash');
    expect(detectLanguage('app/.env.production', '')).toBe('bash');
    expect(detectLanguage('app/Gemfile', '')).toBe('ruby');
    expect(detectLanguage('etc/nginx/nginx.conf', '')).toBe('nginx');
  });

  test('the conf files of nginx wherever they are, the others as settings', () => {
    expect(detectLanguage('etc/nginx/conf.d/default.conf', '')).toBe('nginx');
    expect(detectLanguage('etc/app/app.conf', '')).toBe('ini');
  });

  test('a copy of a file keeps the type of the original', () => {
    expect(detectLanguage('etc/app/config.json.example', '')).toBe('json');
    expect(detectLanguage('etc/nginx/nginx.conf.default', '')).toBe('nginx');
    expect(detectLanguage('usr/bin/run.sh.sample', '')).toBe('bash');
    expect(detectLanguage('app/Makefile.in', '')).toBe('makefile');
  });

  test('by the shebang when the name says nothing', () => {
    expect(detectLanguage('usr/local/bin/entrypoint', '#!/bin/sh\nexec "$@"\n')).toBe('bash');
    expect(detectLanguage('usr/local/bin/tool', '#!/usr/bin/env python3\nprint(1)\n')).toBe('python');
    expect(detectLanguage('usr/local/bin/tool', '#!/usr/bin/python3.11\n')).toBe('python');
    expect(detectLanguage('usr/local/bin/serve', '#!/usr/bin/env node\n')).toBe('javascript');
    expect(detectLanguage('usr/local/bin/x', '#!/usr/bin/perl -w\n')).toBe('perl');
    expect(detectLanguage('usr/local/bin/x', '#!/usr/bin/env -S bash -eu\n')).toBe('bash');
    expect(detectLanguage('usr/local/bin/x', '#!/usr/bin/env FOO=1 ruby\n')).toBe('ruby');
    expect(detectLanguage('usr/local/bin/x', '#!/bin/bash\r\nset -e\r\n')).toBe('bash');
  });

  test('the extension wins over the shebang', () => {
    expect(detectLanguage('app/run.py', '#!/bin/sh\n')).toBe('python');
  });

  test('by the first line', () => {
    expect(detectLanguage('etc/thing', '<?xml version="1.0"?>\n<a/>')).toBe('xml');
    expect(detectLanguage('var/www/index', '<!DOCTYPE html>\n<html>')).toBe('xml');
    expect(detectLanguage('var/www/index', '<?php echo 1;')).toBe('php');
    expect(detectLanguage('tmp/change', 'diff --git a/x b/x\n--- a/x\n+++ b/x\n')).toBe('diff');
  });

  test('by an editor modeline', () => {
    expect(modelineLanguage(['# -*- mode: python -*-'])).toBe('python');
    expect(modelineLanguage(['# -*- yaml -*-'])).toBe('yaml');
    expect(modelineLanguage(['', '# vim: set ft=nginx :'])).toBe('nginx');
    expect(modelineLanguage(['# vim: set ts=4 sw=4:'])).toBeNull();
    expect(detectLanguage('etc/thing', '# -*- mode: ruby -*-\nputs 1\n')).toBe('ruby');
  });

  test('says nothing when the file does not', () => {
    expect(detectLanguage('etc/passwd', 'root:x:0:0:root:/root:/bin/bash\n')).toBeNull();
    expect(detectLanguage('etc/hostname', 'host\n')).toBeNull();
    expect(detectLanguage('usr/share/doc/x/copyright', 'Copyright (c) 2024\n')).toBeNull();
    // Unknown interpreter, unknown extension.
    expect(detectLanguage('usr/bin/x', '#!/usr/bin/gawk -f\n')).toBeNull();
    expect(detectLanguage('app/data.bin2', '')).toBeNull();
    // A body that looks like code is not a reason.
    expect(detectLanguage('app/notes', 'def f():\n  return 1\n')).toBeNull();
  });

  test('reads a shebang line on its own', () => {
    expect(shebangLanguage('#!/usr/bin/env python')).toBe('python');
    expect(shebangLanguage('#! /bin/sh')).toBe('bash');
    expect(shebangLanguage('# not a shebang')).toBeNull();
    expect(shebangLanguage('#!')).toBeNull();
  });
});
