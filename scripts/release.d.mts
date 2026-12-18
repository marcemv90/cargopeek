export interface Release {
  /** `0.2.0`, with no leading v. */
  version: string
  /** `v0.2.0`: the git tag. */
  tag: string
  major: string
  /** `0.2`. */
  minor: string
  prerelease: boolean
  /** The tags of the Docker image, longest first: `['1.2.3', '1.2', '1']`. */
  tags: string[]
}

export function releaseOf(input: unknown): Release
export function outputsOf(release: Release): string
