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

function leafConfig(
	initializer: Expression,
	resolveConstant: (value: any) => any,
	group: string | undefined,
	unit?: string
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
		const config = leafConfig(initializer, resolveConstant, group, elementUnit(el))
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
	return { functions, bindings, conflicts: findParameterConflicts(allBindings) }
}

export default function paramMetadataInjector(): Plugin {
	return {
		name: 'vite-plugin-param-metadata',
		enforce: 'pre',
		async transform(code, id) {
			if (!isSculptFileName(id)) return

			const { functions, bindings, conflicts } = extractParameterMetadata(code)
			if (conflicts.length > 0) throw new Error(formatParameterConflicts(conflicts))
			if (Object.keys(functions).length > 0) {
				const json = JSON.stringify({ functions, bindings })
				code += `\nexport const tsculptMetadata = JSON.parse(${JSON.stringify(json)});\n`
			}

			return code
		},
	}
}
