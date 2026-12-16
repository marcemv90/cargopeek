import { expect, test } from 'vitest';
import { compareApk, compareDeb, compareLoose, comparePep440, compareSemver, compareVersions } from '../src/lib/versions';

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
