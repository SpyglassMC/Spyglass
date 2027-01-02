import type * as core from '@spyglassmc/core'
import { bindDoc } from './binder/doc.js'
import { doc, docDirective } from './colorizer/doc.js'
import { completeDoc } from './completer/doc.js'
import { registerDocDirectives } from './directive/index.js'
import type { DocDirectiveNode, DocNode } from './node/doc.js'
import { registerDocTargets } from './target/index.js'

export * from './binder/doc.js'
export * as colorizer from './colorizer/doc.js'
export * from './completer/doc.js'
export * from './directive/index.js'
export * from './function.js'
export * from './node/doc.js'
export * from './parser/doc.js'
export * from './target/index.js'

export const initialize: core.SyncProjectInitializer = ({ meta }) => {
	registerDocTargets(meta)
	registerDocDirectives(meta)
	meta.registerCustom('impdoc:private_function', 'uris', new Map<string, string>())
	meta.registerBinder<DocNode>('impdoc:doc', bindDoc)
	meta.registerCompleter<DocNode>('impdoc:doc', completeDoc)
	meta.registerColorizer<DocDirectiveNode>('impdoc:directive', docDirective)
	meta.registerColorizer<DocNode>('impdoc:doc', doc)
}
