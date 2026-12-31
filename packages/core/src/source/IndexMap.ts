import { Range } from './Range.js'

/**
 * The pairs should be in ascending order.
 */
export type IndexMap = { outer: Range; inner: Range }[]

export namespace IndexMap {
	function convertOffset(
		map: IndexMap,
		offset: number,
		from: 'inner' | 'outer',
		to: 'inner' | 'outer',
	): number {
		// Use binary search
		let low = 0
		let high = map.length
		while (low < high) {
			const mid = Math.floor((low + high) / 2)
			if (map[mid][from].end <= offset) {
				low = mid + 1
			} else {
				high = mid
			}
		}

		if (low < map.length && map[low][from].start <= offset) {
			return map[low][to].start
		}
		if (low === 0) {
			return offset
		}
		const previous = map[low - 1]
		return offset - previous[from].end + previous[to].end
	}

	export function toInnerOffset(map: IndexMap, offset: number): number {
		return convertOffset(map, offset, 'outer', 'inner')
	}

	export function toInnerRange(map: IndexMap, outer: Range): Range {
		return Range.create(toInnerOffset(map, outer.start), toInnerOffset(map, outer.end))
	}

	export function toOuterOffset(map: IndexMap, offset: number): number {
		return convertOffset(map, offset, 'inner', 'outer')
	}

	export function toOuterRange(map: IndexMap, inner: Range): Range {
		return Range.create(toOuterOffset(map, inner.start), toOuterOffset(map, inner.end))
	}
}
