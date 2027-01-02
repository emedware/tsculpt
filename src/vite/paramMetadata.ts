import { existsSync, readFileSync, statSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, isAbsolute, join, resolve } from 'node:path'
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
import { globalAddressKey } from '../core/module-globals'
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

/** A module-global registration resolved statically from source. */
export interface ExtractedModuleGlobal {
	module: string
	defaults: Record<string, unknown>
	fields: ParametersConfig
	/** Canonical declaration origin (`file:line:column`), used for dedupe/collision diagnostics. */
	origin?: string
}

export interface GlobalRegistrationInsert {
	module: string
	descriptor: { fields: ParametersConfig }
	insertAt: number
}

function staticValue(node: Node, resolveConstant: (value: any) => any): unknown {
	const value = resolveConstant(node)
	if (!isRawDefault(value)) return value
	if (Node.isObjectLiteralExpression(node)) {
		const out: Record<string, unknown> = {}
		for (const prop of node.getProperties()) {
			if (!Node.isPropertyAssignment(prop)) return value
			const keyNode = prop.getNameNode()
			const key = Node.isStringLiteral(keyNode)
				? keyNode.getLiteralText()
				: Node.isIdentifier(keyNode)
					? keyNode.getText()
					: undefined
			if (key === undefined) return value
			const child = staticValue(prop.getInitializer()!, resolveConstant)
			if (isRawDefault(child)) return value
			out[key] = child
		}
		return out
	}
	return value
}

function staticConfigEntry(
	node: Node | undefined,
	resolveConstant: (value: any) => any
): ParameterConfig | undefined {
	if (!node || !Node.isObjectLiteralExpression(node)) return undefined
	const out: Record<string, unknown> = {}
	let hasType = false
	for (const prop of node.getProperties()) {
		if (!Node.isPropertyAssignment(prop)) return undefined
		const keyNode = prop.getNameNode()
		const key = Node.isStringLiteral(keyNode)
			? keyNode.getLiteralText()
			: Node.isIdentifier(keyNode)
				? keyNode.getText()
				: undefined
		if (key === undefined) return undefined
		const resolved = staticValue(prop.getInitializer()!, resolveConstant)
		if (key === 'type' && typeof resolved === 'string') hasType = true
		if (isRawDefault(resolved) && !['caption', 'help', 'group', 'unit'].includes(key)) continue
		out[key] = resolved
	}
	if (!hasType) return undefined
	return out as unknown as ParameterConfig
}

function staticFieldConfigs(
	node: Node,
	resolveConstant: (value: any) => any
): ParametersConfig | undefined {
	if (Node.isIdentifier(node)) {
		const declaration = node.getSymbol()?.getValueDeclaration()
		if (declaration && Node.isVariableDeclaration(declaration)) {
			const initializer = declaration.getInitializer()
			if (initializer) return staticFieldConfigs(initializer, resolveConstant)
		}
		return undefined
	}
	if (Node.isAsExpression(node) || Node.isParenthesizedExpression(node))
		return staticFieldConfigs(node.getExpression(), resolveConstant)
	if (!Node.isObjectLiteralExpression(node)) return undefined
	const out: ParametersConfig = {}
	for (const prop of node.getProperties()) {
		if (!Node.isPropertyAssignment(prop)) return undefined
		const keyNode = prop.getNameNode()
		const key = Node.isStringLiteral(keyNode)
			? keyNode.getLiteralText()
			: Node.isIdentifier(keyNode)
				? keyNode.getText()
				: undefined
		if (key === undefined) return undefined
		const initializer = prop.getInitializer()
		if (!initializer) return undefined
		const entry = staticConfigEntry(initializer, resolveConstant)
		if (entry) {
			out[key] = entry
			continue
		}
		const nested = staticFieldConfigs(initializer, resolveConstant)
		if (!nested) return undefined
		out[key] = nested as unknown as ParameterConfig
	}
	return out
}

function setNestedValue(target: Record<string, unknown>, path: string[], value: unknown): void {
	let current = target
	for (const segment of path.slice(0, -1)) {
		const next = current[segment]
		if (typeof next !== 'object' || next === null || Array.isArray(next)) current[segment] = {}
		current = current[segment] as Record<string, unknown>
	}
	current[path[path.length - 1]!] = value
}

function getNestedValue(target: unknown, path: string[]): unknown {
	let current = target
	for (const segment of path) {
		if (typeof current !== 'object' || current === null || Array.isArray(current)) return undefined
		current = (current as Record<string, unknown>)[segment]
	}
	return current
}

/** Resolve declaration types without executing providers or erasing numeric aliases. */
function registrationTypeMembers(
	type: Node | undefined,
	seen = new Set<Node>()
): Map<string, import('ts-morph').PropertySignature> {
	const members = new Map<string, import('ts-morph').PropertySignature>()
	if (!type || seen.has(type)) return members
	seen.add(type)
	if (Node.isTypeLiteral(type) || Node.isInterfaceDeclaration(type)) {
		if (Node.isInterfaceDeclaration(type)) {
			for (const base of type.getExtends()) {
				const name = base.getExpression().getText()
				const source = type.getSourceFile()
				for (const [key, value] of registrationTypeMembers(
					source.getInterface(name) ?? source.getTypeAlias(name)?.getTypeNode(),
					seen
				))
					members.set(key, value)
			}
		}
		for (const property of type.getProperties()) members.set(property.getName(), property)
	} else if (Node.isTypeReference(type)) {
		const source = type.getSourceFile()
		const name = type.getTypeName().getText()
		const local = source.getTypeAlias(name)?.getTypeNode() ?? source.getInterface(name)
		if (local) return registrationTypeMembers(local, seen)
		for (const decl of source.getImportDeclarations()) {
			const binding = decl
				.getNamedImports()
				.find((item) => (item.getAliasNode()?.getText() ?? item.getName()) === name)
			if (!binding) continue
			const target = resolveEntryImport(source.getFilePath(), decl.getModuleSpecifierValue())
			if (!target) continue
			const imported =
				source.getProject().getSourceFile(target) ?? source.getProject().addSourceFileAtPath(target)
			return registrationTypeMembers(
				imported.getTypeAlias(binding.getName())?.getTypeNode() ??
					imported.getInterface(binding.getName()),
				seen
			)
		}
	} else if (Node.isIntersectionTypeNode(type)) {
		for (const part of type.getTypeNodes())
			for (const [key, value] of registrationTypeMembers(part, seen)) members.set(key, value)
	}
	return members
}

