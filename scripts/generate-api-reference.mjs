import { readFileSync, writeFileSync } from 'node:fs'
import { relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const root = fileURLToPath(new URL('../', import.meta.url))
const dist = resolve(root, 'dist')
const pkg = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8'))
const entryPoints = Object.entries(pkg.exports)
	.filter(([, entry]) => entry.types)
	.map(([key, entry]) => [
		key === '.' ? pkg.name : pkg.name + key.slice(1),
		resolve(root, entry.types),
	])

const program = ts.createProgram(
	entryPoints.map(([, file]) => file),
	{
		module: ts.ModuleKind.NodeNext,
		strict: true,
		skipLibCheck: true,
	}
)
const checker = program.getTypeChecker()
const printer = ts.createPrinter({ newLine: ts.NewLineKind.LineFeed })
const sections = new Map()

function resolveAlias(symbol) {
	return symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol
}

function addSymbol(symbol) {
	const target = resolveAlias(symbol)
	if (sections.has(target)) return sections.get(target)
	const declarations = (target.declarations ?? []).filter((node) =>
		node.getSourceFile().fileName.startsWith(dist + sep)
	)
	if (!declarations.length) return undefined

	const section = { target, declarations, exports: new Map(), references: new Set() }
	sections.set(target, section)
	return section
}

for (const [moduleName, file] of entryPoints) {
	const source = program.getSourceFile(file)
	const module = source && checker.getSymbolAtLocation(source)
	if (!module) throw new Error(`Cannot resolve public entry point ${moduleName} at ${file}`)
	for (const symbol of checker.getExportsOfModule(module)) {
		const section = addSymbol(symbol)
		if (!section) throw new Error(`Cannot document export ${moduleName}.${symbol.name}`)
		const modules = section.exports.get(symbol.name) ?? []
		modules.push(moduleName)
		section.exports.set(symbol.name, modules)
	}
}

function isPublic(node) {
	return !(
		ts.getCombinedModifierFlags(node) & (ts.ModifierFlags.Private | ts.ModifierFlags.Protected) ||
		(node.name && ts.isPrivateIdentifier(node.name))
	)
}

function collectReferences(node, section) {
	if (ts.isIdentifier(node)) {
		const symbol = checker.getSymbolAtLocation(node)
		if (symbol) {
			const target = resolveAlias(symbol)
			const namedType = target.declarations?.some(
				(declaration) =>
					ts.isTypeAliasDeclaration(declaration) ||
					ts.isInterfaceDeclaration(declaration) ||
					ts.isClassDeclaration(declaration) ||
					ts.isEnumDeclaration(declaration)
			)
			const reference = namedType || ts.isTypeQueryNode(node.parent) ? addSymbol(target) : undefined
			if (reference && reference !== section) section.references.add(reference)
		}
	}
	ts.forEachChild(node, (child) => {
		if (isPublic(child)) collectReferences(child, section)
	})
}

// Iterating the map also visits newly discovered parameter, return and base types.
for (const section of sections.values()) {
	for (const declaration of section.declarations) collectReferences(declaration, section)
}

function declarationText(node) {
	const source = node.getSourceFile()
	if (ts.isVariableDeclaration(node)) {
		const statement = node.parent.parent
		const list = ts.factory.updateVariableDeclarationList(node.parent, [node])
		node = ts.factory.updateVariableStatement(statement, statement.modifiers, list)
	}
	if (ts.isClassDeclaration(node)) {
		node = ts.factory.updateClassDeclaration(
			node,
			node.modifiers,
			node.name,
			node.typeParameters,
			node.heritageClauses,
			node.members.filter(isPublic)
		)
	}
	// The declarations are emitted by TypeScript. Remove local module qualifiers
	// for readability and link the supporting types below each entry.
	return printer
		.printNode(ts.EmitHint.Unspecified, node, source)
		.trim()
		.replace(/import\("\.[^"]+"\)\./g, '')
}

const byName = (a, b) => a.localeCompare(b, 'en')
function sectionName(section) {
	return section.exports.keys().next().value ?? section.target.name
}
const ordered = [...sections.values()].sort((a, b) => byName(sectionName(a), sectionName(b)))
const anchors = new Map(ordered.map((section, index) => [section, `api-${index + 1}`]))
const link = (name, section) => `[\`${name}\`](#${anchors.get(section)})`
const output = [
	`# tsculpt ${pkg.version} API reference`,
	'This reference covers the public TypeScript exports and the local types used in their signatures. ' +
		'Use the index to find functions, options, and types. Class entries list public members. ' +
		'For computed geometry, see MeshBase, ContourBase, LocalFrameBase, and Computed for instance operations.',
	'## Export index',
]

for (const [moduleName] of entryPoints) {
	const exports = ordered.flatMap((section) =>
		[...section.exports]
			.filter(([, modules]) => modules.includes(moduleName))
			.map(([name]) => [name, section])
	)
	exports.sort(([a], [b]) => byName(a, b))
	output.push(
		`### \`${moduleName}\``,
		exports.map(([name, section]) => `- ${link(name, section)}`).join('\n')
	)
}

for (const [title, exported] of [
	['Public exports', true],
	['Supporting types', false],
]) {
	output.push(`## ${title}`)
	for (const section of ordered.filter(({ exports }) => Boolean(exports.size) === exported)) {
		const heading = exported ? [...section.exports.keys()].join(', ') : section.target.name
		output.push(`<a id="${anchors.get(section)}"></a>\n\n### ${heading}`)
		if (exported) {
			const imports = [...section.exports].map(
				([name, modules]) =>
					`\`${name}\` from ${modules.map((module) => `\`${module}\``).join(', ')}`
			)
			output.push(imports.join(' · '))
		}
		const declarations = section.declarations.map(declarationText).join('\n')
		output.push(`\`\`\`ts\n${declarations}\n\`\`\``)
		const references = [...section.references].sort((a, b) =>
			byName(sectionName(a), sectionName(b))
		)
		if (references.length) {
			output.push(
				`See also ${references.map((reference) => link(sectionName(reference), reference)).join(', ')}.`
			)
		}
	}
}

const destination = resolve(dist, 'api-reference.md')
writeFileSync(destination, `${output.join('\n\n')}\n`)
console.log(`Generated ${relative(root, destination)} with ${ordered.length} API entries`)
