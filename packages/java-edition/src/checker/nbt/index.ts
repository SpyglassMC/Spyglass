import * as core from '@spyglassmc/core'
import { localize } from '@spyglassmc/locales'
import * as nbt from '@spyglassmc/nbt'
import type {
	NbtBoolFunctionNode,
	NbtByteArrayNode,
	NbtByteNode,
	NbtCompoundNode,
	NbtDoubleNode,
	NbtFloatNode,
	NbtFunctionNode,
	NbtIntArrayNode,
	NbtIntNode,
	NbtListNode,
	NbtLongArrayNode,
	NbtLongNode,
	NbtShortNode,
	NbtStringNode,
	NbtUuidFunctionNode,
} from '@spyglassmc/nbt'
import { NbtNumberNode } from '@spyglassmc/nbt'
import { ReleaseVersion } from '../../dependency/common.js'
import { unicodeEscapes } from './string.js'

const MIN_NEW_SYNTAX: ReleaseVersion = '1.21.5'

function getRelease(ctx: core.CheckerContext): ReleaseVersion | undefined {
	return ctx.project['loadedVersion'] as ReleaseVersion | undefined
}

function isOldSyntax(ctx: core.CheckerContext): boolean {
	const release = getRelease(ctx)
	if (release === undefined) {
		// Skip gating until the version is resolved.
		return false
	}
	return ReleaseVersion.cmp(release, MIN_NEW_SYNTAX) < 0
}

function runUnderscorePass(root: core.AstNode, ctx: core.CheckerContext): void {
	let first: NbtNumberNode | undefined
	core.traversePreOrder(
		root,
		() => true,
		(n): n is NbtNumberNode => NbtNumberNode.is(n) && n.hasUnderscoreSeparator === true,
		(n) => {
			if (!n.underscoreNotSupportedReported) {
				n.underscoreNotSupportedReported = true
				if (!first) {
					first = n
				}
			}
		},
	)
	if (first) {
		ctx.err.report(
			localize('nbt.parser.number.underscore-not-supported'),
			first,
			core.ErrorSeverity.Warning,
		)
	}
}

/**
 * Runs the checker registered for the node, if there is one. Otherwise walks
 * into the node's children.
 */
function runRegisteredChecker(node: core.AstNode, ctx: core.CheckerContext): void {
	if (ctx.meta.hasChecker(node.type)) {
		ctx.meta.getChecker(node.type)(node, ctx)
	} else {
		walkAndRunRegisteredCheckers(node, ctx)
	}
}

function walkAndRunRegisteredCheckers(node: core.AstNode, ctx: core.CheckerContext): void {
	for (const child of node.children ?? []) {
		runRegisteredChecker(child, ctx)
	}
}

function checkRadixAndUnderscore(
	node: NbtNumberNode,
	ctx: core.CheckerContext,
	oldSyntax: boolean,
): void {
	// Typed radix collapses (`0x42b`, `0xffs`, `0b101i`, ...). Suffix-less
	// and `0x...l` long forms are caught by `checkLong`.
	if (node.radix !== undefined && oldSyntax) {
		ctx.err.report(
			localize('nbt.parser.number.radix-not-supported'),
			node,
			core.ErrorSeverity.Error,
		)
		return
	}
	if (
		node.hasUnderscoreSeparator
		&& oldSyntax
		&& !node.underscoreNotSupportedReported
	) {
		node.underscoreNotSupportedReported = true
		ctx.err.report(
			localize('nbt.parser.number.underscore-not-supported'),
			node,
			core.ErrorSeverity.Warning,
		)
	}
}

function checkCompound(node: NbtCompoundNode, ctx: core.CheckerContext): void {
	if (isOldSyntax(ctx)) {
		runUnderscorePass(node, ctx)
	}
	for (const pair of node.children) {
		if (pair.key) {
			const errorCount = ctx.err.errors.length
			runRegisteredChecker(pair.key, ctx)
			const keyErrors = ctx.err.errors.splice(errorCount)
			ctx.err.errors.push(...keyErrors.filter((e) => !shouldIgnoreDiagnosticForKeys(e.message)))
		}
		if (pair.value) {
			runRegisteredChecker(pair.value, ctx)
		}
	}
}
function checkList(node: NbtListNode, ctx: core.CheckerContext): void {
	if (isOldSyntax(ctx)) {
		runUnderscorePass(node, ctx)
		nbt.checker.listTypeHomogeneous(node, ctx)
	}
	walkAndRunRegisteredCheckers(node, ctx)
}
function checkByteArray(node: NbtByteArrayNode, ctx: core.CheckerContext): void {
	if (isOldSyntax(ctx)) {
		runUnderscorePass(node, ctx)
	}
	walkAndRunRegisteredCheckers(node, ctx)
}
function checkIntArray(node: NbtIntArrayNode, ctx: core.CheckerContext): void {
	if (isOldSyntax(ctx)) {
		runUnderscorePass(node, ctx)
	}
	walkAndRunRegisteredCheckers(node, ctx)
}
function checkLongArray(node: NbtLongArrayNode, ctx: core.CheckerContext): void {
	if (isOldSyntax(ctx)) {
		runUnderscorePass(node, ctx)
	}
	walkAndRunRegisteredCheckers(node, ctx)
}

