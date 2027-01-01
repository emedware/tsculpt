import { existsSync, readFileSync, statSync } from 'node:fs'
import { dirname, isAbsolute, resolve } from 'node:path'
import { Node, Project, SyntaxKind } from 'ts-morph'
import type {
	ArrowFunction,
	BindingElement,
	ExportAssignment,
	Expression,
	FunctionDeclaration,
	FunctionExpression,
	ObjectBindingPattern,
	SourceFile,
} from 'ts-morph'
import { Plugin } from 'vite'
import { normalizeNoteMarkdown } from '../core/diagnostics'
import { expressionDependencies } from '../core/parameter-workspace'
import type {
	ParameterBinding,
	ParameterBucketDescriptor,
	ParameterConfig,
	ParameterConflict,
	ParametersConfig,
} from '../core/types/parameters'
import {
	findParameterConflicts,
	formatParameterConflicts,
	isRawDefault,
	isSafeModelSegment,
	isSafeParameterKey,
	modelPathKey,
} from '../core/types/parameters'
import { isSculptFileName } from '../sculptFile'

/** Standard numeric globals the extractor resolves without evaluating arbitrary code. */
const MATH_CONSTANTS: Record<string, number> = Object.fromEntries(
	(['PI', 'E', 'LN2', 'LN10', 'LOG2E', 'LOG10E', 'SQRT1_2', 'SQRT2'] as const).map(
		(name) => [name, Math[name]] as [string, number]
	)
)
const GLOBAL_CONSTANTS: Record<string, unknown> = {
	Infinity: Number.POSITIVE_INFINITY,
	NaN: Number.NaN,
	'Number.POSITIVE_INFINITY': Number.POSITIVE_INFINITY,
	'Number.NEGATIVE_INFINITY': Number.NEGATIVE_INFINITY,
	'Number.MAX_VALUE': Number.MAX_VALUE,
	'Number.MIN_VALUE': Number.MIN_VALUE,
}

function constantResolver(sourceFile: SourceFile) {
	const resolving = new Set<Node>()

	function read(node: Node): unknown {
		if (Node.isLiteralTypeNode(node)) return read(node.getLiteral())
		if (node.getKind() === SyntaxKind.TypeReference) {
			// `Infinity`/`NaN` in type-argument position (Decimal<0, Infinity>)
			const name = node.asKind(SyntaxKind.TypeReference)?.getTypeName().getText()
			if (name && name in GLOBAL_CONSTANTS) return GLOBAL_CONSTANTS[name]
		}
		if (Node.isStringLiteral(node) || Node.isNoSubstitutionTemplateLiteral(node)) {
			return node.getLiteralText()
		}
		if (Node.isNumericLiteral(node)) return node.getLiteralValue()
		if (node.getKind() === SyntaxKind.TrueKeyword) return true
		if (node.getKind() === SyntaxKind.FalseKeyword) return false
		if (node.getKind() === SyntaxKind.NullKeyword) return null
		if (Node.isParenthesizedExpression(node) || Node.isAsExpression(node)) {
			return read(node.getExpression())
		}
		if (Node.isPrefixUnaryExpression(node)) {
			const operand = read(node.getOperand())
			if (typeof operand === 'number') {
				if (node.getOperatorToken() === SyntaxKind.MinusToken) return -operand
				if (node.getOperatorToken() === SyntaxKind.PlusToken) return operand
			}
		}
		if (Node.isBinaryExpression(node)) {
			const left = read(node.getLeft())
			const right = read(node.getRight())
			const operator = node.getOperatorToken().getKind()
			if (
				operator === SyntaxKind.PlusToken &&
				typeof left === 'string' &&
				typeof right === 'string'
			) {
				return left + right
			}
			if (typeof left === 'number' && typeof right === 'number') {
				const arithmetic: Partial<Record<SyntaxKind, () => number>> = {
					[SyntaxKind.PlusToken]: () => left + right,
					[SyntaxKind.MinusToken]: () => left - right,
					[SyntaxKind.AsteriskToken]: () => left * right,
					[SyntaxKind.SlashToken]: () => left / right,
					[SyntaxKind.PercentToken]: () => left % right,
					[SyntaxKind.AsteriskAsteriskToken]: () => left ** right,
				}
				const result = arithmetic[operator]?.()
				if (result !== undefined && Number.isFinite(result)) return result
			}
		}
		if (Node.isPropertyAccessExpression(node)) {
			// Standard numeric constants: Math.PI, Math.E, Number.POSITIVE_INFINITY, …
			const object = node.getExpression()
			if (Node.isIdentifier(object)) {
				const key = `${object.getText()}.${node.getName()}`
				if (object.getText() === 'Math' && node.getName() in MATH_CONSTANTS)
					return MATH_CONSTANTS[node.getName()]
				if (key in GLOBAL_CONSTANTS) return GLOBAL_CONSTANTS[key]
			}
		}
		if (Node.isIdentifier(node)) {
			const declaration = node.getSymbol()?.getValueDeclaration()
			if (
				declaration &&
				Node.isVariableDeclaration(declaration) &&
				declaration.getSourceFile() === sourceFile &&
				declaration.getVariableStatement()?.getParent() === sourceFile &&
				declaration.getVariableStatement()?.getDeclarationKind() === 'const' &&
				!resolving.has(declaration)
			) {
				const initializer = declaration.getInitializer()
				if (initializer) {
					resolving.add(declaration)
					const value = read(initializer)
					resolving.delete(declaration)
					return value
				}
			}
			// Bare standard globals used as bounds/defaults: Infinity, NaN.
			const name = node.getText()
			if (name in GLOBAL_CONSTANTS) return GLOBAL_CONSTANTS[name]
		}
		if (Node.isArrayLiteralExpression(node)) {
			const values = node.getElements().map(read)
			if (values.every((value) => !isRawDefault(value))) return values
		}
		return { raw: node.getText() }
	}

	return read
}

/**
 * True for declarations with no runtime value behind the export name:
 * interfaces and type aliases, plus ambient `declare` declarations
 * (dropped from JavaScript emit). Requesting one must fail preflight.
 */
function isTypeOnlyDeclaration(decl: Node): boolean {
	if (Node.isInterfaceDeclaration(decl) || Node.isTypeAliasDeclaration(decl)) return true
	const candidates: Node[] = [decl]
	const parent = decl.getParent()
	if (parent) {
		candidates.push(parent)
		const grandparent = parent.getParent()
		if (grandparent) candidates.push(grandparent)
	}
	return candidates.some((candidate) => {
		const withModifiers = candidate as { getModifiers?: () => Node[] }
		return (
			typeof withModifiers.getModifiers === 'function' &&
			withModifiers
				.getModifiers()
				.some((modifier) => modifier.getKind() === SyntaxKind.DeclareKeyword)
		)
	})
}

function listExports(sourceFile: SourceFile) {
	const out: [string, Expression | Node][] = []
	for (const [name, decls] of sourceFile.getExportedDeclarations()) {
		for (const decl of decls) {
			// Type-only exports (interfaces / type aliases) have no runtime
			// value: they are not scene functions or library descriptors.
			if (isTypeOnlyDeclaration(decl)) continue
			let value: Expression | Node | undefined

			if (Node.isExportAssignment(decl)) value = (decl as ExportAssignment).getExpression()
			else if (Node.isVariableDeclaration(decl)) value = decl.getInitializer() ?? decl
			else value = decl // functions, classes, enums, etc.

			out.push([name, value ?? decl])
		}
	}
	return out // names include "default" for export default
}

/**
 * Every runtime export name declared by the module, regardless of value kind:
 * `export default function f`, `const f = …; export default f`, named
 * function/value exports, and re-exports (`export { … } from '…'` /
 * `export * from '…'` — star exports are marked with the `*` sentinel so
 * callers can tell the static set is open-ended). `export default <expr>`
 * also yields `default` via `getExportedDeclarations`.
 *
 * Type-only declarations (`export type`, `export interface`, type aliases,
 * `export type { … }`, inline `type` specifiers) are excluded: they produce
 * no JavaScript export, so requesting one must fail preflight rather than
 * pass existence checks and fail only when that export is evaluated.
 */
function listExportNames(sourceFile: SourceFile): {
	names: string[]
	star: boolean
	starSpecifiers: string[]
} {
	const names = new Set<string>()
	let star = false
	const starSpecifiers: string[] = []
	// Local names bound by type-only imports (`import type { T }`) have no
	// runtime binding; re-exporting them via `export { T }` emits no runtime
	// export either, so they must not pass export preflight.
	const typeOnlyLocalImports = new Set<string>()
	for (const stmt of sourceFile.getStatements()) {
		if (!Node.isImportDeclaration(stmt)) continue
		if (stmt.isTypeOnly()) {
			for (const named of stmt.getNamedImports())
				typeOnlyLocalImports.add(named.getAliasNode()?.getText() ?? named.getName())
			const defaultImport = stmt.getDefaultImport()
			if (defaultImport) typeOnlyLocalImports.add(defaultImport.getText())
			const namespaceImport = stmt.getNamespaceImport()
			if (namespaceImport) typeOnlyLocalImports.add(namespaceImport.getText())
			continue
		}
		for (const named of stmt.getNamedImports())
			if (named.isTypeOnly())
				typeOnlyLocalImports.add(named.getAliasNode()?.getText() ?? named.getName())
	}
	const exportedDeclarations = sourceFile.getExportedDeclarations()
	for (const [name, decls] of exportedDeclarations) {
		if (typeOnlyLocalImports.has(name)) continue
		// `export * as ns from '…'` reports an empty declaration list.
		if (decls.length === 0) {
			names.add(name)
			continue
		}
		if (decls.some((decl) => !isTypeOnlyDeclaration(decl))) names.add(name)
	}
	for (const stmt of sourceFile.getStatements()) {
		if (Node.isExportDeclaration(stmt)) {
			if (stmt.isTypeOnly()) continue
			const namespaceExport = stmt.getNamespaceExport()
			if (namespaceExport) names.add(namespaceExport.getName())
			const mods = stmt.getNamedExports()
			for (const named of mods) {
				if (named.isTypeOnly()) continue
				const localName = named.getName()
				if (!stmt.getModuleSpecifier() && typeOnlyLocalImports.has(localName)) continue
				const exportedName = named.getAliasNode()?.getText() ?? localName
				// `export { Local }` where `Local` is an interface: the
				// specifier is not marked type-only, but its declarations
				// are — there is no runtime export behind the name.
				const decls = exportedDeclarations.get(exportedName)
				if (decls?.length && decls.every((decl) => isTypeOnlyDeclaration(decl))) continue
				names.add(exportedName)
			}
			if (!mods.length && !namespaceExport && stmt.getModuleSpecifier()) {
				star = true
				const specifier = stmt.getModuleSpecifierValue()
				if (specifier !== undefined) starSpecifiers.push(specifier)
			}
		}
	}
	return { names: [...names].sort(), star, starSpecifiers }
}

/**
 * Statically resolve one library-config value (the second argument of
 * `libraryParameterDescriptor(pkg, config)` or the `config` property of a
 * `{ package, config }` object literal) into a flat config keyed by the
 * labels as written (bare labels for `libraryParameterDescriptor`, which
 * namespaces them at runtime; callers prefix accordingly).
 *
 * Each property must already look like a declared `ParameterConfig`
 * (`{ default, type, args }`); values are resolved through the same constant
 * resolver the parameter extractor uses, so literal bounds/types/defaults
 * and arithmetic over numeric constants work. `undefined` is returned when
 * any part cannot be proven statically (a non-literal config value, a
 * spread, a computed key, a `{raw}` sentinel, …) — callers then skip that
 * package's static validation instead of guessing.
 */
