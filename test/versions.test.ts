import { expect, test } from 'vitest';
import { compareApk, compareDeb, compareLoose, comparePep440, compareRpm, compareSemver, compareVersions } from '../src/lib/versions';

// Each list is in ascending order: every version is below the ones after it
// and equal to itself.
function ascending(compare: (a: string, b: string) => number, versions: string[]) {
  for (let i = 0; i < versions.length; i++) {
    expect(compare(versions[i], versions[i]), `${versions[i]} = itself`).toBe(0);
    for (let j = i + 1; j < versions.length; j++) {
      expect(compare(versions[i], versions[j]), `${versions[i]} < ${versions[j]}`).toBe(-1);
      expect(compare(versions[j], versions[i]), `${versions[j]} > ${versions[i]}`).toBe(1);
    }
  }
}

test('orders Debian versions like dpkg', () => {
  ascending(compareDeb, ['1.0~rc1', '1.0', '1.0-1~bpo12+1', '1.0-1', '1.0-1+b1', '1.0-2', '1.0+dfsg', '1.1', '1.9', '1.10', '1:0.1', '2:0.0']);
  ascending(compareDeb, ['3.0.11-1~deb12u1', '3.0.11-1~deb12u2', '3.0.12-1~deb12u1', '3.1.0-1']);
  ascending(compareDeb, ['2.36-9+deb12u3', '2.36-9+deb12u4', '2.36-10']);
  expect(compareDeb('1.0a', '1.0')).toBe(1);
  expect(compareDeb('1.00', '1.0')).toBe(0);
  expect(compareDeb('0:1.0', '1.0')).toBe(0);
});

test('orders Alpine versions', () => {
  ascending(compareApk, ['1.2.3_alpha1', '1.2.3_alpha2', '1.2.3_beta1', '1.2.3_pre1', '1.2.3_rc1', '1.2.3', '1.2.3-r1', '1.2.3-r2', '1.2.3-r10', '1.2.3_p1', '1.2.3a', '1.2.4', '1.2.10', '1.3']);
  ascending(compareApk, ['3.1.4-r4', '3.1.4-r5', '3.1.5-r0']);
  expect(compareApk('1.2.4_git20230717-r4', '1.2.4-r4')).toBe(1);
  expect(compareApk('1.0', '1.0.1')).toBe(-1);
  expect(compareApk('1.2.3-r0', '1.2.3')).toBe(0);
});

test('orders semver versions', () => {
  ascending(compareSemver, ['1.0.0-alpha', '1.0.0-alpha.1', '1.0.0-alpha.beta', '1.0.0-beta', '1.0.0-beta.2', '1.0.0-beta.11', '1.0.0-rc.1', '1.0.0', '1.0.1', '1.2.0', '1.10.0', '2.0.0']);
  expect(compareSemver('v1.2.3', '1.2.3')).toBe(0);
  expect(compareSemver('1.2.3+build5', '1.2.3+build9')).toBe(0);
  expect(compareSemver('1.2', '1.2.0')).toBe(0);
  expect(compareSemver('4.17.21', '4.17.5')).toBe(1);
});

test('orders PEP 440 versions', () => {
  ascending(comparePep440, ['1.0.dev1', '1.0a1', '1.0a2', '1.0b1', '1.0rc1', '1.0', '1.0.post1.dev1', '1.0.post1', '1.0.post2', '1.0.1', '1.1', '1.10', '1!0.5']);
  expect(comparePep440('1.0', '1.0.0')).toBe(0);
  expect(comparePep440('1.0rc1', '1.0c1')).toBe(0);
  expect(comparePep440('1.0-1', '1.0.post1')).toBe(0);
  expect(comparePep440('2.0', '2.0+ubuntu1')).toBe(-1);
  expect(comparePep440('3.1.2', '3.1.10')).toBe(-1);
  expect(comparePep440('2.4.1', '2.10')).toBe(-1);
});

test('compares versions that break the rules of their ecosystem', () => {
  expect(compareLoose('1.2.x', '1.10.x')).toBe(-1);
  expect(compareLoose('abc', '1')).toBe(-1);
  expect(compareLoose('1.0', '1.0')).toBe(0);
  expect(comparePep440('weird-version', '1.0')).not.toBeNaN();
  expect(compareApk('weird', '1.0')).not.toBeNaN();
});

test('picks the comparison from the OSV ecosystem', () => {
  expect(compareVersions('Debian:12', '1.0~rc1', '1.0')).toBe(-1);
  expect(compareVersions('Ubuntu:22.04:LTS', '1:1.0', '2.0')).toBe(1);
  expect(compareVersions('Alpine:v3.19', '1.2.3_rc1', '1.2.3')).toBe(-1);
  expect(compareVersions('PyPI', '1.0.dev1', '1.0')).toBe(-1);
  expect(compareVersions('npm', '1.0.0-rc.1', '1.0.0')).toBe(-1);
  expect(compareVersions('Other', '1.9', '1.10')).toBe(-1);
});