function parseRegistrationDefaults(
	node: Node,
	resolveConstant: (value: any) => any,
	moduleId: string,
	descriptorFields: ParametersConfig | undefined,
	diagnostics: string[],
	defaultsPrefix: string,
	sourceFile: SourceFile,
	declaredType?: Node
): { defaults: Record<string, unknown>; fields: ParametersConfig } {
	const findVariable = (name: string): Node | undefined =>
		sourceFile
			.getDescendantsOfKind(SyntaxKind.VariableDeclaration)
			.find((decl) => decl.getName() === name)
	let current = node
	if (
		Node.isAsExpression(current) ||
		Node.isSatisfiesExpression(current) ||
		Node.isParenthesizedExpression(current)
	) {
		if (Node.isAsExpression(current) || Node.isSatisfiesExpression(current))
			declaredType ??= current.getTypeNode()
		current = current.getExpression()
	}
	if (Node.isIdentifier(current)) {
		const declaration = findVariable(current.getText())
		if (declaration && Node.isVariableDeclaration(declaration)) {
			const initializer = declaration.getInitializer()
			if (initializer)
				return parseRegistrationDefaults(
					initializer,
					resolveConstant,
					moduleId,
					descriptorFields,
					diagnostics,
					defaultsPrefix,
					sourceFile,
					declaredType ?? declaration.getTypeNode()
				)
		}
		diagnostics.push(
			`${defaultsPrefix}: registerGlobalParameters(${JSON.stringify(moduleId)}) defaults must be a statically written object literal or top-level const`
		)
		return { defaults: {}, fields: descriptorFields ?? {} }
	}
	if (!Node.isObjectLiteralExpression(current)) {
		diagnostics.push(
			`${defaultsPrefix}: registerGlobalParameters(${JSON.stringify(moduleId)}) defaults must be a statically written object literal`
		)
		return { defaults: {}, fields: descriptorFields ?? {} }
	}
	const defaults: Record<string, unknown> = {}
	const inferredFields: ParametersConfig = {}
	const currentGroup = ''
	const visit = (obj: Node, prefix: string[], type?: Node): void => {
		if (!Node.isObjectLiteralExpression(obj)) return
		const typeMembers = registrationTypeMembers(type)
		let group = currentGroup
		for (const prop of obj.getProperties()) {
			const isShort = Node.isShorthandPropertyAssignment(prop)
			if (!isShort && !Node.isPropertyAssignment(prop)) {
				diagnostics.push(
					`${defaultsPrefix}: registerGlobalParameters(${JSON.stringify(moduleId)}) fields must be plain property assignments`
				)
				continue
			}
			const keyNode = prop.getNameNode()
			const key = propertyNameText(keyNode, resolveConstant)
			if (key === undefined || !isSafeParameterKey(key)) {
				diagnostics.push(
					`${defaultsPrefix}: global field key "${key ?? prop.getName()}" must be a safe identifier segment`
				)
				continue
			}
			const typedProperty = typeMembers.get(key)
			group = nextGroup(typedProperty ?? prop, group)
			const initializer = isShort ? prop.getNameNode() : prop.getInitializer()
			if (!initializer) continue
			const unwrapped = unwrapParameterExpression(initializer)
			let declaration: Node | undefined
			if (Node.isIdentifier(unwrapped)) {
				declaration = findVariable(unwrapped.getText())
			}
			const configNode =
				(declaration && Node.isVariableDeclaration(declaration)
					? declaration.getInitializer()
					: undefined) ?? initializer
			const unwrappedConfig = unwrapParameterExpression(configNode)
			const isUnitLeaf =
				Node.isObjectLiteralExpression(unwrappedConfig) &&
				unwrappedConfig
					.getProperties()
					.some(
						(p) =>
							Node.isPropertyAssignment(p) &&
							propertyNameText(p.getNameNode(), resolveConstant) === 'value'
					)
			if (Node.isObjectLiteralExpression(unwrappedConfig) && !isUnitLeaf) {
				visit(unwrappedConfig, [...prefix, key], typedProperty?.getTypeNode())
				continue
			}
			const path = [...prefix, key]
			const dotted = path.join('.')
			const explicitConfig = descriptorFields
				? ((getNestedValue(descriptorFields, path) as ParameterConfig | undefined) ??
					descriptorFields[dotted])
				: undefined
			const unit =
				elementUnit(declaration ?? prop) ??
				elementUnit(prop) ??
				(typedProperty ? elementUnit(typedProperty) : undefined)
			const captionNode = declaration ?? prop
			const fieldType = typedProperty?.getTypeNode()
			const reflectedInitializer = fieldType
				? new Project({ useInMemoryFileSystem: true })
						.createSourceFile(
							'field.ts',
							`const field = (${configNode.getText()}) as ${fieldType.getText()}`
						)
						.getVariableDeclarationOrThrow('field')
						.getInitializerOrThrow()
				: configNode
			const config = leafConfig(
				reflectedInitializer,
				resolveConstant,
				descriptorFields ? undefined : group || undefined,
				descriptorFields ? undefined : unit,
				descriptorFields ? undefined : elementWorkspaceDirectives(prop),
				descriptorFields
					? undefined
					: {
							...(typedProperty ? fieldCaptionHelp(typedProperty) : {}),
							...fieldCaptionHelp(captionNode),
						},
				false
			)
			if (config?.type === 'number') config.type = 'Decimal'
			const fieldConfig = explicitConfig ?? config
			if (!fieldConfig) {
				diagnostics.push(
					`${defaultsPrefix}: registerGlobalParameters(${JSON.stringify(moduleId)}) field "${dotted}" has no discoverable reflection metadata; annotate its default with a parameter type (e.g. \`as Decimal<0, 100>\`) or pass a serializable descriptor as the third argument`
				)
			} else {
				setNestedValue(inferredFields as Record<string, unknown>, path, fieldConfig)
			}
			const resolvedDefault = staticValue(configNode, resolveConstant)
			if (!isRawDefault(resolvedDefault)) {
				setNestedValue(defaults, path, resolvedDefault)
			} else if (fieldConfig && fieldConfig.default !== undefined) {
				setNestedValue(defaults, path, fieldConfig.default)
			} else if (!descriptorFields) {
				diagnostics.push(
					`${defaultsPrefix}: cannot statically resolve default for global field "${dotted}" of ${JSON.stringify(moduleId)}`
				)
			}
		}
	}
	visit(current, [], declaredType)
	return { defaults, fields: descriptorFields ?? inferredFields }
}