function staticLibraryConfig(
	node: Node | undefined,
	resolveConstant: (value: any) => any
): ParametersConfig | undefined {
	if (!node || !Node.isObjectLiteralExpression(node)) return undefined
	const out: ParametersConfig = {}
	for (const prop of node.getProperties()) {
		if (!Node.isPropertyAssignment(prop)) return undefined
		const keyNode = prop.getNameNode()
		let label: string
		if (Node.isStringLiteral(keyNode)) label = keyNode.getLiteralText()
		else if (Node.isIdentifier(keyNode)) label = keyNode.getText()
		else return undefined
		const valueNode = prop.getInitializer()
		if (!valueNode || !Node.isObjectLiteralExpression(valueNode)) return undefined
		const entry: Record<string, unknown> = {}
		let hasType = false
		for (const field of valueNode.getProperties()) {
			if (!Node.isPropertyAssignment(field)) return undefined
			const fieldKey = field.getNameNode()
			const fieldName = Node.isStringLiteral(fieldKey)
				? fieldKey.getLiteralText()
				: Node.isIdentifier(fieldKey)
					? fieldKey.getText()
					: undefined
			if (!fieldName) return undefined
			const resolved = resolveConstant(field.getInitializer())
			if (resolved === undefined || (resolved && typeof resolved === 'object' && 'raw' in resolved))
				return undefined
			entry[fieldName] = resolved
			if (fieldName === 'type' && typeof resolved === 'string') hasType = true
		}
		if (!hasType) return undefined
		out[label] = entry as ParameterConfig
	}
	return out
}

/**
 * Statically find the library parameter descriptors this module exports —
 * the static counterpart of `libraryDescriptorsFromModule` (src/meta.ts).
 * Recognized shapes (all with a statically known package):
 *
 * - `export const libraryParameters = libraryParameterDescriptor('<pkg>', { … })`
 *   (also wrapped in an array, or exported later via `export { … }`)
 * - `export const x = { package: '<pkg>', config: { … } }` (bare labels, or
 *   already-namespaced `lib:<pkg>:<label>` keys)
 *
 * Anything else that could carry a descriptor at runtime (re-exports, call
 * results with an unresolvable package, imported values, exported
 * identifiers that resolve to nothing statically) sets `opaque`, telling
 * the caller the static set may be incomplete and library validation must
 * fall back to the runtime check after import.
 */
function extractLibraryDescriptors(
	sourceFile: SourceFile,
	resolveConstant: (value: any) => any
): { descriptors: ExtractedLibraryDescriptor[]; opaque: boolean } {
	const byPackage = new Map<string, ExtractedLibraryDescriptor>()
	let opaque = false
	const note = (pkg: string, config: ParametersConfig | undefined) => {
		const existing = byPackage.get(pkg)
		if (existing?.config && !config) return
		byPackage.set(pkg, { package: pkg, config })
	}
	const considerValue = (value: Node | undefined, depth = 0): void => {
		if (!value || depth > 4) return
		// Arrays of descriptors (the usual `libraryParameters` export shape).
		if (Node.isArrayLiteralExpression(value)) {
			for (const el of value.getElements()) considerValue(el, depth + 1)
			return
		}
		// Plain literal exports (`export const label = 'x'`, numbers,
		// booleans, null, template strings, negated numeric literals) can
		// never be or contain a descriptor object, so they do not make the
		// static descriptor set opaque.
		if (
			Node.isLiteralExpression(value) ||
			value.getKind() === SyntaxKind.TrueKeyword ||
			value.getKind() === SyntaxKind.FalseKeyword ||
			value.getKind() === SyntaxKind.NullKeyword
		)
			return
		if (
			Node.isPrefixUnaryExpression(value) &&
			(Node.isLiteralExpression(value.getOperand()) ||
				value.getOperand().getKind() === SyntaxKind.TrueKeyword ||
				value.getOperand().getKind() === SyntaxKind.FalseKeyword)
		)
			return
		if (Node.isTemplateExpression(value)) return
		// `libraryParameterDescriptor('<pkg>', { … })` calls. The helper
		// namespaces bare labels at runtime; mirror that here.
		if (
			Node.isCallExpression(value) &&
			value.getExpression().getText().endsWith('libraryParameterDescriptor')
		) {
			const args = value.getArguments()
			const pkg = args[0] && resolveConstant(args[0])
			if (typeof pkg !== 'string' || pkg === '') {
				opaque = true
				return
			}
			const config = staticLibraryConfig(args[1], resolveConstant)
			note(
				pkg,
				config
					? Object.fromEntries(
							Object.entries(config).map(([label, cfg]) => [
								label.startsWith(`lib:${pkg}:`) ? label : `lib:${pkg}:${label}`,
								cfg,
							])
						)
					: undefined
			)
			return
		}
		// `{ package: '<pkg>', config: { … } }` literals.
		if (Node.isObjectLiteralExpression(value)) {
			let pkg: unknown
			let configNode: Node | undefined
			let sawShape = false
			for (const prop of value.getProperties()) {
				if (!Node.isPropertyAssignment(prop)) continue
				const keyNode = prop.getNameNode()
				const key = Node.isStringLiteral(keyNode)
					? keyNode.getLiteralText()
					: Node.isIdentifier(keyNode)
						? keyNode.getText()
						: undefined
				if (key === 'package' || key === 'config') sawShape = true
				if (key === 'package') pkg = resolveConstant(prop.getInitializer())
				else if (key === 'config') configNode = prop.getInitializer()
				else if (key === undefined) opaque = true
			}
			if (!sawShape) return
			if (typeof pkg === 'string' && pkg !== '') {
				const config = configNode ? staticLibraryConfig(configNode, resolveConstant) : undefined
				// Accept already-namespaced flat keys as-is; bare labels get prefixed.
				const flat: ParametersConfig | undefined = config
					? Object.fromEntries(
							Object.entries(config).map(([label, cfg]) => [
								label.startsWith(`lib:${pkg}:`) ? label : `lib:${pkg}:${label}`,
								cfg,
							])
						)
					: undefined
				note(pkg, flat)
			} else opaque = true
			return
		}
		// Parenthesized / asserted wrappers: look through them.
		if (Node.isParenthesizedExpression(value)) {
			considerValue(value.getExpression(), depth + 1)
			return
		}
		if (Node.isAsExpression(value)) {
			considerValue(value.getExpression(), depth + 1)
			return
		}
		// Identifiers resolving to a top-level const are followed.
		if (Node.isIdentifier(value)) {
			if (value.getText() === 'undefined') return
			const declaration = value.getSymbol()?.getValueDeclaration()
			if (
				declaration &&
				Node.isVariableDeclaration(declaration) &&
				declaration.getSourceFile() === sourceFile &&
				declaration.getVariableStatement()?.getParent() === sourceFile
			) {
				considerValue(declaration.getInitializer(), depth + 1)
				return
			}
			// A plain local function/class identifier is a scene export, never
			// a descriptor; anything else unresolved might carry descriptors.
			if (
				declaration &&
				(Node.isFunctionDeclaration(declaration) || Node.isClassDeclaration(declaration))
			)
				return
			opaque = true
			return
		}
		opaque = true
	}
	for (const [name, value] of listExports(sourceFile)) {
		if (name === 'tsculptMetadata') continue
		// Function/class exports are scene code, never descriptors.
		if (
			Node.isFunctionDeclaration(value) ||
			Node.isArrowFunction(value) ||
			Node.isFunctionExpression(value) ||
			Node.isClassDeclaration(value)
		)
			continue
		considerValue(value)
	}
	// Re-exports / star exports may carry descriptors we cannot see statically.
	// Type-only re-exports carry no runtime value, so they cannot either.
	for (const stmt of sourceFile.getStatements()) {
		if (Node.isExportDeclaration(stmt) && stmt.getModuleSpecifier() && !stmt.isTypeOnly())
			opaque = true
		if (Node.isImportEqualsDeclaration(stmt)) opaque = true
	}
	return { descriptors: [...byPackage.values()], opaque }
}

/** A library descriptor resolved statically from the sculpt source. */
export interface ExtractedLibraryDescriptor {
	package: string
	/**
	 * Namespaced flat config (`lib:<package>:<label>` keys, same shape
	 * `libraryDescriptorsFromModule` returns at runtime), or `undefined` when
	 * the package is known but its config object is not statically resolvable
	 * (e.g. an imported config value) — static preflight cannot validate
	 * that package, so batch resolves it from evaluated module metadata
	 * before phase 1 (failing closed if that too is impossible) and single
	 * compiles leave it to the post-import runtime check.
	 */
	config: ParametersConfig | undefined
}

export interface ExtractedParameterMetadata {
	/** Per-export flat label → config maps (the historic metadata shape). */
	functions: Record<string, Record<string, ParameterConfig>>
	/** Per-export recursive binding trees as flat leaf lists with structural paths. */
	bindings: Record<string, ParameterBinding[]>
	/** Shared-label conflicts across all exports in this file. */
	conflicts: ParameterConflict[]
	/** Static reachability per export (imports, labels, generation keys, uncertainty). */
	reachability: Record<string, ExportReachability>
	/**
	 * Every runtime export name declared by the module (`default` included,
	 * however default is spelled — `export default function`, `const f = …;
	 * export default f`, named function exports, value exports, re-exports).
	 * Type-only exports (interfaces, type aliases, `export type …`) are
	 * excluded because they have no runtime value. This is the static source
	 * of truth for export existence checks.
	 */
	exports: string[]
	/**
	 * Module specifiers of runtime `export * from '…'` statements (type-only
	 * star exports excluded). Empty unless `exports` contains the `*`
	 * sentinel; lets batch preflight resolve star-exported names statically
	 * (relative targets) instead of skipping export validation.
	 */
	starExports: string[]
	/**
	 * Library descriptors (`libraryParameterDescriptor('<pkg>', { … })` calls
	 * and equivalent `{ package, config }` object literals) exported by this
	 * module, resolved statically so CLI preflight can validate library
	 * buckets before the sculpt module is evaluated.
	 */
	libraryDescriptors: ExtractedLibraryDescriptor[]
	/**
	 * True when some export could statically be (or contain) a library
	 * descriptor this extractor cannot resolve — a re-export, a call result,
	 * an imported value, … — so the statically found descriptor set may be
	 * incomplete. Plain literal exports do not set this flag (they cannot be
	 * descriptors). Consumers must then resolve descriptors fully before
	 * validating library buckets — batch preflight evaluates module metadata
	 * once before phase 1 (or fails closed for library buckets when even
	 * that is impossible); single compiles fall back to the runtime check,
	 * which still runs before evaluation of the selected export and names
	 * the presets/params path.
	 */
	libraryDescriptorsOpaque: boolean
	/** File-wide JSDoc description blocks (leading JSDoc before an initial import). */
	notes: string[]
	/** Per-export JSDoc description blocks keyed by runtime export name (`default` included). */
	exportNotes: Record<string, string[]>
	/** Bucket field descriptors keyed by local declaration name, carried with packaged buckets. */
	buckets: Record<string, ParameterBucketDescriptor>
	/** Actionable discovery diagnostics (unsupported dynamic mounts, invalid bucket keys, …). */
	discoveryDiagnostics: string[]
}

/** Property label of a binding element: quoted/computed names resolve to their string; aliases keep the property name as label. */
function elementLabel(el: BindingElement, resolveConstant: (value: any) => any): string {
	const prop = el.getPropertyNameNode()
	if (!prop) return el.getName()
	switch (prop.getKind()) {
		case SyntaxKind.StringLiteral:
			return (prop as import('ts-morph').StringLiteral).getLiteralText()
		case SyntaxKind.NoSubstitutionTemplateLiteral:
			return (prop as import('ts-morph').NoSubstitutionTemplateLiteral).getLiteralText()
		case SyntaxKind.ComputedPropertyName: {
			const expr = (prop as import('ts-morph').ComputedPropertyName).getExpression()
			const evaluated = resolveConstant(expr)
			return typeof evaluated === 'string' ? evaluated : (evaluated?.raw ?? expr.getText())
		}
		default:
			return prop.getText()
	}
}

