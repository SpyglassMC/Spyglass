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
		const path = rel.replace(/^mcdoc\//, '').slice(0, -Extension.length).replace(/(^|\/)mod$/, '')
		// file:///root/foo.mcdoc -> ::foo
		// file:///root/foo/mod.mcdoc -> ::foo
		// file:///root/foo/bar.mcdoc -> ::foo::bar
		// file:///root/mcdoc/mod.mcdoc -> ::
		// file:///root/mcdoc/foo/mod.mcdoc -> ::foo
		// file:///root/mcdoc/foo/bar.mcdoc -> ::foo::bar
		ctx.symbols.query(uri, 'mcdoc', segToIdentifier(path.split('/'))).ifDefined(() => {})
			.elseEnter({
				data: { subcategory: 'module' },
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