function collectReaderLocals(
	sourceFile: SourceFile,
	resolveConstant: (value: any) => any
): Map<string, string> {
	const locals = new Map<string, string>()
	const declarations = sourceFile.getDescendantsOfKind(SyntaxKind.VariableDeclaration)
	let changed = true
	while (changed) {
		changed = false
		for (const decl of declarations) {
			const name = decl.getName()
			if (locals.has(name)) continue
			const init = decl.getInitializer()
			if (!init) continue
			const unwrapped = unwrapParameterExpression(init)
			let moduleId: string | undefined
			if (
				Node.isCallExpression(unwrapped) &&
				unwrapped.getExpression().getText().endsWith('registerGlobalParameters')
			) {
				const first = unwrapped.getArguments()[0]
				const resolved = first ? resolveConstant(first) : undefined
				if (typeof resolved === 'string' && resolved.trim() !== '') moduleId = resolved
			} else if (Node.isIdentifier(unwrapped)) {
				moduleId = locals.get(unwrapped.getText())
			}
			if (moduleId !== undefined) {
				locals.set(name, moduleId)
				changed = true
			}
		}
	}
	return locals
}

function readerExportMap(
	sourceFile: SourceFile,
	readerLocals: ReadonlyMap<string, string>
): Record<string, string> {
	const out: Record<string, string> = {}
	for (const [exportName, decls] of sourceFile.getExportedDeclarations()) {
		for (const decl of decls) {
			if (Node.isVariableDeclaration(decl)) {
				const moduleId = readerLocals.get(decl.getName())
				if (moduleId) {
					out[exportName] = moduleId
					break
				}
			} else if (Node.isExportAssignment(decl)) {
				const expr = unwrapParameterExpression(decl.getExpression())
				if (Node.isIdentifier(expr)) {
					const moduleId = readerLocals.get(expr.getText())
					if (moduleId) {
						out[exportName] = moduleId
						break
					}
				}
			}
		}
	}
	return out
}