/** Apply a leading `// @group <path>` comment; empty segments inherit, bare `@group` pops one level. */
function nextGroup(el: Node, currentGroup: string): string {
	const leadingComments = el.getLeadingCommentRanges()
	if (!leadingComments) return currentGroup
	for (const c of leadingComments) {
		const m = c.getText().match(/@group\s*(.*)$/)
		if (!m) continue
		const pathText = m[1]!.trim()
		if (!pathText) {
			const parts = currentGroup ? currentGroup.split(' > ') : []
			parts.pop()
			return parts.join(' > ')
		}
		const segments = pathText.split('>').map((s: string) => s.trim())
		const currentParts = currentGroup ? currentGroup.split(' > ') : []
		const result: string[] = []
		for (let i = 0; i < segments.length; i++) result[i] = segments[i] || currentParts[i] || ''
		return result.filter((s) => s).join(' > ')
	}
	return currentGroup
}

/** Leading `// @unit <name>` comment (e.g. `@unit mm`) — part of a shared declaration's identity. */
function elementUnit(el: Node): string | undefined {
	for (const c of el.getLeadingCommentRanges() ?? []) {
		const m = c.getText().match(/@unit\s+(\S+)/)
		if (m) return m[1]
	}
	return undefined
}

/** Workspace directives: `@derived <expr>`, `@visibleWhen <expr>`, `@validate <expr> ;; <message>`, `@readonly`. */
function elementWorkspaceDirectives(el: Node): {
	derived?: string
	visibleWhen?: string
	validate?: { expression: string; message?: string }
	readOnly?: boolean
} {
	const out: {
		derived?: string
		visibleWhen?: string
		validate?: { expression: string; message?: string }
		readOnly?: boolean
	} = {}
	for (const c of el.getLeadingCommentRanges() ?? []) {
		const text = c.getText()
		const derived = text.match(/@derived\s+(.+)$/m)
		if (derived) out.derived = derived[1]!.trim()
		const visible = text.match(/@visibleWhen\s+(.+)$/m)
		if (visible) out.visibleWhen = visible[1]!.trim()
		const validate = text.match(/@validate\s+(.+)$/m)
		if (validate) {
			const [expr, ...rest] = validate[1]!.split(';;')
			out.validate = { expression: expr!.trim(), message: rest.join(';;').trim() || undefined }
		}
		if (/@readonly\b/.test(text)) out.readOnly = true
	}
	return out
}

/** Field caption from the first JSDoc summary line and help from additional prose. */
function fieldCaptionHelp(node: Node): { caption?: string; help?: string } {
	const docs = docsForNode(node)
	if (docs.length === 0) return {}
	const [first, ...rest] = docs
	const lines = first!.split('\n')
	const caption = lines[0]?.trim()
	const helpLines = [...lines.slice(1), ...rest].map((line) => line.trim())
	const help = helpLines.join('\n').trim()
	return {
		...(caption ? { caption } : {}),
		...(help ? { help } : {}),
	}
}

function leafConfig(
	initializer: Expression,
	resolveConstant: (value: any) => any,
	group: string | undefined,
	unit?: string,
	directives?: ReturnType<typeof elementWorkspaceDirectives>,
	captionHelp?: { caption?: string; help?: string },
	inferPlain = false
): ParameterConfig | undefined {
	const base = (
		config: ParameterConfig,
		directivesArg?: ReturnType<typeof elementWorkspaceDirectives>,
		captionHelpArg?: { caption?: string; help?: string }
	): ParameterConfig => {
		if (group) config.group = group
		if (unit) config.unit = unit
		if (captionHelpArg?.caption) config.caption = captionHelpArg.caption
		if (captionHelpArg?.help) config.help = captionHelpArg.help
		if (directivesArg?.derived) {
			config.derived = { expression: directivesArg.derived }
			config.readOnly = true
		}
		if (directivesArg?.visibleWhen) config.visibleWhen = directivesArg.visibleWhen
		if (directivesArg?.validate) config.validate = directivesArg.validate
		if (directivesArg?.readOnly) config.readOnly = true
		return config
	}
	if (
		initializer.getKind() === SyntaxKind.AsExpression ||
		initializer.getKind() === SyntaxKind.SatisfiesExpression
	) {
		const asExpr = initializer.asKindOrThrow(
			initializer.getKind() === SyntaxKind.AsExpression
				? SyntaxKind.AsExpression
				: SyntaxKind.SatisfiesExpression
		)
		const config: ParameterConfig = {
			default: resolveConstant(asExpr.getExpression()),
			type: 'Decimal',
			args: [],
		}
		const inner = base(config, directives, captionHelp)
		const typeNode = asExpr.getTypeNode()
		const typeRef = typeNode?.asKind(SyntaxKind.TypeReference)
		if (typeRef && typeNode!.getKind() === SyntaxKind.TypeReference) {
			inner.type = typeRef.getTypeName().getText()
			inner.args = typeRef.getTypeArguments().map(resolveConstant)
		} else if (typeNode?.getKind() === SyntaxKind.UnionType) {
			inner.type = 'Union'
			inner.args = typeNode.asKindOrThrow(SyntaxKind.UnionType).getTypeNodes().map(resolveConstant)
		} else if (typeNode) inner.type = typeNode.getText()
		return inner
	}
	// Plain inline/bucket scalar without a type assertion: infer the type
	// from the statically resolved default value (buckets always; inline
	// declarations stay opt-in via assertions/historic behavior).
	if (!inferPlain) return undefined
	const defaultValue = resolveConstant(initializer)
	if (isRawDefault(defaultValue)) return undefined
	const config: ParameterConfig = { default: defaultValue, type: 'Decimal', args: [] }
	if (typeof defaultValue === 'boolean') config.type = 'boolean'
	else if (typeof defaultValue === 'string') {
		config.type = 'Union'
		config.args = [defaultValue]
	} else if (Array.isArray(defaultValue)) {
		config.type = defaultValue.length === 3 ? 'Vector3' : 'Vector2'
	} else if (typeof defaultValue === 'number') {
		config.type = 'Decimal'
	} else if (defaultValue === null || typeof defaultValue !== 'number') return undefined
	return base(config, directives, captionHelp)
}

function collectBindings(
	elements: BindingElement[],
	exportName: string,
	path: string[],
	resolveConstant: (value: any) => any,
	out: ParameterBinding[],
	inheritedGroup = '',
	diagnostics?: string[]
): void {
	// Effective group threads down the recursion: a container's `@group`
	// directive applies to its whole subtree (children no longer fall back to
	// the structural path), while a leaf's directive additionally carries to
	// following siblings at the same level. A container directive must not
	// leak to siblings after the container.
	let currentGroup = inheritedGroup
	for (const el of elements) {
		if (el.getDotDotDotToken()) continue
		const label = elementLabel(el, resolveConstant)
		if (!isSafeModelSegment(label)) {
			diagnostics?.push(
				`${exportName}: unsafe parameter key "${label}" at ${[...path, label].join('.')} (property paths use safe identifier segments without dots)`
			)
			continue
		}
		const nameNode = el.getNameNode()
		const nested = nameNode.asKind(SyntaxKind.ObjectBindingPattern) as
			| ObjectBindingPattern
			| undefined
		if (nested) {
			const containerGroup = nextGroup(el, currentGroup)
			collectBindings(
				nested.getElements(),
				exportName,
				[...path, label],
				resolveConstant,
				out,
				containerGroup,
				diagnostics
			)
			continue
		}
		currentGroup = nextGroup(el, currentGroup)
		const initializer = el.getInitializer()
		if (!initializer) continue
		const group = currentGroup || (path.length > 0 ? path.join(' > ') : undefined)
		const captionHelp = fieldCaptionHelp(el)
		const config = leafConfig(
			initializer,
			resolveConstant,
			group,
			elementUnit(el),
			elementWorkspaceDirectives(el),
			captionHelp
		)
		if (!config) continue
		const caption = captionHelp.caption ?? label
		out.push({
			label: caption,
			caption,
			path: [...path, label],
			binding: el.getName(),
			exportName,
			config,
		})
	}
}

export interface ExportReachability {
	/** Label -> static status within this export ('active' unconditional, 'conditional' behind a branch). */
	labels: Record<string, 'active' | 'conditional'>
	/** Built-in generation keys this export can consume, with the same status split. */
	globals: Record<string, 'active' | 'conditional'>
	/** Local names of imports actually referenced from reachable code. */
	imports: string[]
	/** Module specifiers of referenced imports (unused imports stay absent here). */
	sources: string[]
	/** Derived expression labels declared by this export -> labels they read. */
	derived: Record<string, string[]>
	/** Namespaced library controls reached by calls to known library operations. */
	libraryLabels?: Record<string, 'active' | 'conditional'>
	/** True when opaque/dynamic calls prevent certainty — uncertain paths stay conditional. */
	uncertain: boolean
}

const MANUFACTURING_LIBRARY_PREFIX = 'lib:tsculpt/manufacturing:'
const FIT_SHARED_CONTROLS = [
	'Printer',
	'Material',
	'Fit',
	'Input allowance mode',
	'Input allowance per side',
	'Orientation',
	'Feature class',
] as const
// printThread/threadPair always default featureClass to 'thread' (or an
// explicit option), so shared Feature class is not consumed and must not be
// advertised as active reachability for them.
const THREAD_SHARED_CONTROLS = [
	'Printer',
	'Material',
	'Fit',
	'Input allowance mode',
	'Input allowance per side',
	'Orientation',
] as const
const COMPENSATION_CONTROLS = [
	'Compensation enabled',
	'XY shrinkage',
	'Z shrinkage',
	'Hole correction per side',
	'First-layer relief',
] as const
const MANUFACTURING_OPERATION_CONTROLS: Record<string, readonly string[]> = {
	matingPair: FIT_SHARED_CONTROLS,
	matingProfiles: FIT_SHARED_CONTROLS,
	matingSocketCutter: FIT_SHARED_CONTROLS,
	resolveMatingAllowance: FIT_SHARED_CONTROLS,
	resolveInputAllowance: FIT_SHARED_CONTROLS,
	printJoint: FIT_SHARED_CONTROLS,
	printThread: THREAD_SHARED_CONTROLS,
	threadPair: THREAD_SHARED_CONTROLS,
	fastenerSeat: FIT_SHARED_CONTROLS,
	captiveMechanism: FIT_SHARED_CONTROLS,
	splitToBuildVolume: FIT_SHARED_CONTROLS,
	splitBuildVolume: FIT_SHARED_CONTROLS,
	buildVolumeSplit: FIT_SHARED_CONTROLS,
	materialMassGrams: ['Material', 'Material density'],
	applyManufacturingCompensation: COMPENSATION_CONTROLS,
	compensateMesh: COMPENSATION_CONTROLS,
	correctedHoleSizeMm: ['Compensation enabled', 'Hole correction per side'],
	boreFrameMesh: ['Compensation enabled', 'Hole correction per side'],
	analyzePrintFeatures: [
		'Material',
		'Minimum wall',
		'Minimum wall guidance',
		'Minimum feature size',
	],
	drainCavities: ['Material', 'Minimum wall', 'Minimum wall guidance'],
}

