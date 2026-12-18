#!/usr/bin/env node
// What a release publishes, from the version typed into the Release workflow
// (.github/workflows/release.yml). `releaseOf` is pure so that test/release.test.ts
// can hold the rules; run as a command it prints the values in the format of
// $GITHUB_OUTPUT, one `key=value` per line:
//
//   node scripts/release.mjs v0.2.0 >> "$GITHUB_OUTPUT"
//
// Rules for the image tags: the full version always; `MAJOR.MINOR` for a stable
// version; `MAJOR` for a stable version from 1.0.0 (a 0.x line is allowed to break
// between minors, so a `0` tag would promise what it does not). A pre-release
// (`0.3.0-rc.1`) gets only its full version, so nobody moves to it by following a
// shorter tag. `latest` is not part of a release: it follows `main`.

import { fileURLToPath } from 'node:url'

// The semver.org pattern, without build metadata (a `+` is not allowed in a Docker tag).
const SEMVER =
  /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*)(?:\.(?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*))*))?$/

// A Docker tag is at most 128 characters; leave room.
const MAX_LENGTH = 100

/** What was typed, safe to put in a message (no control characters, cut short). */
function shown(text) {
  return text.replace(/[^A-Za-z0-9._+-]/g, '?').slice(0, 40)
}

/**
 * @param {unknown} input what was typed: `0.2.0` or `v0.2.0`, with `-rc.1` for a pre-release
 * @returns {{ version: string, tag: string, major: string, minor: string, prerelease: boolean, tags: string[] }}
 */
export function releaseOf(input) {
  const text = String(input ?? '').trim()
  const match = SEMVER.exec(text)
  if (!match || text.length > MAX_LENGTH) {
    throw new Error(
      `"${shown(text)}" is not a version. Use MAJOR.MINOR.PATCH, such as 0.2.0, or 0.3.0-rc.1 for a pre-release (a leading v is accepted).`,
    )
  }
  const [, major, minor, , pre] = match
  const version = text.replace(/^v/, '')
  const prerelease = pre !== undefined
  const tags = [version]
  if (!prerelease) {
    tags.push(`${major}.${minor}`)
    if (major !== '0') tags.push(major)
  }
  return { version, tag: `v${version}`, major, minor: `${major}.${minor}`, prerelease, tags }
}

/** The values the workflow reads, one `key=value` per line. */
export function outputsOf(release) {
  const has = (tag) => release.tags.includes(tag)
  return [
    `version=${release.version}`,
    `tag=${release.tag}`,
    `prerelease=${release.prerelease}`,
    // The tags of the image, as the workflow's tag rules want them.
    `minor=${release.minor}`,
    `major=${release.major}`,
    `tag_minor=${has(release.minor)}`,
    `tag_major=${has(release.major)}`,
    `tags=${release.tags.join(',')}`,
  ].join('\n')
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    console.log(outputsOf(releaseOf(process.argv[2])))
  } catch (error) {
    // stderr, so the line never lands in $GITHUB_OUTPUT.
    console.error(`error: ${error instanceof Error ? error.message : error}`)
    process.exit(1)
  }
}