// Pairs and their order as `rpm.vercmp` (rpm 4.18's rpmvercmp) answered them: the
// classics, then short random strings of digits, letters, dots, underscores, plus,
// tilde and caret.
const RPMVERCMP: [string, string, number][] = [
  ["1.0", "1.0.0", -1],
  ["1.0~rc1", "1.0", -1],
  ["1.0^git1", "1.0", 1],
  ["1.0^git1", "1.0.1", -1],
  ["1.0a", "1.0", 1],
  ["1.0", "1.0a", -1],
  ["010", "10", 0],
  ["1.2", "1.10", -1],
  ["a", "1", -1],
  ["1", "a", 1],
  ["7Y0ZZ3", "+Y0ZZ3", 1],
  [".868^", ".868^", 0],
  ["_337", "0a.5a", 1],
  ["695", "695", 0],
  ["+Y.0c", "Z6b^4", -1],
  ["^Z2X4Z", "Z88", -1],
  ["72c", "b2c", 1],
  ["3", "..", 1],
  ["799X7^", "999X7^", -1],
  ["15", "b17Y~", 1],
  ["05", "05", 0],
  ["X2_aYY", "Xc", -1],
  ["0ZaZc", ".ZaZc", 1],
  ["613", "613", 0],
  ["020", "020", 0],
  ["0_.85.", "+", 1],
  ["+Y63", "XZ1662", 1],
  ["26", "26", 0],
  ["^1.Z9", "4.", -1],
  ["c", "4", -1],
  ["5", "8", -1],
  ["7a_b9", "ba_b9", 1],
  ["9_c^", "2_c^", 1],
  ["00b_", "00b_", 0],
  ["+", "087137", -1],
  ["YX9", "65^.", -1],
  ["..47.^", "..47.^", 0],
  ["_6", "_6", 0],
  ["6.X^4Y", "00.", 1],
  ["a", "c", -1],
  ["2_6", "2_6", 0],
  ["XXb", "6X~", -1],
  ["X^", "2^", -1],
  ["0^161", "0^161", 0],
  [".ZZ.~b", "202a4", -1],
  ["+440a6", "^440a6", 1],
  ["_X9^66", ".", 1],
  ["^+b57+", "b+b57+", -1],
  ["Y.Xc", "^", 1],
  [".5628~", ".5628~", 0],
  ["^", "+", 1],
  ["_^a2c~", "9^a2c~", -1],
  ["37~c_", "c", 1],
  ["0^.", "0^.", 0],
  ["059^Z.", "1cX", 1],
  ["^46", "Z23Xc", -1],
];

test('compares the version of an rpm like rpmvercmp', () => {
  for (const [a, b, want] of RPMVERCMP) {
    expect(compareRpm(a, b), `${JSON.stringify(a)} against ${JSON.stringify(b)}`).toBe(want);
    expect(compareRpm(b, a), `${JSON.stringify(b)} against ${JSON.stringify(a)}`).toBe(-want || 0);
  }
});

test('orders rpm versions with epoch and release', () => {
  ascending(compareRpm, ['1.0~rc1-1', '1.0-1', '1.0-2', '1.0-10', '1.0^git1-1', '1.0.1-1', '1.1-1', '1.10-1', '2.0-1', '1:0.1-1', '2:0.0-1']);
  ascending(compareRpm, ['5.9.14-10', '5.9.14-11', '5.9.15-1']);
  ascending(compareRpm, ['2.0.0-25.cm2', '2.0.0-25.el9', '2.0.0-25.el9_2', '2.0.0-26.cm2']);
  // A missing epoch is zero, and leading zeros do not count.
  expect(compareRpm('0:1.0-1', '1.0-1')).toBe(0);
  expect(compareRpm('1.01-1', '1.1-1')).toBe(0);
  // An advisory that names no release applies to every release of the version.
  expect(compareRpm('1.0', '1.0-5')).toBe(0);
  expect(compareRpm('1.1', '1.0-5')).toBe(1);
  // A number is newer than a word, and the longer run of digits is the larger.
  expect(compareRpm('1.a-1', '1.1-1')).toBe(-1);
  expect(compareRpm('1.100-1', '1.99-1')).toBe(1);
});

test('picks the rpm comparison for the distributions that ship rpm', () => {
  for (const eco of ['AlmaLinux:9', 'Rocky Linux:8', 'Azure Linux:3', 'Red Hat:enterprise_linux:9::appstream', 'SUSE:Linux Enterprise Server 15', 'openSUSE:Leap 15.5']) {
    expect(compareVersions(eco, '1:1.0-1', '2.0-1'), eco).toBe(1);
    expect(compareVersions(eco, '1.0~rc1-1', '1.0-1'), eco).toBe(-1);
  }
});
