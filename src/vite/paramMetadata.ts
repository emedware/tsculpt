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
import { expressionDependencies } from '../core/parameter-workspace'
import type { ParameterBinding, ParameterConfig, ParameterConflict } from '../core/types/parameters'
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

function listExports(sourceFile: SourceFile) {
	const out: [string, Expression | Node][] = []
	for (const [name, decls] of sourceFile.getExportedDeclarations()) {
		for (const decl of decls) {
			let value: Expression | Node | undefined

			if (Node.isExportAssignment(decl)) value = (decl as ExportAssignment).getExpression()
			else if (Node.isVariableDeclaration(decl)) value = decl.getInitializer() ?? decl
			else value = decl // functions, classes, enums, etc.

			out.push([name, value ?? decl])
		}
	}
	return out // names include "default" for export default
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
	/** True when opaque/dynamic calls prevent certainty — uncertain paths stay conditional. */
	uncertain: boolean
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
	for (const decl of sourceFile.getImportDeclarations()) {
		const mod = decl.getModuleSpecifierValue()
		for (const named of decl.getNamedImports())
			importByLocal.set(named.getAliasNode()?.getText() ?? named.getName(), mod)
		for (const ns of decl.getNamespaceImport() ? [decl.getNamespaceImport()!] : [])
			importByLocal.set(ns.getText(), mod)
		for (const def of decl.getDefaultImport() ? [decl.getDefaultImport()!] : [])
			importByLocal.set(def.getText(), mod)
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
			uncertain: false,
		}
		const visited = new Set<string>()
		const markLabel = (name: string, conditional: boolean) => {
			const label = bindingByLocal.get(name)
			if (!label) return
			const status = conditional ? 'conditional' : 'active'
			if (reach.labels[label] !== 'active') reach.labels[label] = status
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
export function extractParameterMetadata(code: string): ExtractedParameterMetadata {
	const project = new Project()
	const sourceFile = project.createSourceFile('sculpt.ts', code, { overwrite: true })
	const resolveConstant = constantResolver(sourceFile)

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
	return { functions, bindings, conflicts: findParameterConflicts(allBindings), reachability }
}

export default function paramMetadataInjector(): Plugin {
	return {
		name: 'vite-plugin-param-metadata',
		enforce: 'pre',
		async transform(code, id) {
			if (!isSculptFileName(id)) return

			const { functions, bindings, conflicts, reachability } = extractParameterMetadata(code)
			if (conflicts.length > 0) throw new Error(formatParameterConflicts(conflicts))
			if (Object.keys(functions).length > 0) {
				const json = JSON.stringify({ functions, bindings, reachability })
				code += `\nexport const tsculptMetadata = JSON.parse(${JSON.stringify(json)});\n`
			}

			return code
		},
	}
}