function extractGlobalRegistrations(
	sourceFile: SourceFile,
	resolveConstant: (value: any) => any,
	diagnostics: string[],
	filePath: string | undefined
): {
	globals: Record<string, ExtractedModuleGlobal>
	inserts: GlobalRegistrationInsert[]
	readerLocals: Map<string, string>
	readerExports: Record<string, string>
} {
	const registrationLocals = new Set<string>(['registerGlobalParameters'])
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
			if (named.getName() === 'registerGlobalParameters')
				registrationLocals.add(named.getAliasNode()?.getText() ?? named.getName())
		}
	}
	const globals: Record<string, ExtractedModuleGlobal> = {}
	const inserts: GlobalRegistrationInsert[] = []
	const prefix = filePath ?? 'sculpt.ts'
	const readerLocals = collectReaderLocals(sourceFile, resolveConstant)
	sourceFile.forEachDescendant((node) => {
		if (!Node.isCallExpression(node)) return
		const callee = unwrapParameterExpression(node.getExpression())
		if (!Node.isIdentifier(callee) || !registrationLocals.has(callee.getText())) return
		const args = node.getArguments()
		if (args.length < 2) {
			diagnostics.push(
				`${prefix}: registerGlobalParameters requires (moduleId, defaults, descriptor?)`
			)
			return
		}
		const moduleId = resolveConstant(args[0]!)
		if (typeof moduleId !== 'string' || moduleId.trim() === '') {
			diagnostics.push(
				`${prefix}: registerGlobalParameters module identity must be a statically resolvable non-empty string`
			)
			return
		}
		let descriptorFields: ParametersConfig | undefined
		const descriptorArg = args[2]
		if (descriptorArg) {
			const descriptorNode = unwrapParameterExpression(descriptorArg)
			let fieldsNode: Node | undefined
			if (Node.isObjectLiteralExpression(descriptorNode)) {
				for (const prop of descriptorNode.getProperties()) {
					if (
						Node.isPropertyAssignment(prop) &&
						propertyNameText(prop.getNameNode(), resolveConstant) === 'fields'
					)
						fieldsNode = unwrapParameterExpression(prop.getInitializer()!)
				}
			}
			if (!fieldsNode) {
				diagnostics.push(
					`${prefix}: registerGlobalParameters(${JSON.stringify(moduleId)}) descriptor must be an object literal with a serializable "fields" descriptor`
				)
				return
			}
			descriptorFields = staticFieldConfigs(fieldsNode, resolveConstant)
			if (!descriptorFields) {
				diagnostics.push(
					`${prefix}: registerGlobalParameters(${JSON.stringify(moduleId)}) descriptor fields must be statically serializable`
				)
				return
			}
		}
		const diagnosticsBefore = diagnostics.length
		const parsed = parseRegistrationDefaults(
			args[1]!,
			resolveConstant,
			moduleId,
			descriptorFields,
			diagnostics,
			prefix,
			sourceFile
		)
		if (diagnostics.length > diagnosticsBefore) return
		// Fill missing defaults from descriptor field defaults.
		const fillDefaults = (fields: ParametersConfig, prefixPath: string[]): void => {
			for (const [key, value] of Object.entries(fields)) {
				if (isRawDefault(value)) continue
				const path = [...prefixPath, ...key.split('.')]
				if (
					getNestedValue(parsed.defaults, path) === undefined &&
					(value as ParameterConfig).default !== undefined
				)
					setNestedValue(parsed.defaults, path, (value as ParameterConfig).default)
			}
		}
		if (descriptorFields) fillDefaults(descriptorFields, [])
		const start = node.getStart()
		const lineAndColumn = sourceFile.getLineAndColumnAtPos(start)
		const origin = `${prefix}:${lineAndColumn.line}:${lineAndColumn.column}`
		const existing = globals[moduleId]
		if (existing) {
			if (
				existing.origin === origin &&
				JSON.stringify(existing.fields) === JSON.stringify(parsed.fields)
			)
				return
			diagnostics.push(
				`${prefix}: module global registration collision for ${JSON.stringify(moduleId)}: declarations at ${existing.origin ?? 'unknown'} and ${origin} claim the same module identity`
			)
			return
		}
		globals[moduleId] = {
			module: moduleId,
			defaults: parsed.defaults,
			fields: parsed.fields,
			origin,
		}
		if (!descriptorArg) {
			const insertAt = node.getEnd() - 1
			inserts.push({
				module: moduleId,
				descriptor: { fields: parsed.fields },
				insertAt,
			})
		}
	})
	const readerExports = readerExportMap(sourceFile, readerLocals)
	for (const assignment of sourceFile.getExportAssignments()) {
		const expr = unwrapParameterExpression(assignment.getExpression())
		if (
			Node.isCallExpression(expr) &&
			expr.getExpression().getText().endsWith('registerGlobalParameters')
		) {
			const first = expr.getArguments()[0]
			const moduleId = first ? resolveConstant(first) : undefined
			if (typeof moduleId === 'string' && moduleId.trim() !== '') readerExports.default = moduleId
		}
	}
	return {
		globals,
		inserts,
		readerLocals,
		readerExports,
	}
}

function packageConditionsTarget(value: unknown): string | undefined {
	if (typeof value === 'string') return value
	if (Array.isArray(value)) {
		for (const item of value) {
			const resolved = packageConditionsTarget(item)
			if (resolved) return resolved
		}
		return undefined
	}
	if (value && typeof value === 'object') {
		const record = value as Record<string, unknown>
		for (const condition of ['import', 'node', 'default', 'require']) {
			if (Object.prototype.hasOwnProperty.call(record, condition)) {
				const resolved = packageConditionsTarget(record[condition])
				if (resolved) return resolved
			}
		}
	}
	return undefined
}

function findPackageRoot(fromFile: string, packageName: string): string | undefined {
	let dir = dirname(fromFile)
	const parts = packageName.split('/')
	while (true) {
		const direct = join(dir, 'node_modules', ...parts, 'package.json')
		const self = join(dir, 'package.json')
		for (const candidate of [direct, self]) {
			if (!existsSync(candidate)) continue
			try {
				const data = JSON.parse(readFileSync(candidate, 'utf-8')) as { name?: unknown }
				if (data.name === packageName) return dirname(candidate)
			} catch {
				// keep walking
			}
		}
		const parent = dirname(dir)
		if (parent === dir) return undefined
		dir = parent
	}
}

