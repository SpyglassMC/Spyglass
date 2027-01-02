import * as core from '@spyglassmc/core'
import * as impDoc from '@spyglassmc/imp-doc'
import { entry as bindEntry } from './binder/entry.js'
import * as colorizer from './colorizer/index.js'
import type { LiteralCommandChildNode } from './node/index.js'

export { getCurrentFunctionID } from '@spyglassmc/imp-doc'
export * as colorizer from './colorizer/index.js'
export * as completer from './completer/index.js'
export * from './node/index.js'
export * from './parser/index.js'
export * from './tree/index.js'

/* istanbul ignore next */
export const initialize: core.SyncProjectInitializer = project => {
	const { meta } = project
	impDoc.initialize(project)
	colorizer.register(meta)
	meta.registerBinder('mcfunction:entry', bindEntry)
	meta.registerCompleter<LiteralCommandChildNode>(
		'mcfunction:command_child/literal',
		core.completer.literal,
	)
}
