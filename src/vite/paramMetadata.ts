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
	ParameterConfig,
	ParameterConflict,
	ParametersConfig,
} from '../core/types/parameters'
import {
	findParameterConflicts,
	formatParameterConflicts,
	isRawDefault,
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
function nextGroup(el: BindingElement, currentGroup: string): string {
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
function elementUnit(el: BindingElement): string | undefined {
	for (const c of el.getLeadingCommentRanges() ?? []) {
		const m = c.getText().match(/@unit\s+(\S+)/)
		if (m) return m[1]
	}
	return undefined
}

/** Workspace directives: `@derived <expr>`, `@visibleWhen <expr>`, `@validate <expr> ;; <message>`, `@readonly`. */
function elementWorkspaceDirectives(el: BindingElement): {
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

function leafConfig(
	initializer: Expression,
	resolveConstant: (value: any) => any,
	group: string | undefined,
	unit?: string,
	directives?: ReturnType<typeof elementWorkspaceDirectives>
): ParameterConfig | undefined {
	if (initializer.getKind() === SyntaxKind.AsExpression) {
		const asExpr = initializer.asKindOrThrow(SyntaxKind.AsExpression)
		const config: ParameterConfig = {
			default: resolveConstant(asExpr.getExpression()),
			type: 'Decimal',
			args: [],
		}
		if (group) config.group = group
		if (unit) config.unit = unit
		if (directives?.derived) {
			config.derived = { expression: directives.derived }
			config.readOnly = true
		}
		if (directives?.visibleWhen) config.visibleWhen = directives.visibleWhen
		if (directives?.validate) config.validate = directives.validate
		if (directives?.readOnly) config.readOnly = true
		const typeNode = asExpr.getTypeNode()
		const typeRef = typeNode?.asKind(SyntaxKind.TypeReference)
		if (typeRef && typeNode!.getKind() === SyntaxKind.TypeReference) {
			config.type = typeRef.getTypeName().getText()
			config.args = typeRef.getTypeArguments().map(resolveConstant)
		} else if (typeNode?.getKind() === SyntaxKind.UnionType) {
			config.type = 'Union'
			config.args = typeNode.asKindOrThrow(SyntaxKind.UnionType).getTypeNodes().map(resolveConstant)
		} else if (typeNode) config.type = typeNode.getText()
		return config
	}
	return undefined
}

function collectBindings(
	elements: BindingElement[],
	exportName: string,
	path: string[],
	resolveConstant: (value: any) => any,
	out: ParameterBinding[],
	inheritedGroup = ''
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
				containerGroup
			)
			continue
		}
		currentGroup = nextGroup(el, currentGroup)
		const initializer = el.getInitializer()
		if (!initializer) continue
		const group = currentGroup || (path.length > 0 ? path.join(' > ') : undefined)
		const config = leafConfig(
			initializer,
			resolveConstant,
			group,
			elementUnit(el),
			elementWorkspaceDirectives(el)
		)
		if (!config) continue
		out.push({
			label,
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
	bindings: Record<string, ParameterBinding[]>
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
		const bindingByLocal = new Map((bindings[exportName] ?? []).map((b) => [b.binding, b.label]))
		const knownLabels = (bindings[exportName] ?? []).map((b) => b.label)
		const derived: Record<string, string[]> = {}
		for (const b of bindings[exportName] ?? []) {
			if (!b.config.derived) continue
			derived[b.label] =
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
			const label = bindingByLocal.get(name)
			if (!label) return
			const status = conditional ? 'conditional' : 'active'
			if (reach.labels[label] !== 'active') reach.labels[label] = status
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
						if (mod !== 'tsculpt' && mod !== '@tsculpt') reach.uncertain = true
						const operation = namedExports.get(name)
						if (operation) markManufacturing(mod, operation, conditional, node)
					} else if (CURVED_BUILTINS.has(name)) {
						for (const g of ALL_GLOBALS) markGlobal(g, conditional)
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
						reach.uncertain = true
					}
				} else {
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

export function extractParameterMetadata(code: string): ExtractedParameterMetadata {
	const project = new Project()
	const sourceFile = project.createSourceFile('sculpt.ts', code, { overwrite: true })
	const resolveConstant = constantResolver(sourceFile)
	const notes = collectFileNotes(sourceFile)
	const exportNotes = collectExportNotes(sourceFile)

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
		const leaves: ParameterBinding[] = []
		collectBindings(bindingPattern.getElements(), fnName, [], resolveConstant, leaves)
		if (leaves.length === 0) continue
		bindings[fnName] = leaves
		allBindings.push(...leaves)
		const flat: Record<string, ParameterConfig> = Object.create(null)
		for (const leaf of leaves) flat[leaf.label] ??= leaf.config
		functions[fnName] = flat
	}
	const reachability = computeReachability(sourceFile, exportedFns, bindings)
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
	}
}

export default function paramMetadataInjector(): Plugin {
	return {
		name: 'vite-plugin-param-metadata',
		enforce: 'pre',
		async transform(code, id) {
			if (!isSculptFileName(id)) return

			const { functions, bindings, conflicts, reachability, notes, exportNotes } =
				extractParameterMetadata(code)
			if (conflicts.length > 0) throw new Error(formatParameterConflicts(conflicts))
			if (
				Object.keys(functions).length > 0 ||
				Object.keys(reachability).length > 0 ||
				notes.length > 0 ||
				Object.keys(exportNotes).length > 0
			) {
				const json = JSON.stringify({ functions, bindings, reachability, notes, exportNotes })
				code += `\nexport const tsculptMetadata = JSON.parse(${JSON.stringify(json)});\n`
			}

			return code
		},
	}
}