function resolvePackageImport(fromFile: string, specifier: string): string | undefined {
	const parts = specifier.split('/')
	const packageName = specifier.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0]!
	const rest = specifier.slice(packageName.length)
	const subpath = rest ? `./${rest.replace(/^\//, '')}` : '.'
	const root = findPackageRoot(fromFile, packageName)
	if (!root) return undefined
	let pkg: {
		exports?: unknown
		module?: unknown
		main?: unknown
	} = {}
	try {
		pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf-8'))
	} catch {
		return undefined
	}
	let target: string | undefined
	if (pkg.exports !== undefined) {
		if (typeof pkg.exports === 'string' || Array.isArray(pkg.exports)) {
			if (subpath === '.') target = packageConditionsTarget(pkg.exports)
		} else if (pkg.exports && typeof pkg.exports === 'object') {
			const exportsRecord = pkg.exports as Record<string, unknown>
			const keys = Object.keys(exportsRecord)
			if (keys.some((key) => key.startsWith('.'))) {
				target = packageConditionsTarget(exportsRecord[subpath])
			} else if (subpath === '.') {
				target = packageConditionsTarget(exportsRecord)
			}
		}
	}
	if (!target && subpath === '.') {
		if (typeof pkg.module === 'string') target = pkg.module
		else if (typeof pkg.main === 'string') target = pkg.main
	}
	const candidates: string[] = []
	if (target) candidates.push(resolve(root, target))
	if (subpath === '.') {
		for (const field of [pkg.module, pkg.main]) {
			if (typeof field === 'string') candidates.push(resolve(root, field))
		}
		candidates.push(join(root, 'index.mjs'), join(root, 'index.js'))
	}
	for (const candidate of candidates) {
		if (!existsSync(candidate)) continue
		try {
			if (statSync(candidate).isFile()) return candidate
		} catch {
			// try next candidate
		}
	}
	return undefined
}

function resolveEntryImport(fromFile: string, specifier: string): string | undefined {
	if (
		specifier.startsWith('node:') ||
		specifier.endsWith('.css') ||
		specifier.endsWith('.json') ||
		specifier === 'tsculpt' ||
		specifier.startsWith('tsculpt/') ||
		specifier === '@tsculpt' ||
		specifier.startsWith('@tsculpt/')
	)
		return undefined
	const stemSpec = specifier.replace(/\.(js|mjs|cjs|jsx)$/, '')
	const candidates: string[] = []
	if (specifier.startsWith('.')) {
		const base = resolve(dirname(fromFile), specifier)
		const stem = resolve(dirname(fromFile), stemSpec)
		candidates.push(base)
		if (stem !== base) candidates.push(stem)
		if (!/\.[a-z]+$/i.test(base)) {
			for (const ext of ['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs']) {
				candidates.push(base + ext, stem + ext)
			}
			for (const ext of ['.ts', '.tsx', '.js', '.mjs']) candidates.push(join(base, `index${ext}`))
		}
	} else {
		const packageResolved = resolvePackageImport(fromFile, specifier)
		if (packageResolved) candidates.push(packageResolved)
		try {
			const req = createRequire(fromFile)
			const reqResolved = req.resolve(specifier)
			if (!candidates.includes(reqResolved)) candidates.push(reqResolved)
		} catch {
			// ESM-only packages may not resolve through require conditions
		}
	}
	for (const candidate of candidates) {
		if (!existsSync(candidate)) continue
		try {
			if (statSync(candidate).isFile()) return candidate
		} catch {
			// try next
		}
	}
	return undefined
}

export interface EntryGlobalDiscovery {
	globals: Record<string, ExtractedModuleGlobal>
	readerImports: Record<string, string>
}

function mergeGlobalDescriptor(
	out: Record<string, ExtractedModuleGlobal>,
	descriptor: ExtractedModuleGlobal,
	filePath: string,
	diagnostics: string[]
): void {
	const existing = out[descriptor.module]
	if (existing) {
		if (
			existing.origin === descriptor.origin &&
			JSON.stringify(existing.fields) === JSON.stringify(descriptor.fields)
		)
			return
		diagnostics.push(
			`${filePath}: module global registration collision for ${JSON.stringify(descriptor.module)}: declarations at ${existing.origin ?? 'unknown'} and ${descriptor.origin ?? 'unknown'} claim the same module identity`
		)
		return
	}
	out[descriptor.module] = descriptor
}

interface ModuleDiscoveryParts {
	readerLocals: Map<string, string>
	ownReaderExports: Record<string, string>
	localExports: Array<{ local: string; exported: string }>
	imports: Array<{ specifier: string; importedName: string; localName: string }>
	reexports: Array<{
		specifier: string
		star: boolean
		items: Array<{ name: string; exported: string }>
	}>
	variableAliases: Array<{ name: string; ident?: string }>
}

