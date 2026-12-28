import type * as core from '@spyglassmc/core'

export type ReleaseVersion = `${bigint}.${bigint}.${bigint}` | `${bigint}.${bigint}`

export namespace ReleaseVersion {
	/**
	 * @returns
	 * * `-1` if `a` is older than `b`.
	 * * `0` if `a` is the same as `b`.
	 * * `1` if `a` is newer than `b`.
	 */
	export function cmp(a: ReleaseVersion, b: ReleaseVersion): number {
		const [majorA, minorA, patchA = 0] = a.split('.')
		const [majorB, minorB, patchB = 0] = b.split('.')

		if (majorA !== majorB) {
			return Math.sign(Number(majorA) - Number(majorB))
		}
		if (minorA !== minorB) {
			return Math.sign(Number(minorA) - Number(minorB))
		}
		return Math.sign(Number(patchA) - Number(patchB))
	}

	/**
	 * @returns `true` if `version` is newer than `since` (inclusive) and older
	 * than `until` (exclusive)
	 */
	export function isBetween(
		version: ReleaseVersion,
		since: ReleaseVersion,
		until: ReleaseVersion,
	): boolean {
		return cmp(version, since) >= 0 && cmp(version, until) < 0
	}
}

export interface VersionInfo {
	release: ReleaseVersion
	id: string
	name: string
	data_pack_version: number
	data_pack_version_minor: number
	resource_pack_version: number
}

export interface PackFormat {
	major: number
	minor: number
}

export namespace PackFormat {
	/**
	 * @returns
	 * * `-1` if `a` is older than `b`.
	 * * `0` if `a` is the same as `b`.
	 * * `1` if `a` is newer than `b`.
	 */
	export function cmp(a: PackFormat, b: PackFormat): number {
		if (a.major !== b.major) {
			return Math.sign(a.major - b.major)
		}
		return Math.sign(a.minor - b.minor)
	}
}

export namespace PackMcmeta {
	export function readPackFormat(data: any): number {
		const max = data?.pack?.max_format
		if (Array.isArray(max) && max.length >= 1 && typeof max[0] === 'number') {
			return max[0] // only return major pack format
		}
		if (typeof max === 'number') {
			return max
		}

		const supported = data?.pack?.supported_formats
		if (Array.isArray(supported) && supported.length === 2 && typeof supported[1] === 'number') {
			return supported[1]
		}
		if (typeof supported === 'object' && typeof supported?.max_inclusive === 'number') {
			return supported.max_inclusive
		}

		const format = data?.pack?.pack_format
		if (typeof format === 'number') {
			return format
		}
		throw new Error('No pack format found')
	}

	export async function getType(packRoot: string, externals: core.Externals): Promise<PackType> {
		const dir = await externals.fs.readdir(packRoot)
		const isResourcePack = dir.some(e => e.isDirectory() && e.name === 'assets')
			&& !dir.some(e => e.isDirectory() && e.name === 'data')
		return isResourcePack ? 'assets' : 'data'
	}
}

export type PackType = 'data' | 'assets'

export interface PackInfo {
	type: PackType
	packRoot: string
	format: number
}
