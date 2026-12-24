import { Node, Project, SyntaxKind } from 'ts-morph'
import type {
	ArrowFunction,
	ExportAssignment,
	Expression,
	FunctionDeclaration,
	FunctionExpression,
	SourceFile,
	VariableDeclaration,
} from 'ts-morph'
import { Plugin } from 'vite'
import { isSculptFileName } from '../sculptFile'

function givenConstant(value: any) {
	const text = typeof value === 'string' ? value : value.getText()
	try {
		// biome-ignore lint: From coder to coder
		return (0, eval)(text)
	} catch (e) {
		return { raw: text }
	}
}

function constantResolver(sourceFile: SourceFile) {
	const topLevelDeclarations = new Map<string, VariableDeclaration>()
	for (const decl of sourceFile.getVariableDeclarations()) {
		const declarationList = decl.getParent()
		const statement = declarationList?.getParent()
		if (statement?.getParent() === sourceFile) topLevelDeclarations.set(decl.getName(), decl)
	}

	const resolving = new Set<string>()
	const resolveConstant = (value: any): any => {
		if (typeof value !== 'string' && Node.isIdentifier(value)) {
			const name = value.getText()
			const decl = topLevelDeclarations.get(name)
			const initializer = decl?.getInitializer()
			if (initializer && !resolving.has(name)) {
				resolving.add(name)
				const resolved = resolveConstant(initializer)
				resolving.delete(name)
				return resolved
			}
		}

		return givenConstant(value)
	}

	return resolveConstant
}

function listExports(sourceFile: SourceFile) {
	const out: [string, Expression | Node][] = []
	for (const [name, decls] of sourceFile.getExportedDeclarations()) {
		for (const decl of decls) {
			let value: Expression | Node | undefined

			if (Node.isExportAssignment(decl)) value = (decl as ExportAssignment).getExpression()
			else if (Node.isVariableDeclaration(decl))
				value = (decl as VariableDeclaration).getInitializer() ?? decl
			else value = decl // functions, classes, enums, etc.

			out.push([name, value ?? decl])
		}
	}
	return out // names include "default" for export default
}
export default function paramMetadataInjector(): Plugin {
	return {
		name: 'vite-plugin-param-metadata',
		enforce: 'pre',
		async transform(code, id) {
			if (!isSculptFileName(id)) return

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
			const functionsMetadata: Record<string, any> = {}
			for (const fnName in exportedFns) {
				const fn = exportedFns[fnName]
				const params = fn.getParameters()
				if (!params.length) continue

				const firstParam = params[0]
				const parametersMetadata: Record<string, any> = {}

				const bindingPattern = firstParam.getNameNode().asKind(SyntaxKind.ObjectBindingPattern)
				if (!bindingPattern) continue

				const elements = bindingPattern.getElements()
				let currentGroup = ''
				for (const el of elements) {
					// Scan leading comments for @group <path> directive
					// Segments separated by ">", empty segments inherit from current path.
					// Bare `// @group` with no content pops one level.
					const leadingComments = el.getLeadingCommentRanges()
					if (leadingComments) {
						for (const c of leadingComments) {
							const m = c.getText().match(/@group\s*(.*)$/)
							if (m) {
								const pathText = m[1].trim()
								if (!pathText) {
									// Bare `// @group` — pop one level
									const parts = currentGroup ? currentGroup.split(' > ') : []
									parts.pop()
									currentGroup = parts.join(' > ')
								} else {
									const segments = pathText.split('>').map((s: string) => s.trim())
									const currentParts = currentGroup ? currentGroup.split(' > ') : []
									const result: string[] = []
									for (let i = 0; i < segments.length; i++) {
										result[i] = segments[i] || currentParts[i] || ''
									}
									currentGroup = result.filter((s) => s).join(' > ')
								}
								break
							}
						}
					}

					const prop = el.getPropertyNameNode()
					let name: string
					if (!prop) name = el.getName()
					else
						switch (prop.getKind()) {
							case SyntaxKind.StringLiteral:
								name = (prop as import('ts-morph').StringLiteral).getLiteralText()
								break
							case SyntaxKind.NoSubstitutionTemplateLiteral:
								name = (prop as import('ts-morph').NoSubstitutionTemplateLiteral).getLiteralText()
								break
							case SyntaxKind.ComputedPropertyName: {
								const expr = (prop as import('ts-morph').ComputedPropertyName).getExpression()
								const evaluated = resolveConstant(expr)
								name =
									typeof evaluated === 'string' ? evaluated : (evaluated?.raw ?? expr.getText())
								break
							}
							default:
								name = prop.getText()
								break
						}

					const initializer = el.getInitializer()
					if (!initializer) continue

					if (initializer.getKind() === SyntaxKind.AsExpression) {
						const asExpr = initializer.asKindOrThrow(SyntaxKind.AsExpression)
						const thisParam: Record<string, any> = {
							default: resolveConstant(asExpr.getExpression()),
						}
						if (currentGroup) thisParam.group = currentGroup
						const typeNode = asExpr.getTypeNode()
						const typeRef = typeNode?.asKind(SyntaxKind.TypeReference)
						if (typeRef && typeNode!.getKind() === SyntaxKind.TypeReference) {
							const kind = typeRef.getTypeName().getText()
							thisParam.type = kind
							thisParam.args = typeRef.getTypeArguments().map(resolveConstant)
						} else if (typeNode?.getKind() === SyntaxKind.UnionType) {
							thisParam.type = 'Union'
							thisParam.args = typeNode
								.getText()
								.split('|')
								.map((t) => resolveConstant(t.trim()))
						} else if (typeNode) thisParam.type = typeNode.getText()
						parametersMetadata[name] = thisParam
					}
				}

				if (Object.keys(parametersMetadata).length > 0) {
					functionsMetadata[fnName] = parametersMetadata
				}
			}

			if (Object.keys(functionsMetadata).length > 0) {
				const insertText = `\nexport const tsculptMetadata = ${JSON.stringify(functionsMetadata, null, 2)};\n`
				code += insertText
			}

			return code
		},
	}
}