function parseModuleForDiscovery(code: string): ModuleDiscoveryParts {
	const project = new Project()
	const sourceFile = project.createSourceFile('sculpt.ts', code, { overwrite: true })
	const resolveConstant = constantResolver(sourceFile)
	const readerLocals = collectReaderLocals(sourceFile, resolveConstant)
	const imports: ModuleDiscoveryParts['imports'] = []
	const reexports: ModuleDiscoveryParts['reexports'] = []
	const localExports: ModuleDiscoveryParts['localExports'] = []
	const ownReaderExports: Record<string, string> = {}
	const variableAliases: ModuleDiscoveryParts['variableAliases'] = []

	for (const decl of sourceFile.getImportDeclarations()) {
		const specifier = decl.getModuleSpecifierValue()
		let sawBinding = false
		for (const named of decl.getNamedImports()) {
			if (named.isTypeOnly()) continue
			sawBinding = true
			imports.push({
				specifier,
				importedName: named.getName(),
				localName: named.getAliasNode()?.getText() ?? named.getName(),
			})
		}
		const def = decl.getDefaultImport()
		if (def) {
			sawBinding = true
			imports.push({ specifier, importedName: 'default', localName: def.getText() })
		}
		const ns = decl.getNamespaceImport()
		if (ns) {
			sawBinding = true
			imports.push({ specifier, importedName: '*', localName: ns.getText() })
		}
		if (!sawBinding) imports.push({ specifier, importedName: '*', localName: '' })
	}

	for (const decl of sourceFile.getVariableStatements()) {
		const exported = decl.hasExportKeyword()
		for (const variable of decl.getDeclarations()) {
			const name = variable.getName()
			const init = variable.getInitializer()
			if (init) {
				const unwrapped = unwrapParameterExpression(init)
				if (Node.isIdentifier(unwrapped)) variableAliases.push({ name, ident: unwrapped.getText() })
			}
			if (exported) localExports.push({ local: name, exported: name })
		}
	}

	for (const decl of sourceFile.getExportDeclarations()) {
		const specifier = decl.getModuleSpecifierValue()
		const named = decl.getNamedExports()
		if (specifier) {
			if (named.length === 0 && !decl.getNamespaceExport()) {
				reexports.push({ specifier, star: true, items: [] })
			} else if (named.length > 0) {
				reexports.push({
					specifier,
					star: false,
					items: named.map((spec) => ({
						name: spec.getName(),
						exported: spec.getAliasNode()?.getText() ?? spec.getName(),
					})),
				})
			}
		} else {
			for (const spec of named) {
				const local = spec.getName()
				const exported = spec.getAliasNode()?.getText() ?? local
				localExports.push({ local, exported })
			}
		}
	}

	for (const assignment of sourceFile.getExportAssignments()) {
		const expr = unwrapParameterExpression(assignment.getExpression())
		if (Node.isIdentifier(expr)) {
			localExports.push({ local: expr.getText(), exported: 'default' })
		} else if (
			Node.isCallExpression(expr) &&
			expr.getExpression().getText().endsWith('registerGlobalParameters')
		) {
			const first = expr.getArguments()[0]
			const resolved = first ? resolveConstant(first) : undefined
			if (typeof resolved === 'string' && resolved.trim() !== '')
				ownReaderExports.default = resolved
		}
	}

	// Exported aliases declared via `export default` are handled as export
	// assignments above; exported consts/lets are in localExports.
	return {
		readerLocals,
		ownReaderExports,
		localExports,
		imports,
		reexports,
		variableAliases,
	}
}

/**
 * Discover module-global registrations and imported reader bindings for one
 * entry's import graph without evaluating geometry. Cached/shared imports are
 * visited once; different declarations claiming one module identity in the
 * same entry graph produce collision diagnostics.
 */
export function discoverEntryLocalModuleGlobals(
	entryPath: string,
	source: string,
	diagnostics: string[]
): EntryGlobalDiscovery {
	interface AnalyzedModule {
		globals: Record<string, ExtractedModuleGlobal>
		readerExports: Record<string, string>
		readerImports: Record<string, string>
	}
	const cache = new Map<string, AnalyzedModule>()
	const analyzing = new Set<string>()

	const analyze = (filePath: string, code: string, includeOwnGlobals: boolean): AnalyzedModule => {
		const key = resolve(filePath)
		const cached = cache.get(key)
		if (cached) return cached
		const result: AnalyzedModule = { globals: {}, readerExports: {}, readerImports: {} }
		cache.set(key, result)
		analyzing.add(key)
		if (includeOwnGlobals) {
			const extracted = extractParameterMetadata(code, {
				filePath,
				collectImports: false,
			})
			diagnostics.push(...extracted.discoveryDiagnostics)
			for (const descriptor of Object.values(extracted.globals ?? {}))
				mergeGlobalDescriptor(result.globals, descriptor, filePath, diagnostics)
		}
		const parts = parseModuleForDiscovery(code)
		const targets = new Map<string, AnalyzedModule | undefined>()
		const targetFor = (specifier: string): AnalyzedModule | undefined => {
			if (targets.has(specifier)) return targets.get(specifier)
			const target = resolveEntryImport(filePath, specifier)
			if (!target) {
				targets.set(specifier, undefined)
				return undefined
			}
			let targetResult = cache.get(resolve(target))
			if (!targetResult) {
				let text: string
				try {
					text = readFileSync(target, 'utf-8')
				} catch {
					targets.set(specifier, undefined)
					return undefined
				}
				targetResult = analyze(target, text, true)
			}
			targets.set(specifier, targetResult)
			for (const descriptor of Object.values(targetResult.globals))
				mergeGlobalDescriptor(result.globals, descriptor, target, diagnostics)
			return targetResult
		}

		for (const binding of parts.imports) targetFor(binding.specifier)
		for (const reexport of parts.reexports) targetFor(reexport.specifier)

		const localModules = new Map(parts.readerLocals)
		for (const binding of parts.imports) {
			const target = targets.get(binding.specifier)
			if (!target || binding.importedName === '*') continue
			const moduleId = target.readerExports[binding.importedName]
			if (moduleId) {
				localModules.set(binding.localName, moduleId)
				result.readerImports[binding.localName] = moduleId
			}
		}
		let changed = true
		while (changed) {
			changed = false
			for (const alias of parts.variableAliases) {
				if (localModules.has(alias.name) || !alias.ident) continue
				const moduleId = localModules.get(alias.ident)
				if (moduleId) {
					localModules.set(alias.name, moduleId)
					changed = true
				}
			}
		}
		for (const [name, moduleId] of Object.entries(parts.ownReaderExports))
			result.readerExports[name] ??= moduleId
		for (const local of parts.localExports) {
			const moduleId = localModules.get(local.local)
			if (moduleId) result.readerExports[local.exported] ??= moduleId
		}
		for (const reexport of parts.reexports) {
			const target = targets.get(reexport.specifier)
			if (!target) continue
			if (reexport.star) {
				for (const [exportName, moduleId] of Object.entries(target.readerExports)) {
					if (exportName === 'default') continue
					if (!(exportName in result.readerExports)) result.readerExports[exportName] = moduleId
				}
				continue
			}
			for (const item of reexport.items) {
				const moduleId = target.readerExports[item.name]
				if (moduleId) result.readerExports[item.exported] = moduleId
			}
		}
		analyzing.delete(key)
		return result
	}

	const entry = analyze(entryPath, source, false)
	return { globals: entry.globals, readerImports: entry.readerImports }
}

