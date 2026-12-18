import { execFileSync, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { outputsOf, releaseOf } from '../scripts/release.mjs'

const script = fileURLToPath(new URL('../scripts/release.mjs', import.meta.url))

describe('releaseOf', () => {
  it('reads a stable version with or without the v', () => {
    for (const text of ['1.2.3', 'v1.2.3', '  v1.2.3\n']) {
      expect(releaseOf(text)).toEqual({
        version: '1.2.3',
        tag: 'v1.2.3',
        major: '1',
        minor: '1.2',
        prerelease: false,
        tags: ['1.2.3', '1.2', '1'],
      })
    }
  })

  it('leaves out the bare major while the major is 0', () => {
    expect(releaseOf('0.2.0').tags).toEqual(['0.2.0', '0.2'])
    expect(releaseOf('v0.0.1').tags).toEqual(['0.0.1', '0.0'])
  })

  it('gives a pre-release only its full version', () => {
    const release = releaseOf('v1.3.0-rc.1')
    expect(release.prerelease).toBe(true)
    expect(release.version).toBe('1.3.0-rc.1')
    expect(release.tag).toBe('v1.3.0-rc.1')
    expect(release.tags).toEqual(['1.3.0-rc.1'])
    expect(releaseOf('0.3.0-beta').tags).toEqual(['0.3.0-beta'])
    expect(releaseOf('2.0.0-alpha.1.x-y').prerelease).toBe(true)
  })

  it('accepts multi digit numbers and a zero in the middle', () => {
    expect(releaseOf('10.20.30').tags).toEqual(['10.20.30', '10.20', '10'])
    expect(releaseOf('1.0.0').tags).toEqual(['1.0.0', '1.0', '1'])
  })

  it.each([
    '',
    '1',
    '1.2',
    '1.2.3.4',
    'latest',
    'main',
    'vv1.2.3',
    'V1.2.3',
    '01.2.3',
    '1.02.3',
    '1.2.03',
    '1.2.3-',
    '1.2.3-01',
    '1.2.3-rc..1',
    '1.2.3+build.5',
    '1.2.3 rc',
    '1.2.3\n4.5.6',
    '-1.2.3',
    '1.2.3-rc.1/../x',
    '1.2.3;rm -rf /',
    '$(whoami)',
    '1.2.3-' + 'a'.repeat(120),
  ])('refuses %j', (text) => {
    expect(() => releaseOf(text)).toThrow(/is not a version/)
  })

  it('refuses what is not text', () => {
    expect(() => releaseOf(undefined)).toThrow(/is not a version/)
    expect(() => releaseOf(null)).toThrow(/is not a version/)
    expect(() => releaseOf(123)).toThrow(/is not a version/)
  })

  it('never puts what was typed into the message as it is', () => {
    let message = ''
    try {
      releaseOf('::error::boom\n%0A$(id)' + 'x'.repeat(100))
    } catch (error) {
      message = (error as Error).message
    }
    expect(message).not.toMatch(/[\n\r:$()%]\w*boom/)
    expect(message).not.toContain('$(')
    expect(message).not.toContain('\n')
    expect(message.length).toBeLessThan(250)
  })
})

describe('outputsOf', () => {
  it('says which short tags to publish', () => {
    expect(outputsOf(releaseOf('1.2.3')).split('\n')).toEqual([
      'version=1.2.3',
      'tag=v1.2.3',
      'prerelease=false',
      'minor=1.2',
      'major=1',
      'tag_minor=true',
      'tag_major=true',
      'tags=1.2.3,1.2,1',
    ])
    const zero = outputsOf(releaseOf('0.2.0'))
    expect(zero).toContain('tag_minor=true')
    expect(zero).toContain('tag_major=false')
    expect(zero).toContain('tags=0.2.0,0.2')
    const pre = outputsOf(releaseOf('1.3.0-rc.1'))
    expect(pre).toContain('prerelease=true')
    expect(pre).toContain('tag_minor=false')
    expect(pre).toContain('tag_major=false')
    expect(pre).toContain('tags=1.3.0-rc.1')
  })

  it('writes one value per line, nothing multi line', () => {
    const lines = outputsOf(releaseOf('1.2.3')).split('\n')
    expect(lines.every((line) => /^[a-z_]+=[^\n=]*$/.test(line))).toBe(true)
  })
})

describe('the command', () => {
  it('prints the outputs for a good version', () => {
    const out = execFileSync(process.execPath, [script, 'v0.2.0'], { encoding: 'utf8' })
    expect(out.trim().split('\n')).toEqual([
      'version=0.2.0',
      'tag=v0.2.0',
      'prerelease=false',
      'minor=0.2',
      'major=0',
      'tag_minor=true',
      'tag_major=false',
      'tags=0.2.0,0.2',
    ])
  })

  it('stops with the message on stderr and nothing on stdout for a bad one', () => {
    const run = spawnSync(process.execPath, [script, 'nope'], { encoding: 'utf8' })
    expect(run.status).toBe(1)
    expect(run.stdout).toBe('')
    expect(run.stderr).toMatch(/^error: "nope" is not a version/)
  })

  it('stops when no version is given', () => {
    const run = spawnSync(process.execPath, [script], { encoding: 'utf8' })
    expect(run.status).toBe(1)
    expect(run.stdout).toBe('')
  })
})
