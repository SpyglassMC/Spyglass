import type { UriBinder, UriBinderContext, UriSorterRegistration } from '@spyglassmc/core'
import { fileUtil } from '@spyglassmc/core'
import { segToIdentifier } from './common.js'

const Extension = '.mcdoc'

export const uriBinder: UriBinder = (uris: readonly string[], ctx: UriBinderContext) => {
	for (const uri of uris) {
		if (!uri.endsWith(Extension)) {
			continue
		}
		const rel = fileUtil.getRel(uri, ctx.roots)
		if (!rel) {
			continue
		}
		const segments = rel.split('/')
		const fileName = segments.pop()!.slice(0, -Extension.length)
		const path = segments.slice(segments.lastIndexOf('mcdoc') + 1)
		if (fileName !== 'mod') {
			path.push(fileName)
		}
		// file:///root/foo.mcdoc -> ::foo
		// file:///root/foo/mod.mcdoc -> ::foo
		// file:///root/foo/bar.mcdoc -> ::foo::bar
		// file:///root/mcdoc/mod.mcdoc -> ::
		// file:///root/mcdoc/foo/mod.mcdoc -> ::foo
		// file:///root/mcdoc/foo/bar.mcdoc -> ::foo::bar
		// file:///root/dir/mcdoc/foo.mcdoc -> ::foo
		ctx.symbols.query(uri, 'mcdoc', segToIdentifier(path)).ifDefined(() => {})
			.elseEnter({
				subcategory: 'module',
				contribution: {},
				usage: { type: 'definition' },
			})
	}
}

export const uriSorter: UriSorterRegistration = (a, b, next) => {
	if (a.endsWith(Extension) && !b.endsWith(Extension)) {
		return -1
	} else if (!a.endsWith(Extension) && b.endsWith(Extension)) {
		return 1
	} else {
		return next(a, b)
	}
}