function reportSnbtFunctionsNotSupported(node: NbtFunctionNode, ctx: core.CheckerContext): void {
	ctx.err.report(
		localize('nbt.parser.function.snbt-functions-not-supported'),
		node.prefixRange,
		core.ErrorSeverity.Error,
	)
}

const checkBoolFunction: core.SyncChecker<NbtBoolFunctionNode> = (node, ctx) => {
	if (isOldSyntax(ctx)) {
		reportSnbtFunctionsNotSupported(node, ctx)
	}
	walkAndRunRegisteredCheckers(node, ctx)
}

const checkUuidFunction: core.SyncChecker<NbtUuidFunctionNode> = (node, ctx) => {
	if (isOldSyntax(ctx)) {
		reportSnbtFunctionsNotSupported(node, ctx)
	}
	walkAndRunRegisteredCheckers(node, ctx)
}

const checkLong: core.SyncChecker<NbtLongNode> = (node, ctx) => {
	checkRadixAndUnderscore(node, ctx, isOldSyntax(ctx))
}

const checkInt: core.SyncChecker<NbtIntNode> = (node, ctx) => {
	const oldSyntax = isOldSyntax(ctx)
	if (oldSyntax && node.hasExplicitIntSuffix) {
		ctx.err.report(
			localize('nbt.parser.number.explicit-int-suffix-not-supported'),
			node,
			core.ErrorSeverity.Error,
		)
	}
	checkRadixAndUnderscore(node, ctx, oldSyntax)
}

const checkByte: core.SyncChecker<NbtByteNode> = (node, ctx) => {
	checkRadixAndUnderscore(node, ctx, isOldSyntax(ctx))
}

const checkShort: core.SyncChecker<NbtShortNode> = (node, ctx) => {
	checkRadixAndUnderscore(node, ctx, isOldSyntax(ctx))
}

const checkFloat: core.SyncChecker<NbtFloatNode> = (node, ctx) => {
	checkRadixAndUnderscore(node, ctx, isOldSyntax(ctx))
}

const checkDouble: core.SyncChecker<NbtDoubleNode> = (node, ctx) => {
	checkRadixAndUnderscore(node, ctx, isOldSyntax(ctx))
}

/**
 * The diagnostics that only apply to *values*.
 *
 * An unquoted value that starts with `[0-9.+-]` is ambiguous with a number,
 * but a compound key is always a string, so these must not be reported on it.
 */
const negativeRadixNotSupported = (): string =>
	localize('nbt.parser.number.negative-radix-not-supported')
const unquotedStringFirstCharacter = (): string =>
	localize('nbt.parser.string.unquoted-string-first-character')

function shouldIgnoreDiagnosticForKeys(message: string): boolean {
	return message === negativeRadixNotSupported() || message === unquotedStringFirstCharacter()
}

const checkString: core.SyncChecker<NbtStringNode> = (node, ctx) => {
	unicodeEscapes(node, ctx)
	if (isOldSyntax(ctx) || node.quote) {
		return
	}
	if (nbt.NbtPathKeyNode.is(node.parent)) {
		// An NBT path key is always a string too.
		return
	}
	// Source-text heuristics - `ctx.src.slice(node.range)` would be wrong
	// when the string came from a JSON-string attach.
	const v = node.value
	if (/^-0[xXbB]/.test(v)) {
		ctx.err.report(negativeRadixNotSupported(), node, core.ErrorSeverity.Error)
	} else if (/^[0-9.+-]/.test(v)) {
		ctx.err.report(unquotedStringFirstCharacter(), node, core.ErrorSeverity.Error)
	}
}

export function register(meta: core.MetaRegistry): void {
	meta.registerChecker<NbtBoolFunctionNode>('nbt:bool_function', checkBoolFunction)
	meta.registerChecker<NbtUuidFunctionNode>('nbt:uuid_function', checkUuidFunction)
	meta.registerChecker<NbtLongNode>('nbt:long', checkLong)
	meta.registerChecker<NbtIntNode>('nbt:int', checkInt)
	meta.registerChecker<NbtByteNode>('nbt:byte', checkByte)
	meta.registerChecker<NbtShortNode>('nbt:short', checkShort)
	meta.registerChecker<NbtFloatNode>('nbt:float', checkFloat)
	meta.registerChecker<NbtDoubleNode>('nbt:double', checkDouble)
	meta.registerChecker<NbtStringNode>('nbt:string', checkString)
	meta.registerChecker<NbtCompoundNode>('nbt:compound', checkCompound)
	meta.registerChecker<NbtListNode>('nbt:list', checkList)
	meta.registerChecker<NbtByteArrayNode>('nbt:byte_array', checkByteArray)
	meta.registerChecker<NbtIntArrayNode>('nbt:int_array', checkIntArray)
	meta.registerChecker<NbtLongArrayNode>('nbt:long_array', checkLongArray)
}