/** Collect registrations declared by modules imported by one entry (no geometry evaluation). */
export function collectEntryLocalGlobals(
	entryPath: string,
	source: string,
	diagnostics: string[]
): Record<string, ExtractedModuleGlobal> {
	return discoverEntryLocalModuleGlobals(entryPath, source, diagnostics).globals
}

/** Insert resolved field descriptors into registration calls whose source types are erased at transpile time. */
export function injectGlobalRegistrationDescriptors(
	code: string,
	inserts: readonly GlobalRegistrationInsert[]
): string {
	if (inserts.length === 0) return code
	let out = code
	for (const insert of [...inserts].sort((a, b) => b.insertAt - a.insertAt)) {
		const before = out.slice(0, insert.insertAt)
		const after = out.slice(insert.insertAt)
		const trimmedBefore = before.replace(/\s+$/, '')
		const comma = trimmedBefore.endsWith(',') ? '' : ', '
		out = `${trimmedBefore}${before.length !== trimmedBefore.length ? before.slice(trimmedBefore.length) : ''}${comma}${JSON.stringify(insert.descriptor)}${after}`
	}
	return out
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
	/** Module-global registrations resolved statically, keyed by module identity. */
	globals: Record<string, ExtractedModuleGlobal>
	/** Exported reader bindings (export name -> module identity) for imported-provider discovery. */
	globalReaderExports?: Record<string, string>
	/** Source edits used by hosts to carry descriptors into transpiled runtime registrations. */
	globalRegistrationInserts?: GlobalRegistrationInsert[]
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
	const leadingComments = leadingCommentTexts(el)
	for (const text of leadingComments) {
		const m = text.match(/@group\s*(.*)$/)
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
	const owner = Node.isVariableDeclaration(el) ? (el.getVariableStatement() ?? el) : el
	for (const text of leadingCommentTexts(owner)) {
		const m = text.match(/@unit\s+(\S+)/)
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
	for (const text of leadingCommentTexts(el)) {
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
	let docs = docsForNode(node)
	if (docs.length === 0 && Node.isVariableDeclaration(node)) {
		const statement = node.getVariableStatement()
		if (statement) docs = docsForNode(statement)
	}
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
	/** Structured global addresses (canonical address keys) this export can consume, with the same status split. */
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

const MANUFACTURING_MODULE = 'tsculpt/manufacturing'
const FIT_SHARED_CONTROLS = [
	'printer',
	'material',
	'fit',
	'inputAllowanceMode',
	'inputAllowancePerSide',
	'orientation',
	'featureClass',
] as const
// printThread/threadPair always default featureClass to 'thread' (or an
// explicit option), so shared featureClass is not consumed and must not be
// advertised as active reachability for them.
const THREAD_SHARED_CONTROLS = [
	'printer',
	'material',
	'fit',
	'inputAllowanceMode',
	'inputAllowancePerSide',
	'orientation',
] as const
const COMPENSATION_CONTROLS = [
	'compensationEnabled',
	'xyShrinkage',
	'zShrinkage',
	'holeCorrectionPerSide',
	'firstLayerRelief',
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
	materialMassGrams: ['material', 'materialDensity'],
	applyManufacturingCompensation: COMPENSATION_CONTROLS,
	compensateMesh: COMPENSATION_CONTROLS,
	correctedHoleSizeMm: ['compensationEnabled', 'holeCorrectionPerSide'],
	boreFrameMesh: ['compensationEnabled', 'holeCorrectionPerSide'],
	analyzePrintFeatures: ['material', 'minimumWall', 'minimumWallGuidance', 'minimumFeatureSize'],
	drainCavities: ['material', 'minimumWall', 'minimumWallGuidance'],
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
	bucketHelpers: ReadonlySet<string> = new Set(),
	providedReaderModules: ReadonlyMap<string, string> = new Map()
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
	const registeredReaders = new Map<string, string>(providedReaderModules)
	const variableDeclarations = sourceFile.getDescendantsOfKind(SyntaxKind.VariableDeclaration)
	for (const decl of variableDeclarations) {
		const init = decl.getInitializer()
		if (!init) continue
		const unwrapped = unwrapParameterExpression(init)
		if (
			Node.isCallExpression(unwrapped) &&
			unwrapped.getExpression().getText().endsWith('registerGlobalParameters')
		) {
			const first = unwrapped.getArguments()[0]
			if (first && Node.isStringLiteral(first))
				registeredReaders.set(decl.getName(), first.getLiteralText())
		}
	}
	// Propagate local aliases (`const r = reader`) to imported/direct readers.
	let aliasesChanged = true
	while (aliasesChanged) {
		aliasesChanged = false
		for (const decl of variableDeclarations) {
			const name = decl.getName()
			if (registeredReaders.has(name)) continue
			const init = decl.getInitializer()
			if (!init) continue
			const unwrapped = unwrapParameterExpression(init)
			if (!Node.isIdentifier(unwrapped)) continue
			const moduleId = registeredReaders.get(unwrapped.getText())
			if (moduleId) {
				registeredReaders.set(name, moduleId)
				aliasesChanged = true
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
			for (const name of controls) {
				if (name === 'fit' && localFit === 'fixed') continue
				const key = globalAddressKey({ module: MANUFACTURING_MODULE, path: [name] })
				const status =
					name === 'fit' && localFit === 'maybe'
						? 'conditional'
						: conditional
							? 'conditional'
							: 'active'
				if (reach.globals[key] !== 'active') reach.globals[key] = status
			}
		}
		const markGlobal = (
			name: string | readonly string[],
			conditional: boolean,
			module = 'tsculpt/generation'
		) => {
			const path = typeof name === 'string' ? [name] : [...name]
			const key = globalAddressKey({ module, path })
			if (reach.globals[key] !== 'active')
				reach.globals[key] = conditional ? 'conditional' : 'active'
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
				const parent = node.getParent()
				// Only the leaf of a reader property chain records the field path.
				if (Node.isPropertyAccessExpression(parent) && parent.getExpression() === node) {
					// intermediate segment of reader.group.field
				} else {
					const path: string[] = []
					let current: Node = node
					while (Node.isPropertyAccessExpression(current)) {
						path.unshift(current.getName())
						current = current.getExpression()
					}
					if (Node.isIdentifier(current)) {
						const root = current.getText()
						if (root === 'generation') markGlobal(path, conditional)
						else if (root === 'manufacturing') markGlobal(path, conditional, MANUFACTURING_MODULE)
						else if (registeredReaders.has(root))
							markGlobal(path, conditional, registeredReaders.get(root)!)
					}
				}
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

/**
 * Leading comment texts for a node. TypeScript only attaches a same-line
 * inline comment (`{ /** Caption *\/ x = ... }`) as leading trivia when it
 * starts a line, so for binding elements and object-literal properties fall
 * back to scanning the trivia segment after the previous sibling (or the
 * opening brace) up to the node itself.
 */
function leadingCommentTexts(node: Node): string[] {
	const ranges = node.getLeadingCommentRanges?.()
	if (ranges && ranges.length > 0) return ranges.map((range) => range.getText())
	if (!Node.isBindingElement(node) && !Node.isPropertyAssignment(node)) return []
	const parent = node.getParent()
	if (!parent) return []
	const siblings = Node.isObjectBindingPattern(parent)
		? parent.getElements()
		: Node.isObjectLiteralExpression(parent)
			? parent.getProperties()
			: []
	const index = (siblings as Node[]).indexOf(node)
	if (index < 0) return []
	const from = index === 0 ? parent.getStart() : siblings[index - 1]!.getEnd()
	const segment = node.getSourceFile().getFullText().slice(from, node.getStart())
	return [...segment.matchAll(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g)].map((match) => match[0])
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
	return leadingCommentTexts(node)
		.map((text) => jsDocBlockDescription(text))
		.filter((entry): entry is string => entry !== undefined)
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
	options: { filePath?: string; collectImports?: boolean } = {}
): ExtractedParameterMetadata {
	const project = new Project()
	const sourceFile = project.createSourceFile(options.filePath ?? 'sculpt.ts', code, {
		overwrite: true,
	})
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
	const { globals, inserts, readerLocals, readerExports } = extractGlobalRegistrations(
		sourceFile,
		resolveConstant,
		discoveryDiagnostics,
		options.filePath
	)
	const readerModules = new Map(readerLocals)
	if (options.collectImports !== false && options.filePath) {
		const discovered = discoverEntryLocalModuleGlobals(options.filePath, code, discoveryDiagnostics)
		for (const descriptor of Object.values(discovered.globals))
			mergeGlobalDescriptor(globals, descriptor, options.filePath, discoveryDiagnostics)
		for (const [localName, moduleId] of Object.entries(discovered.readerImports))
			readerModules.set(localName, moduleId)
	}
	const reachability = computeReachability(
		sourceFile,
		exportedFns,
		bindings,
		bucketHelpers,
		readerModules
	)
	const { names: exportsList, star, starSpecifiers } = listExportNames(sourceFile)
	return {
		functions,
		bindings,
		conflicts: findParameterConflicts(allBindings),
		reachability,
		exports: star ? [...exportsList, '*'] : exportsList,
		starExports: starSpecifiers,
		globals,
		globalReaderExports: readerExports,
		globalRegistrationInserts: inserts,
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

			const entryPath = id
				.replace(/\0/g, '')
				.split('?')[0]!
				.replace(/^\/@fs\//, '/')
				.replace(/^@fs\//, '/')
			const extracted = extractParameterMetadata(code, { filePath: entryPath })
			const {
				functions,
				bindings,
				conflicts,
				reachability,
				notes,
				exportNotes,
				buckets,
				globals,
				globalRegistrationInserts,
				discoveryDiagnostics,
			} = extracted
			if (conflicts.length > 0) throw new Error(formatParameterConflicts(conflicts))
			if (discoveryDiagnostics.length > 0)
				throw new Error(`Parameter discovery failed:\n${discoveryDiagnostics.join('\n')}`)
			code = injectGlobalRegistrationDescriptors(code, globalRegistrationInserts ?? [])
			if (
				Object.keys(functions).length > 0 ||
				Object.keys(reachability).length > 0 ||
				notes.length > 0 ||
				Object.keys(exportNotes).length > 0 ||
				Object.keys(buckets).length > 0 ||
				Object.keys(globals).length > 0 ||
				discoveryDiagnostics.length > 0
			) {
				const json = JSON.stringify({
					functions,
					bindings,
					reachability,
					notes,
					exportNotes,
					buckets,
					globals,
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
