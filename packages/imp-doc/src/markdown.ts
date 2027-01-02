export const NewLine = '\\\n'

export function formatComment(comment: string | undefined): string {
	if (!comment?.includes('\n')) {
		return comment ?? ''
	}
	let result = ''
	let fence: string | undefined
	let previousIsText = false
	for (const [i, line] of comment.split('\n').entries()) {
		const trimmed = line.trim()
		const marker = /^(`{3,}|~{3,})/.exec(trimmed)?.[0]
		const isText = !fence && !marker && trimmed.length > 0
		if (i > 0) {
			result += previousIsText && isText ? NewLine : '\n'
		}
		result += line
		previousIsText = isText && !line.endsWith('\\') && !line.endsWith('  ')
		if (!fence) {
			fence = marker
		} else if (marker === trimmed && marker.startsWith(fence)) {
			fence = undefined
		}
	}
	return result
}