const CURVED_BUILTINS = new Set([
	'sphere',
	'cylinder',
	'cone',
	'torus',
	'ellipsoid',
	'capsule3D',
	'hemisphere',
	'frustum',
	'circle',
	'ellipse',
	'annulus',
	'sector',
	'ringSector',
	'regularPolygon',
	'star',
	'slot',
	'bezier',
	'catmullRom',
	'bspline',
	'tube',
	'sweep',
	'rotateExtrude',
	'loft',
	'loftSolid',
	'guidedSweep',
	'textContour',
])
const CURVED_METHODS = new Set(['fillet', 'chamfer', 'twist', 'rotate'])
const ALL_GLOBALS = ['grain', 'tolerance', 'angleTolerance', 'maxEdgeLength', 'minEdgeLength']

function computeReachability(
	sourceFile: SourceFile,
	exportedFns: Record<string, FunctionExpression | ArrowFunction | FunctionDeclaration>,
	bindings: Record<string, ParameterBinding[]>,
	bucketHelpers: ReadonlySet<string> = new Set()
): Record<string, ExportReachability> {
	// Local helper functions reachable through plain calls.
	const localFns = new Map<string, FunctionExpression | ArrowFunction | FunctionDeclaration>()
	for (const stmt of sourceFile.getStatements()) {
		if (Node.isFunctionDeclaration(stmt) && stmt.getName()) localFns.set(stmt.getName()!, stmt)
		if (Node.isVariableStatement(stmt)) {
			for (const decl of stmt.getDeclarations()) {
				const init = decl.getInitializer()
				if (init && (Node.isArrowFunction(init) || Node.isFunctionExpression(init)))
					localFns.set(decl.getName(), init)
			}
		}
	}
	const importByLocal = new Map<string, string>()
	const namedExports = new Map<string, string>()
	const namespaces = new Set<string>()
	for (const decl of sourceFile.getImportDeclarations()) {
		const mod = decl.getModuleSpecifierValue()
		for (const named of decl.getNamedImports()) {
			const local = named.getAliasNode()?.getText() ?? named.getName()
			importByLocal.set(local, mod)
			namedExports.set(local, named.getName())
		}
		const namespace = decl.getNamespaceImport()?.getText()
		if (namespace) {
			importByLocal.set(namespace, mod)
			namespaces.add(namespace)
		}
		for (const def of decl.getDefaultImport() ? [decl.getDefaultImport()!] : [])
			importByLocal.set(def.getText(), mod)
	}

	type FitDisposition = 'fixed' | 'maybe' | 'none'
	const optionArgIndex: Record<string, number[]> = {
		matingPair: [1],
		matingProfiles: [1],
		matingSocketCutter: [1],
		splitToBuildVolume: [0, 1],
		splitBuildVolume: [0, 1],
		buildVolumeSplit: [0, 1],
	}
	const unwrapExpression = (node: Node): Node => {
		let current = node
		for (let depth = 0; depth < 16; depth++) {
			if (
				Node.isParenthesizedExpression(current) ||
				Node.isAsExpression(current) ||
				Node.isSatisfiesExpression(current) ||
				Node.isTypeAssertion(current) ||
				Node.isNonNullExpression(current)
			) {
				current = current.getExpression()
				continue
			}
			break
		}
		return current
	}
	const constInitializer = (identifier: Node, seen: Set<Node>): Node | undefined => {
		if (!Node.isIdentifier(identifier)) return undefined
		const name = identifier.getText()
		let scope: Node | undefined = identifier.getParent()
		while (scope) {
			if (Node.isBlock(scope) || Node.isSourceFile(scope)) {
				for (const statement of scope.getStatements()) {
					if (!Node.isVariableStatement(statement) || statement.getDeclarationKind() !== 'const')
						continue
					for (const declaration of statement.getDeclarations()) {
						if (declaration.getName() !== name) continue
						if (seen.has(declaration)) return undefined
						const initializer = declaration.getInitializer()
						if (!initializer) return undefined
						seen.add(declaration)
						return initializer
					}
				}
			}
			scope = scope.getParent()
		}
		return undefined
	}
	const resolveConstValue = (node: Node, seen: Set<Node>): Node => {
		const current = unwrapExpression(node)
		if (Node.isIdentifier(current)) {
			const initializer = constInitializer(current, seen)
			if (initializer) return resolveConstValue(initializer, seen)
		}
		return current
	}
	const definitelyDefined = (node: Node, seen: Set<Node>): boolean => {
		const current = resolveConstValue(node, seen)
		if (Node.isIdentifier(current)) {
			const name = current.getText()
			if (name === 'undefined') return false
			if (name in GLOBAL_CONSTANTS) return true
			return false
		}
		if (
			Node.isStringLiteral(current) ||
			Node.isNoSubstitutionTemplateLiteral(current) ||
			Node.isNumericLiteral(current) ||
			Node.isTemplateExpression(current) ||
			Node.isObjectLiteralExpression(current) ||
			Node.isArrayLiteralExpression(current) ||
			Node.isArrowFunction(current) ||
			Node.isFunctionExpression(current) ||
			Node.isClassExpression(current)
		)
			return true
		const kind = current.getKind()
		if (
			kind === SyntaxKind.TrueKeyword ||
			kind === SyntaxKind.FalseKeyword ||
			kind === SyntaxKind.RegularExpressionLiteral
		)
			return true
		if (kind === SyntaxKind.NullKeyword) return false
		if (Node.isConditionalExpression(current))
			return (
				definitelyDefined(current.getWhenTrue(), new Set(seen)) &&
				definitelyDefined(current.getWhenFalse(), new Set(seen))
			)
		if (Node.isBinaryExpression(current)) {
			const operator = current.getOperatorToken().getKind()
			if (operator === SyntaxKind.QuestionQuestionToken)
				return definitelyDefined(current.getRight(), new Set(seen))
			if (operator === SyntaxKind.BarBarToken)
				return definitelyDefined(current.getRight(), new Set(seen))
			return false
		}
		if (Node.isPrefixUnaryExpression(current)) {
			return (current.getOperatorToken() as number) !== SyntaxKind.VoidKeyword
		}
		return false
	}
	const spreadDisposition = (node: Node, seen: Set<Node>): FitDisposition => {
		const current = resolveConstValue(node, seen)
		if (Node.isObjectLiteralExpression(current)) return inspectOptionsObject(current, seen)
		if (Node.isConditionalExpression(current)) {
			const a = spreadDisposition(current.getWhenTrue(), new Set(seen))
			const b = spreadDisposition(current.getWhenFalse(), new Set(seen))
			if (a === 'none' && b === 'none') return 'none'
			if (a === 'fixed' && b === 'fixed') return 'fixed'
			return 'maybe'
		}
		return 'maybe'
	}
	const inspectOptionsObject = (obj: Node, seen: Set<Node>): FitDisposition => {
		if (!Node.isObjectLiteralExpression(obj) || seen.has(obj)) return 'none'
		seen.add(obj)
		let disposition: FitDisposition = 'none'
		for (const prop of obj.getProperties()) {
			if (Node.isSpreadAssignment(prop)) {
				const inner = spreadDisposition(prop.getExpression(), new Set(seen))
				if (inner !== 'none') disposition = inner
				continue
			}
			if (!Node.isPropertyAssignment(prop) && !Node.isShorthandPropertyAssignment(prop)) continue
			const name = prop
				.getNameNode()
				.getText()
				.replace(/^['"`]|['"`]$/g, '')
			if (name !== 'fit') continue
			const value = Node.isPropertyAssignment(prop) ? prop.getInitializer()! : prop.getNameNode()
			disposition = definitelyDefined(value, new Set()) ? 'fixed' : 'maybe'
		}
		return disposition
	}
	const fitDispositionForCall = (call: Node, operation: string): FitDisposition => {
		if (!Node.isCallExpression(call)) return 'none'
		const args = call.getArguments()
		const indexes = optionArgIndex[operation] ?? [0]
		let maybe = false
		let sawArgument = false
		for (const index of indexes) {
			if (args.length <= index) continue
			sawArgument = true
			const resolved = resolveConstValue(args[index]!, new Set())
			if (Node.isObjectLiteralExpression(resolved)) {
				const disposition = inspectOptionsObject(resolved, new Set())
				if (disposition !== 'none') return disposition
				continue
			}
			if (resolved.getKind() === SyntaxKind.NullKeyword) continue
			if (Node.isIdentifier(resolved) && resolved.getText() === 'undefined') continue
			maybe = true
		}
		return sawArgument && maybe ? 'maybe' : 'none'
	}
	const result: Record<string, ExportReachability> = {}
	for (const [exportName, fn] of Object.entries(exportedFns)) {
		const keyOfBinding = (b: ParameterBinding) => modelPathKey(b.path)
		const bindingByLocal = new Map<string, string[]>()
		for (const b of bindings[exportName] ?? []) {
			const key = keyOfBinding(b)
			for (const local of [b.binding, ...(b.localAliases ?? [])]) {
				if (!local) continue
				const list = bindingByLocal.get(local) ?? []
				if (!list.includes(key)) list.push(key)
				bindingByLocal.set(local, list)
			}
		}
		const knownLabels = (bindings[exportName] ?? []).map(keyOfBinding)
		const derived: Record<string, string[]> = {}
		for (const b of bindings[exportName] ?? []) {
			if (!b.config.derived) continue
			const key = keyOfBinding(b)
			derived[key] =
				b.config.derived.dependsOn ??
				expressionDependencies(b.config.derived.expression, knownLabels)
		}
		const reach: ExportReachability = {
			labels: {},
			globals: {},
			imports: [],
			sources: [],
			derived,
			libraryLabels: {},
			uncertain: false,
		}
		const visited = new Set<string>()
		const markLabel = (name: string, conditional: boolean) => {
			const labels = bindingByLocal.get(name)
			if (!labels) return
			const status = conditional ? 'conditional' : 'active'
			for (const label of labels) {
				if (reach.labels[label] !== 'active') reach.labels[label] = status
			}
		}
		const markManufacturing = (
			mod: string,
			operation: string,
			conditional: boolean,
			call?: Node
		) => {
			if (mod !== 'tsculpt' && mod !== '@tsculpt' && !mod.endsWith('/manufacturing')) return
			const controls = MANUFACTURING_OPERATION_CONTROLS[operation]
			if (!Array.isArray(controls)) return
			const localFit =
				call !== undefined ? fitDispositionForCall(call, operation) : ('none' as const)
			for (const label of controls) {
				const key = MANUFACTURING_LIBRARY_PREFIX + label
				if (label === 'Fit') {
					if (localFit === 'fixed') continue
					const status = conditional || localFit === 'maybe' ? 'conditional' : 'active'
					if (reach.libraryLabels![key] !== 'active') reach.libraryLabels![key] = status
					continue
				}
				if (reach.libraryLabels![key] !== 'active')
					reach.libraryLabels![key] = conditional ? 'conditional' : 'active'
			}
		}
		const markGlobal = (name: string, conditional: boolean) => {
			if (!ALL_GLOBALS.includes(name)) return
			if (reach.globals[name] !== 'active')
				reach.globals[name] = conditional ? 'conditional' : 'active'
		}
		const walk = (node: Node, conditional: boolean): void => {
			const kind = node.getKind()
			// Conditional contexts: branches/loop bodies/logical RHS.
			if (kind === SyntaxKind.IfStatement || kind === SyntaxKind.ConditionalExpression) {
				if (kind === SyntaxKind.ConditionalExpression) {
					const c = node as any
					walk(c.getCondition(), conditional)
					walk(c.getWhenTrue(), true)
					walk(c.getWhenFalse(), true)
				} else {
					// getChildren: [if, (, condition, ), then, else?, elseStatement?]
					// (forEachChild yields only the condition for IfStatement here).
					const children = node.getChildren()
					if (children[2]) walk(children[2], conditional)
					if (children[4]) walk(children[4], true)
					if (children[6]) walk(children[6], true)
				}
				return
			}
			if (kind === SyntaxKind.WhileStatement) {
				const children = node.getChildren()
				if (children[2]) walk(children[2], conditional)
				if (children[4]) walk(children[4], true)
				return
			}
			if (kind === SyntaxKind.DoStatement) {
				const children = node.getChildren()
				if (children[1]) walk(children[1], true)
				if (children[4]) walk(children[4], conditional)
				return
			}
			if (
				kind === SyntaxKind.ForStatement ||
				kind === SyntaxKind.ForInStatement ||
				kind === SyntaxKind.ForOfStatement
			) {
				// Init/condition/incrementor/iterator run at the enclosing
				// conditionality; only the body is conditional. Walking every
				// child at `conditional` first would let markLabel keep an
				// unconditional 'active' for body-only reads.
				const loop = node as any
				for (const part of [
					loop.getInitializer?.(),
					loop.getCondition?.(),
					loop.getIncrementor?.(),
					loop.getVariableDeclaration?.(),
					loop.getExpression?.(),
				])
					if (part) walk(part, conditional)
				const body = loop.getStatement?.()
				if (body) walk(body, true)
				return
			}
			if (kind === SyntaxKind.BinaryExpression) {
				const bin = node as any
				walk(bin.getLeft(), conditional)
				const op = bin.getOperatorToken().getKind()
				const rightConditional =
					op === SyntaxKind.AmpersandAmpersandToken || op === SyntaxKind.BarBarToken
				walk(bin.getRight(), conditional || rightConditional)
				return
			}
			if (Node.isCallExpression(node)) {
				const callee = node.getExpression()
				const isBucketCallee = (expr: Node): boolean => {
					const current = unwrapExpression(expr)
					if (Node.isIdentifier(current)) return bucketHelpers.has(current.getText())
					if (Node.isPropertyAccessExpression(current) && current.getName() === 'pick')
						return isBucketCallee(current.getExpression())
					if (Node.isCallExpression(current)) return isBucketCallee(current.getExpression())
					return false
				}
				if (Node.isIdentifier(callee)) {
					const name = callee.getText()
					const local = localFns.get(name)
					if (local && local !== (fn as any)) {
						const visitKey = `${name}:${conditional ? 'c' : 'a'}`
						if (!visited.has(visitKey) && !(visited.has(`${name}:a`) && conditional)) {
							visited.add(visitKey)
							const localBody = (local as any).getBody?.()
							if (localBody) walk(localBody, conditional)
						}
					} else if (importByLocal.has(name)) {
						if (!reach.imports.includes(name)) reach.imports.push(name)
						const mod = importByLocal.get(name)!
						if (!reach.sources.includes(mod)) reach.sources.push(mod)
						if (CURVED_BUILTINS.has(name)) for (const g of ALL_GLOBALS) markGlobal(g, conditional)
						// Opaque library calls: retain as conditional/uncertain rather than dropping.
						if (
							mod !== 'tsculpt' &&
							mod !== '@tsculpt' &&
							!bucketHelpers.has(name) &&
							!isBucketCallee(callee)
						)
							reach.uncertain = true
						const operation = namedExports.get(name)
						if (operation) markManufacturing(mod, operation, conditional, node)
					} else if (CURVED_BUILTINS.has(name)) {
						for (const g of ALL_GLOBALS) markGlobal(g, conditional)
					} else if (bucketHelpers.has(name)) {
						// Parameter bucket mount call: fields are tracked through
						// their input bindings, not as an opaque call.
					} else if (
						!localFns.has(name) &&
						!['Math', 'Number', 'Object', 'Array', 'parseFloat', 'parseInt', 'isFinite'].includes(
							name
						)
					) {
						// Unknown/dynamic callee (parameter callback, computed member, …).
						if (!bindingByLocal.has(name)) reach.uncertain = true
					}
				} else if (Node.isPropertyAccessExpression(callee)) {
					const method = callee.getName()
					if (CURVED_METHODS.has(method)) for (const g of ALL_GLOBALS) markGlobal(g, conditional)
					const obj = callee.getExpression()
					if (Node.isIdentifier(obj) && importByLocal.has(obj.getText())) {
						const mod = importByLocal.get(obj.getText())!
						if (namespaces.has(obj.getText())) markManufacturing(mod, method, conditional, node)
						if (!reach.sources.includes(mod)) reach.sources.push(mod)
						if (!isBucketCallee(callee)) reach.uncertain = true
					}
				} else if (!isBucketCallee(callee)) {
					reach.uncertain = true
				}
				// Still walk arguments (and a non-local callee expression).
				node.forEachChild((c) => {
					if (c !== callee) walk(c, conditional)
				})
				if (!Node.isIdentifier(callee)) walk(callee, conditional)
				return
			}
			if (Node.isPropertyAccessExpression(node)) {
				const obj = node.getExpression()
				if (Node.isIdentifier(obj) && obj.getText() === 'generation')
					markGlobal(node.getName(), conditional)
			}
			if (Node.isIdentifier(node)) {
				markLabel(node.getText(), conditional)
				const mod = importByLocal.get(node.getText())
				if (mod) {
					if (!reach.imports.includes(node.getText())) reach.imports.push(node.getText())
					if (!reach.sources.includes(mod)) reach.sources.push(mod)
				}
				if (CURVED_BUILTINS.has(node.getText())) {
					/* referenced curved builtin */
				}
				return
			}
			node.forEachChild((c) => walk(c, conditional))
		}
		const body = (fn as FunctionDeclaration).getBody
			? (fn as FunctionDeclaration).getBody()
			: undefined
		if (body) walk(body, false)
		result[exportName] = reach
	}
	return result
}

/**
 * The single recursive binding-tree extraction shared by the Vite plugin and
 * the CLI compiler. Flat parameters are leaves at the top level; nested
 * object patterns become structural path segments (and, absent an explicit
 * `// @group`, the presentation group). Conflicts are computed across every
 * export in the file by exact label.
 */
/** Parse the description part of one JSDoc block, leaving structured tags to TypeScript. */
function jsDocBlockDescription(text: string): string | undefined {
	const trimmed = text.trim()
	if (!trimmed.startsWith('/**') || !trimmed.endsWith('*/') || trimmed.length < 5) return undefined
	const body = trimmed.slice(3, -2).replace(/\r\n?/g, '\n')
	const cleaned = body.split('\n').map((line, index) => {
		if (index === 0) return line.startsWith(' ') ? line.slice(1) : line
		const match = line.match(/^[ \t]*\*( ?)(.*)$/)
		return match ? (match[2] ?? '') : line
	})
	const tagIndex = cleaned.findIndex((line) => /^\s*@[A-Za-z][\w-]*/.test(line))
	const description = (tagIndex === -1 ? cleaned : cleaned.slice(0, tagIndex)).join('\n')
	const normalized = normalizeNoteMarkdown(description)
	return normalized || undefined
}

function docsForNode(node: Node | undefined): string[] {
	if (!node) return []
	const anyNode = node as any
	if (typeof anyNode.getJsDocs === 'function') {
		const parsed = (anyNode.getJsDocs() as Node[])
			.map((doc) => jsDocBlockDescription(doc.getText()))
			.filter((entry): entry is string => entry !== undefined)
		if (parsed.length > 0) return parsed
	}
	if (typeof anyNode.getLeadingCommentRanges === 'function') {
		return (anyNode.getLeadingCommentRanges() as { getText(): string }[])
			.map((range) => jsDocBlockDescription(range.getText()))
			.filter((entry): entry is string => entry !== undefined)
	}
	return []
}

/** Resolve documentation attached to an export/declaration, following local aliases. */
function declarationDocs(node: Node | undefined): string[] {
	const seen = new Set<Node>()
	let current = node
	while (current && !seen.has(current)) {
		seen.add(current)
		const direct = docsForNode(current)
		if (direct.length > 0) return direct
		if (Node.isVariableDeclaration(current)) {
			const statement = current.getVariableStatement()
			if (statement) {
				const statementDocs = docsForNode(statement)
				if (statementDocs.length > 0) return statementDocs
			}
			const initializer = current.getInitializer()
			if (initializer && Node.isIdentifier(initializer)) {
				current = initializer
				continue
			}
		}
		if (Node.isIdentifier(current)) {
			const declaration = current.getSymbol()?.getValueDeclaration()
			if (
				declaration &&
				declaration !== current &&
				declaration.getSourceFile() === current.getSourceFile()
			) {
				current = declaration
				continue
			}
		}
		if (Node.isExportAssignment(current)) {
			const expression = current.getExpression()
			if (expression) {
				current = expression
				continue
			}
		}
		if (Node.isAsExpression(current) || Node.isParenthesizedExpression(current)) {
			current = current.getExpression()
			continue
		}
		break
	}
	return []
}

function topLevelDeclarations(sourceFile: SourceFile): Map<string, Node> {
	const map = new Map<string, Node>()
	for (const stmt of sourceFile.getStatements()) {
		if (
			Node.isFunctionDeclaration(stmt) ||
			Node.isClassDeclaration(stmt) ||
			Node.isEnumDeclaration(stmt)
		) {
			const name = stmt.getName?.()
			if (name) map.set(name, stmt)
		} else if (Node.isVariableStatement(stmt)) {
			for (const declaration of stmt.getDeclarations()) {
				map.set(declaration.getName(), declaration)
			}
		}
	}
	return map
}

/** File-wide JSDoc blocks precede an initial import; an import-free first model owns its blocks. */
function collectFileNotes(sourceFile: SourceFile): string[] {
	const first = sourceFile.getStatements()[0]
	return first && Node.isImportDeclaration(first) ? docsForNode(first) : []
}

/** Per-export JSDoc blocks, preferring export-site docs over the exposed local declaration. */
function collectExportNotes(sourceFile: SourceFile): Record<string, string[]> {
	const out: Record<string, string[]> = Object.create(null)
	const locals = topLevelDeclarations(sourceFile)
	const localDocs = (name: string) => {
		const local = locals.get(name)
		return local ? declarationDocs(local) : []
	}
	for (const stmt of sourceFile.getStatements()) {
		if (Node.isImportDeclaration(stmt)) continue
		if (Node.isExportDeclaration(stmt)) {
			if (stmt.isTypeOnly()) continue
			const stmtDocs = docsForNode(stmt)
			const hasModule = Boolean(stmt.getModuleSpecifier())
			for (const named of stmt.getNamedExports()) {
				if (named.isTypeOnly()) continue
				const exported = named.getAliasNode()?.getText() ?? named.getName()
				let docs = docsForNode(named)
				if (docs.length === 0) docs = stmtDocs
				if (docs.length === 0 && !hasModule) docs = localDocs(named.getName())
				if (docs.length > 0) out[exported] = docs
			}
			const namespace = stmt.getNamespaceExport()
			if (namespace && stmtDocs.length > 0 && !out[namespace.getName()]) {
				out[namespace.getName()] = stmtDocs
			}
			continue
		}
		if (Node.isExportAssignment(stmt)) {
			let docs = docsForNode(stmt)
			if (docs.length === 0) docs = declarationDocs(stmt.getExpression())
			if (docs.length === 0 && Node.isIdentifier(stmt.getExpression())) {
				docs = localDocs(stmt.getExpression().getText())
			}
			if (docs.length > 0) out.default = docs
			continue
		}
		if (isTypeOnlyDeclaration(stmt)) continue
		const anyStmt = stmt as any
		if (typeof anyStmt.hasModifier !== 'function') continue
		if (!anyStmt.hasModifier(SyntaxKind.ExportKeyword)) continue
		const isDefault = anyStmt.hasModifier(SyntaxKind.DefaultKeyword)
		if (
			Node.isFunctionDeclaration(stmt) ||
			Node.isClassDeclaration(stmt) ||
			Node.isEnumDeclaration(stmt)
		) {
			const name = isDefault ? 'default' : stmt.getName?.()
			if (name) {
				const docs = declarationDocs(stmt)
				if (docs.length > 0) out[name] = docs
			}
			continue
		}
		if (Node.isVariableStatement(stmt)) {
			const stmtDocs = docsForNode(stmt)
			for (const declaration of stmt.getDeclarations()) {
				const docs = stmtDocs.length > 0 ? stmtDocs : declarationDocs(declaration)
				if (docs.length > 0) out[declaration.getName()] = docs
			}
		}
	}
	return out
}

interface BucketDefinition {
	name: string
	/** Fields keyed by property name; config carries default/type/args/unit/caption/help. */
	fields: Map<string, ParameterConfig>
}

interface BucketModule {
	local: Map<string, BucketDefinition>
	exports: Map<string, BucketDefinition>
	descriptors: Record<string, ParameterBucketDescriptor>
}

interface BucketExtractionContext {
	filePath?: string
	factoryLocals: Set<string>
	localBuckets: Map<string, BucketDefinition>
	imports: Map<string, { specifier: string; importedName: string; defaultImport?: boolean }>
	diagnostics: string[]
	loadModule: (specifier: string, fromFile?: string) => BucketModule | undefined
}

const bucketModuleCache = new Map<string, BucketModule>()

function unwrapParameterExpression(node: Node): Node {
	let current = node
	for (let depth = 0; depth < 12; depth++) {
		if (
			Node.isParenthesizedExpression(current) ||
			Node.isAsExpression(current) ||
			Node.isSatisfiesExpression(current) ||
			Node.isNonNullExpression(current) ||
			Node.isTypeAssertion(current)
		) {
			current = current.getExpression()
			continue
		}
		break
	}
	return current
}

function propertyNameText(
	nameNode: Node,
	resolveConstant: (value: any) => any
): string | undefined {
	if (Node.isIdentifier(nameNode)) return nameNode.getText()
	if (Node.isStringLiteral(nameNode) || Node.isNoSubstitutionTemplateLiteral(nameNode))
		return nameNode.getLiteralText()
	if (Node.isComputedPropertyName(nameNode)) {
		const evaluated = resolveConstant(nameNode.getExpression())
		return typeof evaluated === 'string' ? evaluated : undefined
	}
	return undefined
}

function bucketFactoryLocalNames(sourceFile: SourceFile): Set<string> {
	const names = new Set<string>(['parameterBucket'])
	for (const decl of sourceFile.getImportDeclarations()) {
		const moduleName = decl.getModuleSpecifierValue()
		if (
			moduleName !== 'tsculpt' &&
			moduleName !== '@tsculpt' &&
			moduleName !== 'tsculpt/core' &&
			!moduleName.endsWith('/tsculpt')
		)
			continue
		for (const named of decl.getNamedImports()) {
			if (named.getName() === 'parameterBucket')
				names.add(named.getAliasNode()?.getText() ?? named.getName())
		}
	}
	return names
}

function parseBucketObjectLiteral(
	obj: Node,
	resolveConstant: (value: any) => any,
	bucketName: string,
	diagnostics: string[]
): Map<string, ParameterConfig> {
	const fields = new Map<string, ParameterConfig>()
	if (!Node.isObjectLiteralExpression(obj)) {
		diagnostics.push(
			`${bucketName}: parameterBucket requires a statically written object literal of field defaults`
		)
		return fields
	}
	let currentGroup = ''
	for (const prop of obj.getProperties()) {
		if (!Node.isPropertyAssignment(prop)) {
			diagnostics.push(
				`${bucketName}: parameterBucket fields must be plain property assignments (no spread/shorthand/method)`
			)
			continue
		}
		const key = propertyNameText(prop.getNameNode(), resolveConstant)
		if (key === undefined || !isSafeParameterKey(key)) {
			diagnostics.push(
				`${bucketName}: bucket key "${key ?? prop.getName()}" must be a safe identifier segment`
			)
			continue
		}
		const initializer = prop.getInitializer()
		if (!initializer) continue
		currentGroup = nextGroup(prop, currentGroup)
		const captionHelp = fieldCaptionHelp(prop)
		const config = leafConfig(
			initializer,
			resolveConstant,
			currentGroup || undefined,
			elementUnit(prop),
			elementWorkspaceDirectives(prop),
			captionHelp,
			true
		)
		if (!config) {
			diagnostics.push(`${bucketName}: cannot statically resolve default for field "${key}"`)
			continue
		}
		if (fields.has(key)) diagnostics.push(`${bucketName}: duplicate bucket field "${key}"`)
		fields.set(key, config)
	}
	return fields
}

function makeBucketModule(
	sourceFile: SourceFile,
	filePath: string | undefined,
	loadModule: (specifier: string, fromFile?: string) => BucketModule | undefined,
	diagnostics: string[]
): BucketModule {
	const resolveConstant = constantResolver(sourceFile)
	const factoryLocals = bucketFactoryLocalNames(sourceFile)
	const local = new Map<string, BucketDefinition>()
	const imports = new Map<
		string,
		{ specifier: string; importedName: string; defaultImport?: boolean }
	>()
	for (const decl of sourceFile.getImportDeclarations()) {
		const specifier = decl.getModuleSpecifierValue()
		for (const named of decl.getNamedImports()) {
			const localName = named.getAliasNode()?.getText() ?? named.getName()
			imports.set(localName, { specifier, importedName: named.getName() })
		}
		const def = decl.getDefaultImport()
		if (def) imports.set(def.getText(), { specifier, importedName: 'default', defaultImport: true })
		const ns = decl.getNamespaceImport()
		if (ns) imports.set(ns.getText(), { specifier, importedName: '*' })
	}
	const ctx: BucketExtractionContext = {
		filePath,
		factoryLocals,
		localBuckets: local,
		imports,
		diagnostics,
		loadModule,
	}
	const resolving = new Set<string>()

	const resolveBucketDef = (expression: Node, seen: Set<Node>): BucketDefinition | undefined => {
		const node = unwrapParameterExpression(expression)
		if (seen.has(node)) return undefined
		seen.add(node)
		if (Node.isIdentifier(node)) {
			const name = node.getText()
			const cached = local.get(name)
			if (cached) return cached
			const imp = imports.get(name)
			if (imp && !factoryLocals.has(name)) {
				const mod = loadModule(imp.specifier, filePath)
				if (mod) {
					const imported =
						imp.importedName === '*'
							? undefined
							: imp.defaultImport
								? mod.exports.get('default')
								: mod.exports.get(imp.importedName)
					if (imported) {
						local.set(name, imported)
						return imported
					}
				}
			}
			const declaration = node.getSymbol()?.getValueDeclaration()
			if (declaration && Node.isVariableDeclaration(declaration)) {
				const initializer = declaration.getInitializer()
				if (initializer) return resolveBucketDef(initializer, seen)
			}
			return undefined
		}
		if (Node.isPropertyAccessExpression(node) && node.getName() === 'pick') {
			const target = resolveBucketDef(node.getExpression(), seen)
			if (!target) return undefined
			// handled by caller (pick is a call expression)
			return target
		}
		if (Node.isCallExpression(node)) {
			const callee = node.getExpression()
			if (Node.isPropertyAccessExpression(callee) && callee.getName() === 'pick') {
				const base = resolveBucketDef(callee.getExpression(), seen)
				if (!base) return undefined
				const picked = new Map<string, ParameterConfig>()
				const args = node.getArguments()
				if (args.length === 0) {
					diagnostics.push(`${base.name}: projection pick(...) requires at least one key`)
					return { name: base.name, fields: picked }
				}
				for (const arg of args) {
					const value = resolveConstant(unwrapParameterExpression(arg))
					if (typeof value !== 'string') {
						diagnostics.push(`${base.name}: projection pick(...) keys must be string literals`)
						continue
					}
					const field = base.fields.get(value)
					if (!field) {
						diagnostics.push(
							`${base.name}: projection pick("${value}") references an unknown bucket field`
						)
						continue
					}
					picked.set(value, field)
				}
				return { name: `${base.name}.pick(${[...picked.keys()].join(',')})`, fields: picked }
			}
			if (Node.isIdentifier(callee)) {
				const name = callee.getText()
				if (ctx.factoryLocals.has(name)) {
					const args = node.getArguments()
					if (args[0]) {
						return {
							name,
							fields: parseBucketObjectLiteral(
								unwrapParameterExpression(args[0]),
								resolveConstant,
								name,
								diagnostics
							),
						}
					}
				}
			}
			return undefined
		}
		return undefined
	}

	// Collect top-level const bucket declarations first so mutual references
	// resolve regardless of order.
	for (const stmt of sourceFile.getStatements()) {
		if (!Node.isVariableStatement(stmt)) continue
		for (const decl of stmt.getDeclarations()) {
			const init = decl.getInitializer()
			if (!init) continue
			const name = decl.getName()
			const unwrapped = unwrapParameterExpression(init)
			if (
				Node.isCallExpression(unwrapped) &&
				Node.isIdentifier(unwrapped.getExpression()) &&
				factoryLocals.has(unwrapped.getExpression().getText())
			) {
				if (resolving.has(name)) continue
				resolving.add(name)
				const def = resolveBucketDef(init, new Set())
				if (def) local.set(name, { ...def, name })
				resolving.delete(name)
			}
		}
	}
	// Resolve imported bucket bindings ahead of function mounts.
	for (const [localName, imp] of imports) {
		if (local.has(localName) || factoryLocals.has(localName)) continue
		if (
			imp.specifier === 'tsculpt' ||
			imp.specifier === '@tsculpt' ||
			imp.specifier.startsWith('node:')
		)
			continue
		const mod = loadModule(imp.specifier, filePath)
		if (!mod) continue
		const imported =
			imp.importedName === '*'
				? undefined
				: imp.defaultImport
					? mod.exports.get('default')
					: mod.exports.get(imp.importedName)
		if (imported) local.set(localName, imported)
	}
	// Resolve aliases/projections assigned to top-level consts.
	for (const stmt of sourceFile.getStatements()) {
		if (!Node.isVariableStatement(stmt)) continue
		for (const decl of stmt.getDeclarations()) {
			const name = decl.getName()
			if (local.has(name)) continue
			const init = decl.getInitializer()
			if (!init) continue
			const def = resolveBucketDef(init, new Set())
			if (def) local.set(name, def)
		}
	}

	const exportsMap = new Map<string, BucketDefinition>()
	for (const stmt of sourceFile.getStatements()) {
		if (!Node.isVariableStatement(stmt)) continue
		const exported = stmt
			.getModifiers()
			.some((modifier) => modifier.getKind() === SyntaxKind.ExportKeyword)
		if (!exported) continue
		for (const decl of stmt.getDeclarations()) {
			const name = decl.getName()
			const def = local.get(name)
			if (def) exportsMap.set(name, def)
		}
	}
	for (const [name, decls] of sourceFile.getExportedDeclarations()) {
		for (const decl of decls) {
			if (Node.isVariableDeclaration(decl)) {
				const localName = decl.getName()
				const def = local.get(localName)
				if (def) exportsMap.set(name, def)
				else {
					const init = decl.getInitializer()
					if (init) {
						const resolved = resolveBucketDef(init, new Set())
						if (resolved) exportsMap.set(name, resolved)
					}
				}
			}
		}
	}
	for (const stmt of sourceFile.getStatements()) {
		if (Node.isExportDeclaration(stmt)) {
			if (stmt.isTypeOnly()) continue
			for (const named of stmt.getNamedExports()) {
				if (named.isTypeOnly()) continue
				const localName = named.getName()
				const exportedName = named.getAliasNode()?.getText() ?? localName
				const def = local.get(localName)
				if (def) exportsMap.set(exportedName, def)
			}
		}
		if (Node.isExportAssignment(stmt)) {
			const expr = unwrapParameterExpression(stmt.getExpression())
			if (Node.isIdentifier(expr)) {
				const def = local.get(expr.getText())
				if (def) exportsMap.set('default', def)
			} else {
				const def = resolveBucketDef(expr, new Set())
				if (def) exportsMap.set('default', def)
			}
		}
	}
	// Pick up runtime-carried descriptors (e.g. transformed/packaged modules
	// whose source type assertions and JSDoc are erased).
	const parseDescriptorValue = (expr: Node): unknown => {
		const node = unwrapParameterExpression(expr)
		if (Node.isCallExpression(node)) {
			const callee = node.getExpression()
			if (
				Node.isPropertyAccessExpression(callee) &&
				callee.getExpression().getText() === 'JSON' &&
				callee.getName() === 'parse'
			) {
				const arg = node.getArguments()[0]
				if (arg && Node.isStringLiteral(arg)) {
					try {
						return JSON.parse(arg.getLiteralText())
					} catch {
						return undefined
					}
				}
			}
		}
		if (Node.isObjectLiteralExpression(node) || Node.isArrayLiteralExpression(node)) {
			const literalFromNode = (valueNode: Node): unknown => {
				const current = unwrapParameterExpression(valueNode)
				if (Node.isObjectLiteralExpression(current)) {
					const out: Record<string, unknown> = {}
					for (const prop of current.getProperties()) {
						if (!Node.isPropertyAssignment(prop)) continue
						const key = propertyNameText(prop.getNameNode(), resolveConstant)
						if (key === undefined) continue
						const init = prop.getInitializer()
						if (init) out[key] = literalFromNode(init)
					}
					return out
				}
				if (Node.isArrayLiteralExpression(current))
					return current.getElements().map((element) => literalFromNode(element))
				if (Node.isStringLiteral(current)) return current.getLiteralText()
				if (Node.isNumericLiteral(current)) return Number(current.getLiteralText())
				if (current.getText() === 'true') return true
				if (current.getText() === 'false') return false
				if (current.getText() === 'null') return null
				if (current.getText() === 'undefined') return undefined
				if (
					Node.isPrefixUnaryExpression(current) &&
					current.getOperatorToken() === SyntaxKind.MinusToken
				) {
					const inner = literalFromNode(current.getOperand())
					return typeof inner === 'number' ? -inner : undefined
				}
				const raw = resolveConstant(current)
				return isRawDefault(raw) ? undefined : raw
			}
			return literalFromNode(node)
		}
		if (Node.isStringLiteral(node)) {
			try {
				return JSON.parse(node.getLiteralText())
			} catch {
				return node.getLiteralText()
			}
		}
		return undefined
	}
	const applyDescriptor = (name: string, descriptor: unknown): void => {
		if (!descriptor || typeof descriptor !== 'object') return
		const fields = (descriptor as ParameterBucketDescriptor).fields
		if (!fields || typeof fields !== 'object') return
		const target = local.get(name)
		if (!target) return
		for (const [key, config] of Object.entries(fields)) {
			if (config && typeof config === 'object') target.fields.set(key, { ...config })
		}
	}
	for (const stmt of sourceFile.getStatements()) {
		const visit = (node: Node): void => {
			if (Node.isBinaryExpression(node)) {
				const left = unwrapParameterExpression(node.getLeft())
				if (
					Node.isPropertyAccessExpression(left) &&
					left.getName() === 'descriptor' &&
					Node.isIdentifier(unwrapParameterExpression(left.getExpression()))
				) {
					const bucketName = unwrapParameterExpression(left.getExpression()).getText()
					applyDescriptor(bucketName, parseDescriptorValue(node.getRight()))
				}
			}
			if (Node.isCallExpression(node)) {
				const callee = node.getExpression()
				if (
					Node.isPropertyAccessExpression(callee) &&
					callee.getExpression().getText() === 'Object' &&
					callee.getName() === 'defineProperty'
				) {
					const [targetArg, keyArg, optionsArg] = node.getArguments()
					if (
						targetArg &&
						Node.isIdentifier(unwrapParameterExpression(targetArg)) &&
						keyArg &&
						Node.isStringLiteral(keyArg) &&
						keyArg.getLiteralText() === 'descriptor' &&
						optionsArg &&
						Node.isObjectLiteralExpression(unwrapParameterExpression(optionsArg))
					) {
						const options = unwrapParameterExpression(optionsArg) as any
						const valueProp = options.getProperty?.('value')
						const initializer = valueProp?.getInitializer?.()
						if (initializer) {
							applyDescriptor(
								unwrapParameterExpression(targetArg).getText(),
								parseDescriptorValue(initializer)
							)
						}
					}
				}
			}
			node.forEachChild(visit)
		}
		visit(stmt)
	}

	const descriptors: Record<string, ParameterBucketDescriptor> = {}
	for (const [name, def] of local) {
		descriptors[name] = {
			fields: Object.fromEntries([...def.fields.entries()].map(([key, cfg]) => [key, { ...cfg }])),
		}
	}
	return { local, exports: exportsMap, descriptors }
}

function resolveBucketModuleFile(specifier: string, fromFile?: string): string | undefined {
	const baseDir = fromFile ? dirname(fromFile) : process.cwd()
	const candidates: string[] = []
	const addCandidates = (base: string): void => {
		candidates.push(
			base,
			`${base}.ts`,
			`${base}.tsx`,
			`${base}.mts`,
			`${base}.js`,
			`${base}.mjs`,
			`${base}.cjs`,
			resolve(base, 'index.ts'),
			resolve(base, 'index.tsx'),
			resolve(base, 'index.js'),
			resolve(base, 'index.mjs')
		)
		if (base.endsWith('.js'))
			candidates.push(
				`${base.slice(0, -3)}.ts`,
				`${base.slice(0, -3)}.tsx`,
				`${base.slice(0, -3)}.mts`
			)
	}
	if (specifier.startsWith('.') || isAbsolute(specifier)) {
		addCandidates(resolve(baseDir, specifier))
	} else {
		let dir = baseDir
		for (let depth = 0; depth < 12; depth++) {
			addCandidates(resolve(dir, 'node_modules', specifier))
			const parent = dirname(dir)
			if (parent === dir) break
			dir = parent
		}
	}
	for (const candidate of candidates) {
		try {
			if (existsSync(candidate) && statSync(candidate).isFile()) return candidate
		} catch {
			// ignore
		}
	}
	return undefined
}

function loadBucketModule(
	specifier: string,
	fromFile: string | undefined,
	diagnostics: string[]
): BucketModule | undefined {
	const resolved = resolveBucketModuleFile(specifier, fromFile)
	if (!resolved) return undefined
	const cached = bucketModuleCache.get(resolved)
	if (cached) return cached
	let text: string
	try {
		text = readFileSync(resolved, 'utf-8')
	} catch {
		return undefined
	}
	const project = new Project()
	const sourceFile = project.createSourceFile(resolved, text, { overwrite: true })
	const mod = makeBucketModule(
		sourceFile,
		resolved,
		(childSpecifier, childFrom) => loadBucketModule(childSpecifier, childFrom, diagnostics),
		diagnostics
	)
	bucketModuleCache.set(resolved, mod)
	return mod
}

function callArgumentPath(
	argNode: Node,
	localPathMap: Map<string, string[]>,
	rootRestLocals: Set<string>
): string[] | undefined {
	const node = unwrapParameterExpression(argNode)
	if (!Node.isIdentifier(node)) return undefined
	const name = node.getText()
	if (rootRestLocals.has(name)) return []
	const path = localPathMap.get(name)
	return path ? [...path] : undefined
}

function findDestructuredFieldLocals(callNode: Node): {
	varName?: string
	localsByField: Map<string, string>
} {
	const out: { varName?: string; localsByField: Map<string, string> } = {
		localsByField: new Map<string, string>(),
	}
	let parent = callNode.getParent()
	while (parent && (Node.isParenthesizedExpression(parent) || Node.isAsExpression(parent)))
		parent = parent.getParent()
	if (!parent || !Node.isVariableDeclaration(parent)) return out
	const initializer = parent.getInitializer()
	if (!initializer || unwrapParameterExpression(initializer) !== callNode) return out
	const nameNode = parent.getNameNode()
	if (Node.isIdentifier(nameNode)) {
		out.varName = nameNode.getText()
		return out
	}
	if (Node.isObjectBindingPattern(nameNode)) {
		for (const el of nameNode.getElements()) {
			if (el.getDotDotDotToken()) continue
			const prop = el.getPropertyNameNode()
			const key = prop
				? Node.isIdentifier(prop)
					? prop.getText()
					: Node.isStringLiteral(prop)
						? prop.getLiteralText()
						: undefined
				: el.getName()
			if (!key) continue
			const localName = Node.isIdentifier(el.getNameNode()) ? el.getName() : undefined
			if (localName) out.localsByField.set(key, localName)
		}
	}
	return out
}

function extractParameterBucketsForFunction(
	fnName: string,
	fn: FunctionExpression | ArrowFunction | FunctionDeclaration,
	bindingPattern: ObjectBindingPattern,
	bucketCtx: BucketExtractionContext,
	leaves: ParameterBinding[],
	diagnostics: string[]
): void {
	const resolveConstant = constantResolver(fn.getSourceFile())
	const localPathMap = new Map<string, string[]>()
	const rootRestLocals = new Set<string>()
	const walkPattern = (elements: BindingElement[], prefix: string[]): void => {
		for (const el of elements) {
			if (el.getDotDotDotToken()) {
				if (Node.isIdentifier(el.getNameNode())) rootRestLocals.add(el.getNameNode().getText())
				continue
			}
			const key = elementLabel(el, resolveConstant)
			const path = [...prefix, key]
			const nameNode = el.getNameNode()
			if (Node.isObjectBindingPattern(nameNode)) {
				walkPattern(nameNode.getElements(), path)
			} else if (Node.isIdentifier(nameNode)) {
				localPathMap.set(nameNode.getText(), path)
			}
		}
	}
	walkPattern(bindingPattern.getElements(), [])

	const resolveBucketCallee = (
		expression: Node,
		seen = new Set<Node>()
	): BucketDefinition | undefined => {
		const node = unwrapParameterExpression(expression)
		if (seen.has(node)) return undefined
		seen.add(node)
		if (Node.isIdentifier(node)) {
			const name = node.getText()
			const top = bucketCtx.localBuckets.get(name)
			if (top) return top
			const imp = bucketCtx.imports.get(name)
			if (imp && !bucketCtx.factoryLocals.has(name)) {
				const mod = bucketCtx.loadModule(imp.specifier, bucketCtx.filePath)
				if (mod) {
					const imported =
						imp.importedName === '*'
							? undefined
							: imp.defaultImport
								? mod.exports.get('default')
								: mod.exports.get(imp.importedName)
					if (imported) {
						bucketCtx.localBuckets.set(name, imported)
						return imported
					}
				}
			}
			const declaration = node.getSymbol()?.getValueDeclaration()
			if (declaration && Node.isVariableDeclaration(declaration)) {
				const initializer = declaration.getInitializer()
				if (initializer) return resolveBucketCallee(initializer, seen)
			}
			return undefined
		}
		if (Node.isCallExpression(node)) {
			const callee = node.getExpression()
			if (Node.isPropertyAccessExpression(callee) && callee.getName() === 'pick') {
				const base = resolveBucketCallee(callee.getExpression(), seen)
				if (!base) return undefined
				const picked = new Map<string, ParameterConfig>()
				const args = node.getArguments()
				if (args.length === 0) {
					diagnostics.push(
						`${fnName}: parameter bucket projection pick(...) on "${base.name}" requires at least one key`
					)
					return { name: base.name, fields: picked }
				}
				for (const arg of args) {
					const value = resolveConstant(unwrapParameterExpression(arg))
					if (typeof value !== 'string') {
						diagnostics.push(
							`${fnName}: projection pick(...) on "${base.name}" must use string-literal keys`
						)
						continue
					}
					const field = base.fields.get(value)
					if (!field) {
						diagnostics.push(
							`${fnName}: projection pick("${value}") on "${base.name}" references an unknown field`
						)
						continue
					}
					picked.set(value, field)
				}
				return { name: `${base.name}.pick(${[...picked.keys()].join(',')})`, fields: picked }
			}
			if (Node.isIdentifier(callee) && bucketCtx.factoryLocals.has(callee.getText())) {
				const args = node.getArguments()
				if (args[0]) {
					return {
						name: callee.getText(),
						fields: parseBucketObjectLiteral(
							unwrapParameterExpression(args[0]),
							resolveConstant,
							callee.getText(),
							diagnostics
						),
					}
				}
			}
			return undefined
		}
		if (Node.isPropertyAccessExpression(node)) {
			const obj = unwrapParameterExpression(node.getExpression())
			if (Node.isIdentifier(obj)) {
				const imp = bucketCtx.imports.get(obj.getText())
				if (imp?.importedName === '*') {
					const mod = bucketCtx.loadModule(imp.specifier, bucketCtx.filePath)
					const imported = mod?.exports.get(node.getName())
					if (imported) return imported
				}
			}
			return undefined
		}
		return undefined
	}

	const body = (fn as FunctionDeclaration).getBody
		? (fn as FunctionDeclaration).getBody()
		: (fn as ArrowFunction | FunctionExpression).getBody()
	if (!body) return

	const calls: Node[] = []
	const collectCalls = (node: Node): void => {
		if (Node.isCallExpression(node)) {
			// Outer mount call `bucket(...)`, including `bucket.pick(...)(...)`.
			const callee = node.getExpression()
			const def = resolveBucketCallee(callee)
			if (def) {
				calls.push(node)
				return
			}
		}
		node.forEachChild(collectCalls)
	}
	collectCalls(body)

	for (const callNode of calls) {
		const call = callNode.asKindOrThrow(SyntaxKind.CallExpression)
		const def = resolveBucketCallee(call.getExpression())
		if (!def) continue
		const args = call.getArguments()
		if (args.length === 0) {
			diagnostics.push(
				`${fnName}: parameter bucket "${def.name}" call has no input binding argument; pass the root rest or a named input binding`
			)
			continue
		}
		const prefix = callArgumentPath(args[0]!, localPathMap, rootRestLocals)
		if (!prefix) {
			diagnostics.push(
				`${fnName}: unsupported dynamic parameter bucket mount "${def.name}(${args[0]!.getText()})"; pass a root rest or named input binding`
			)
			continue
		}
		const { varName, localsByField } = findDestructuredFieldLocals(callNode)
		const locals: string[] = []
		if (varName) locals.push(varName)
		for (const fieldKey of def.fields.keys()) {
			const fieldConfig = def.fields.get(fieldKey)!
			const config: ParameterConfig = { ...fieldConfig }
			if (prefix.length > 0 && !config.group) config.group = prefix.join(' > ')
			const caption = config.caption ?? fieldKey
			const path = [...prefix, fieldKey]
			const directLocal = localsByField.get(fieldKey)
			const localAliases = [...locals]
			if (directLocal) localAliases.push(directLocal)
			leaves.push({
				label: caption,
				caption,
				path,
				binding: directLocal ?? varName ?? '',
				exportName: fnName,
				config,
				...(localAliases.length ? { localAliases } : {}),
			})
		}
	}

	// Container/named-input aliases: reading a named input object or the root
	// rest marks all fields beneath that path.
	const namedInputPrefixes = [...localPathMap.values()]
	for (const binding of leaves) {
		const aliases = new Set<string>(binding.localAliases ?? [])
		if (binding.binding) aliases.add(binding.binding)
		let underNamedInput = false
		for (const [localName, prefix] of localPathMap) {
			if (
				binding.path.length > prefix.length &&
				prefix.every((segment, index) => binding.path[index] === segment)
			) {
				// Only container bindings (named inputs / nested objects) get here:
				// scalar local names point at their own leaf path exactly.
				if (binding.path.length !== prefix.length) {
					aliases.add(localName)
					underNamedInput = true
				}
			}
		}
		if (
			!underNamedInput &&
			!namedInputPrefixes.some(
				(prefix) =>
					prefix.length > 0 &&
					prefix.length <= binding.path.length &&
					prefixMatches(binding.path, prefix)
			)
		) {
			for (const localName of rootRestLocals) aliases.add(localName)
		}
		if (aliasSetIsDifferent(binding.localAliases, aliases)) {
			binding.localAliases = [...aliases]
		}
	}
}

function prefixMatches(path: string[], prefix: string[]): boolean {
	return prefix.every((segment, index) => path[index] === segment)
}

function aliasSetIsDifferent(previous: string[] | undefined, next: Set<string>): boolean {
	if (!previous) return next.size > 0
	if (previous.length !== next.size) return true
	return previous.some((entry) => !next.has(entry))
}

export function extractParameterMetadata(
	code: string,
	options: { filePath?: string } = {}
): ExtractedParameterMetadata {
	const project = new Project()
	const sourceFile = project.createSourceFile('sculpt.ts', code, { overwrite: true })
	const resolveConstant = constantResolver(sourceFile)
	const notes = collectFileNotes(sourceFile)
	const exportNotes = collectExportNotes(sourceFile)
	const discoveryDiagnostics: string[] = []
	bucketModuleCache.clear()
	const bucketModule = makeBucketModule(
		sourceFile,
		options.filePath,
		(specifier, fromFile) => loadBucketModule(specifier, fromFile, discoveryDiagnostics),
		discoveryDiagnostics
	)
	const bucketCtx: BucketExtractionContext = {
		filePath: options.filePath,
		factoryLocals: bucketFactoryLocalNames(sourceFile),
		localBuckets: bucketModule.local,
		imports: new Map(),
		diagnostics: discoveryDiagnostics,
		loadModule: (specifier, fromFile) =>
			loadBucketModule(specifier, fromFile, discoveryDiagnostics),
	}
	for (const decl of sourceFile.getImportDeclarations()) {
		const specifier = decl.getModuleSpecifierValue()
		for (const named of decl.getNamedImports()) {
			const localName = named.getAliasNode()?.getText() ?? named.getName()
			bucketCtx.imports.set(localName, { specifier, importedName: named.getName() })
		}
		const def = decl.getDefaultImport()
		if (def)
			bucketCtx.imports.set(def.getText(), {
				specifier,
				importedName: 'default',
				defaultImport: true,
			})
		const ns = decl.getNamespaceImport()
		if (ns) bucketCtx.imports.set(ns.getText(), { specifier, importedName: '*' })
	}

	const exportedFns = Object.fromEntries(
		listExports(sourceFile)
			.map(([name, val]) => {
				const kind = val.getKind()
				return (
					[
						SyntaxKind.FunctionExpression,
						SyntaxKind.ArrowFunction,
						SyntaxKind.FunctionDeclaration,
					].includes(kind) && [name, val.asKind(kind)!]
				)
			})
			.filter(Boolean) as [string, FunctionExpression | ArrowFunction | FunctionDeclaration][]
	)
	const functions: Record<string, Record<string, ParameterConfig>> = Object.create(null)
	const bindings: Record<string, ParameterBinding[]> = Object.create(null)
	const allBindings: ParameterBinding[] = []
	for (const fnName in exportedFns) {
		const fn = exportedFns[fnName]!
		const params = fn.getParameters()
		if (!params.length) continue
		const bindingPattern = params[0]!.getNameNode().asKind(SyntaxKind.ObjectBindingPattern)
		if (!bindingPattern) continue
		const inlineLeaves: ParameterBinding[] = []
		collectBindings(
			bindingPattern.getElements(),
			fnName,
			[],
			resolveConstant,
			inlineLeaves,
			'',
			discoveryDiagnostics
		)
		const bucketLeaves: ParameterBinding[] = []
		extractParameterBucketsForFunction(
			fnName,
			fn,
			bindingPattern,
			bucketCtx,
			bucketLeaves,
			discoveryDiagnostics
		)
		const leaves = [...inlineLeaves, ...bucketLeaves]
		if (leaves.length === 0) continue
		bindings[fnName] = leaves
		allBindings.push(...leaves)
		const flat: Record<string, ParameterConfig> = Object.create(null)
		for (const leaf of leaves) flat[modelPathKey(leaf.path)] ??= leaf.config
		functions[fnName] = flat
	}
	const bucketHelpers = new Set<string>([
		...bucketModule.local.keys(),
		...bucketFactoryLocalNames(sourceFile),
	])
	const reachability = computeReachability(sourceFile, exportedFns, bindings, bucketHelpers)
	const { names: exportsList, star, starSpecifiers } = listExportNames(sourceFile)
	const { descriptors: libraryDescriptors, opaque } = extractLibraryDescriptors(
		sourceFile,
		resolveConstant
	)
	return {
		functions,
		bindings,
		conflicts: findParameterConflicts(allBindings),
		reachability,
		exports: star ? [...exportsList, '*'] : exportsList,
		starExports: starSpecifiers,
		libraryDescriptors,
		libraryDescriptorsOpaque: opaque || star,
		notes,
		exportNotes,
		buckets: bucketModule.descriptors,
		discoveryDiagnostics,
	}
}

export default function paramMetadataInjector(): Plugin {
	return {
		name: 'vite-plugin-param-metadata',
		enforce: 'pre',
		async transform(code, id) {
			if (!isSculptFileName(id)) return

			const {
				functions,
				bindings,
				conflicts,
				reachability,
				notes,
				exportNotes,
				buckets,
				discoveryDiagnostics,
			} = extractParameterMetadata(code, { filePath: id })
			if (conflicts.length > 0) throw new Error(formatParameterConflicts(conflicts))
			if (discoveryDiagnostics.length > 0)
				throw new Error(`Parameter discovery failed:\n${discoveryDiagnostics.join('\n')}`)
			if (
				Object.keys(functions).length > 0 ||
				Object.keys(reachability).length > 0 ||
				notes.length > 0 ||
				Object.keys(exportNotes).length > 0 ||
				Object.keys(buckets).length > 0 ||
				discoveryDiagnostics.length > 0
			) {
				const json = JSON.stringify({
					functions,
					bindings,
					reachability,
					notes,
					exportNotes,
					buckets,
					discoveryDiagnostics,
				})
				code += `\nexport const tsculptMetadata = JSON.parse(${JSON.stringify(json)});\n`
				// Carry descriptors with exported bucket objects so compiled /
				// packaged buckets keep metadata even when source type assertions
				// and JSDoc are erased from the runtime module.
				for (const [name, descriptor] of Object.entries(buckets)) {
					if (!isSafeParameterKey(name)) continue
					const descriptorJson = JSON.stringify(descriptor)
					code += `\ntry {\n  if (typeof ${name} === 'function' || (typeof ${name} === 'object' && ${name} !== null)) Object.defineProperty(${name}, 'descriptor', { value: JSON.parse(${JSON.stringify(descriptorJson)}), enumerable: false, writable: true, configurable: true });\n} catch {}\n`
				}
			}

			return code
		},
	}
}
