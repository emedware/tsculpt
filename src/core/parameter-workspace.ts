import type { ParameterConfig, ParameterVisibility, ParametersConfig } from './types/parameters'

/**
 * Parameter workspace: discovery classification, typed dependency graph for
 * derived/validation expressions, namespaced library buckets, scoped reads,
 * and independent preview/final quality profiles.
 *
 * Expressions are *pure* arithmetic/comparisons over parameter labels — never
 * `eval`. Labels containing spaces are written quoted: `'Curve radius'`.
 * Supported: numbers, identifiers (quoted labels allowed), `+ - * / % **`,
 * unary `- !`, comparisons, `&& ||`, ternary `?:`, parentheses, and the
 * functions `min max clamp abs floor ceil round`.
 */

export type ParameterStatus = 'active' | 'conditional' | 'disabled' | 'hidden'
export type ParameterSourceKind = 'model' | 'builtin' | 'library'

export interface ParameterDiscoveryInfo {
	/** Exports that statically reach this control. Empty/`reachable:false` hides unused-library controls. */
	exports?: string[]
	conditional?: boolean
	reachable?: boolean
	uncertain?: boolean
	/**
	 * Per-export status retained verbatim (never flattened across exports):
	 * only the entry for `selectedExport` decides active/conditional/hidden.
	 * An export absent here does not reach this control.
	 */
	perExport?: Record<string, { status: 'active' | 'conditional'; uncertain: boolean }>
}

export interface ClassifiedParameter {
	key: string
	label: string
	/** Display caption: first JSDoc summary line, falling back to the property identifier. */
	caption: string
	config: ParameterConfig
	source: ParameterSourceKind
	namespace?: string
	status: ParameterStatus
	disabled: boolean
	/** False only for `hidden` (unreachable) controls; filtering never destroys values. */
	visible: boolean
}

export interface ParameterValidationIssue {
	label: string
	message: string
	expression: string
	dependsOn: string[]
}

export interface DerivedEvaluation {
	values: Record<string, unknown>
	ok: boolean
	order: string[]
	issues: ParameterValidationIssue[]
	errors: string[]
	/** Labels actually read by derived expressions evaluated in a visible/active context (excludes validation, visibility and self refs). Render-time reads are supplied separately via classify `readKeys`. */
	reads: string[]
	/** For each read label, the derived expression labels that read it (to attribute reads across exports). */
	readOwners: Record<string, string[]>
}

/** Maps the `reads` array returned by `evaluateDerivedParameters` to its owners even when callers only pass the array. */
const derivedReadOwners = new WeakMap<readonly string[], Record<string, string[]>>()

/** Validation messages to show for an evaluation: errors on failure, none on success (used on initial load too). */
export function validationErrorsForEvaluation(ev: DerivedEvaluation): string[] {
	if (ev.ok) return []
	return ev.errors.length ? [...ev.errors] : ev.issues.map((i) => i.message)
}

/** Stable snapshot key binding parameters to evaluation/preview cache keys. */
export function parameterSnapshotKey(values: Record<string, unknown>): string {
	const entries = Object.keys(values)
		.sort()
		.map((key) => [key, values[key]])
	return JSON.stringify(entries)
}

// ---------------------------------------------------------------------------
// Pure expression evaluator (no eval)
// ---------------------------------------------------------------------------

type Token =
	| { kind: 'number'; value: number }
	| { kind: 'ident'; value: string }
	| { kind: 'string'; value: string }
	| { kind: 'op'; value: string }
	| { kind: 'eof'; value?: undefined }

function tokenize(source: string): Token[] {
	const tokens: Token[] = []
	let i = 0
	while (i < source.length) {
		const ch = source[i]!
		if (ch === ' ' || ch === '\t' || ch === '\n') {
			i++
			continue
		}
		if (ch === "'" || ch === '"') {
			const end = source.indexOf(ch, i + 1)
			if (end < 0) throw new Error(`Unterminated label in expression: ${source}`)
			tokens.push({ kind: 'string', value: source.slice(i + 1, end) })
			i = end + 1
			continue
		}
		if (/[0-9.]/.test(ch)) {
			const m = source.slice(i).match(/^[0-9]*\.?[0-9]+(?:[eE][+-]?[0-9]+)?/)
			tokens.push({ kind: 'number', value: Number(m![0]) })
			i += m![0].length
			continue
		}
		if (/[A-Za-z_$]/.test(ch)) {
			const m = source.slice(i).match(/^[A-Za-z_$][\w$]*/)
			let end = i + m![0].length
			while (source[end] === '.' && /[A-Za-z_$]/.test(source[end + 1] ?? '')) {
				const tail = source.slice(end + 1).match(/^[A-Za-z_$][\w$]*/)!
				end += 1 + tail[0].length
			}
			tokens.push({ kind: 'ident', value: source.slice(i, end) })
			i = end
			continue
		}
		const three = source.slice(i, i + 3)
		const two = source.slice(i, i + 2)
		if (['===', '!=='].includes(three)) {
			tokens.push({ kind: 'op', value: three })
			i += 3
			continue
		}
		if (['**', '<=', '>=', '==', '!=', '&&', '||'].includes(two)) {
			tokens.push({ kind: 'op', value: two })
			i += 2
			continue
		}
		if ('+-*/%<>!?:(),'.includes(ch)) {
			tokens.push({ kind: 'op', value: ch })
			i++
			continue
		}
		throw new Error(`Unexpected character '${ch}' in expression: ${source}`)
	}
	tokens.push({ kind: 'eof' })
	return tokens
}

const FUNCTIONS: Record<string, (...args: number[]) => number> = {
	min: (...a) => Math.min(...a),
	max: (...a) => Math.max(...a),
	clamp: (v, lo, hi) => Math.min(hi, Math.max(lo, v)),
	abs: (v) => Math.abs(v),
	floor: (v) => Math.floor(v),
	ceil: (v) => Math.ceil(v),
	round: (v) => Math.round(v),
}

class ExprParser {
	private pos = 0
	constructor(
		private tokens: Token[],
		private values: Record<string, unknown>
	) {}
	private peek(): Token {
		return this.tokens[this.pos]!
	}
	private next(): Token {
		return this.tokens[this.pos++]!
	}
	private expectOp(op: string) {
		const t = this.next()
		if (t.kind !== 'op' || t.value !== op) throw new Error(`Expected '${op}' in expression`)
	}
	parse(): unknown {
		const v = this.ternary()
		if (this.peek().kind !== 'eof') throw new Error('Trailing tokens in expression')
		return v
	}
	private ternary(): unknown {
		const cond = this.or()
		if (this.peek().kind === 'op' && this.peek().value === '?') {
			this.next()
			const a = this.ternary()
			this.expectOp(':')
			const b = this.ternary()
			return cond ? a : b
		}
		return cond
	}
	private or(): unknown {
		let l = this.and()
		while (this.peek().kind === 'op' && this.peek().value === '||') {
			this.next()
			const r = this.and()
			l = Boolean(l) || Boolean(r)
		}
		return l
	}
	private and(): unknown {
		let l = this.comparison()
		while (this.peek().kind === 'op' && this.peek().value === '&&') {
			this.next()
			const r = this.comparison()
			l = Boolean(l) && Boolean(r)
		}
		return l
	}
	private comparison(): unknown {
		let l = this.additive()
		while (
			this.peek().kind === 'op' &&
			['<', '<=', '>', '>=', '==', '!=', '===', '!=='].includes(this.peek().value as string)
		) {
			const op = (this.next() as { value: string }).value
			const r = this.additive()
			if (op === '<') l = (l as number) < (r as number)
			else if (op === '<=') l = (l as number) <= (r as number)
			else if (op === '>') l = (l as number) > (r as number)
			else if (op === '>=') l = (l as number) >= (r as number)
			else if (op === '==' || op === '===') l = l === r
			else l = l !== r
		}
		return l
	}
	private additive(): unknown {
		let l = this.multiplicative()
		while (this.peek().kind === 'op' && (this.peek().value === '+' || this.peek().value === '-')) {
			const op = (this.next() as { value: string }).value
			const r = this.multiplicative()
			l = op === '+' ? (l as number) + (r as number) : (l as number) - (r as number)
		}
		return l
	}
	private multiplicative(): unknown {
		let l = this.power()
		while (this.peek().kind === 'op' && ['*', '/', '%'].includes(this.peek().value as string)) {
			const op = (this.next() as { value: string }).value
			const r = this.power()
			if (op === '*') l = (l as number) * (r as number)
			else if (op === '/') l = (l as number) / (r as number)
			else l = (l as number) % (r as number)
		}
		return l
	}
	private power(): unknown {
		const base = this.unary()
		if (this.peek().kind === 'op' && this.peek().value === '**') {
			this.next()
			return (base as number) ** (this.power() as number)
		}
		return base
	}
	private unary(): unknown {
		const t = this.peek()
		if (t.kind === 'op' && t.value === '-') {
			this.next()
			return -(this.unary() as number)
		}
		if (t.kind === 'op' && t.value === '!') {
			this.next()
			return !this.unary()
		}
		return this.primary()
	}
	private primary(): unknown {
		const t = this.next()
		if (t.kind === 'number') return t.value
		if (t.kind === 'string') {
			if (!(t.value in this.values)) throw new Error(`Unknown parameter '${t.value}' in expression`)
			return this.values[t.value]
		}
		if (t.kind === 'ident') {
			if (t.value === 'true') return true
			if (t.value === 'false') return false
			if (this.peek().kind === 'op' && this.peek().value === '(') {
				const fn = FUNCTIONS[t.value]
				if (!fn) throw new Error(`Unsupported function '${t.value}' in expression`)
				this.next()
				const args: number[] = []
				if (!(this.peek().kind === 'op' && this.peek().value === ')')) {
					args.push(this.ternary() as number)
					while (this.peek().kind === 'op' && this.peek().value === ',') {
						this.next()
						args.push(this.ternary() as number)
					}
				}
				this.expectOp(')')
				return fn(...args)
			}
			if (!(t.value in this.values)) throw new Error(`Unknown parameter '${t.value}' in expression`)
			return this.values[t.value]
		}
		if (t.kind === 'op' && t.value === '(') {
			const v = this.ternary()
			this.expectOp(')')
			return v
		}
		throw new Error('Unexpected token in expression')
	}
}

export function evaluateParameterExpression(
	expression: string,
	values: Record<string, unknown>
): unknown {
	return new ExprParser(tokenize(expression), values).parse()
}

/** Labels an expression references (quoted strings and identifiers that resolve in `known`). */
export function expressionDependencies(expression: string, known?: Iterable<string>): string[] {
	const knownSet = known ? new Set(known) : undefined
	const deps: string[] = []
	for (const t of tokenize(expression)) {
		if (t.kind === 'string') {
			if (!deps.includes(t.value)) deps.push(t.value)
		} else if (
			t.kind === 'ident' &&
			!(t.value in FUNCTIONS) &&
			t.value !== 'true' &&
			t.value !== 'false'
		) {
			if ((!knownSet || knownSet.has(t.value)) && !deps.includes(t.value)) deps.push(t.value)
		}
	}
	return deps
}

/** Dependency labels for conditional visibility (empty when unconditional). */
export function visibilityDependencies(vis: ParameterVisibility | undefined): string[] {
	if (!vis) return []
	if (typeof vis === 'string') return expressionDependencies(vis)
	return [vis.label]
}

export function isParameterVisible(
	config: ParameterConfig,
	values: Record<string, unknown>
): boolean {
	const vis = config.visibleWhen
	if (!vis) return true
	try {
		if (typeof vis === 'string') return Boolean(evaluateParameterExpression(vis, values))
		const v = values[vis.label]
		if ('equals' in vis) return Object.is(v, vis.equals)
		if ('notEquals' in vis) return !Object.is(v, vis.notEquals)
		if (typeof v !== 'number') return false
		if (vis.gt !== undefined && !(v > vis.gt)) return false
		if (vis.gte !== undefined && !(v >= vis.gte)) return false
		if (vis.lt !== undefined && !(v < vis.lt)) return false
		if (vis.lte !== undefined && !(v <= vis.lte)) return false
		return true
	} catch {
		return false
	}
}

// ---------------------------------------------------------------------------
// Typed dependency graph: derived evaluation + cross-field validation
// ---------------------------------------------------------------------------

function dependenciesOf(label: string, config: ParametersConfig): string[] {
	const c = config[label]
	if (!c) return []
	const deps = new Set<string>()
	for (const d of c.derived?.dependsOn ?? []) deps.add(d)
	if (c.derived && !c.derived.dependsOn)
		for (const d of expressionDependencies(c.derived.expression, Object.keys(config))) deps.add(d)
	for (const d of c.validate?.dependsOn ?? []) deps.add(d)
	if (c.validate && !c.validate.dependsOn)
		for (const d of expressionDependencies(c.validate.expression, Object.keys(config))) deps.add(d)
	for (const d of visibilityDependencies(c.visibleWhen)) deps.add(d)
	return [...deps].filter((d) => d in config)
}

/**
 * Evaluate derived parameters in dependency order and run validations.
 * On a cycle or evaluation error the result is marked not-ok and `values`
 * falls back to `lastValid` (when supplied) so the viewer retains the last
 * good result instead of publishing a broken snapshot.
 */
export function evaluateDerivedParameters(
	config: ParametersConfig,
	values: Record<string, unknown>,
	lastValid?: Record<string, unknown>
): DerivedEvaluation {
	const errors: string[] = []
	const labels = Object.keys(config)
	const state = new Map<string, 'visiting' | 'done'>()
	const order: string[] = []
	const stack: string[] = []
	const visit = (label: string): boolean => {
		if (state.get(label) === 'done') return true
		if (state.get(label) === 'visiting') {
			const cycle = [...stack.slice(stack.indexOf(label)), label]
			errors.push(`Dependency cycle: ${cycle.join(' -> ')}`)
			return false
		}
		state.set(label, 'visiting')
		stack.push(label)
		let ok = true
		// Self-dependency is a cycle of length one even though deps filter it.
		const c = config[label]!
		const rawDeps = new Set<string>(
			c.derived?.dependsOn ??
				(c.derived ? expressionDependencies(c.derived.expression, labels) : [])
		)
		if (rawDeps.has(label)) {
			errors.push(`Dependency cycle: ${label} -> ${label}`)
			ok = false
		}
		for (const dep of dependenciesOf(label, config)) {
			if (dep === label) continue
			if (!visit(dep)) ok = false
		}
		stack.pop()
		state.set(label, 'done')
		order.push(label)
		return ok
	}
	let graphOk = true
	for (const label of labels) if (!visit(label)) graphOk = false

	const next: Record<string, unknown> = { ...(lastValid ?? {}), ...values }
	const issues: ParameterValidationIssue[] = []
	// Config-dependency closure != render reads. `reads` below records only
	// labels actually consumed by derived expressions evaluated in an active
	// (visible) context: validation expressions, visibility conditions and
	// self-references never count, and a derived/validation whose label or
	// dependency is conditionally hidden (visibleWhen false) is not evaluated
	// at all — so e.g. 'Curve radius' (validated by itself, visibleWhen
	// 'Show curve' false) stays conditional instead of being upgraded to
	// active by its own validation config.
	const baseValues = { ...next }
	const visibleInContext = (label: string): boolean => {
		const c = config[label]
		return !c || isParameterVisible(c, baseValues)
	}
	const derivedDepsOf = (label: string): string[] => {
		const c = config[label]!
		if (!c.derived) return []
		return c.derived.dependsOn ?? expressionDependencies(c.derived.expression, labels)
	}
	const reads = new Set<string>()
	const readOwners: Record<string, string[]> = {}
	if (graphOk) {
		for (const label of order) {
			const c = config[label]!
			if (c.derived) {
				if (!visibleInContext(label)) continue
				const deps = derivedDepsOf(label)
				if (deps.some((d) => d in config && !visibleInContext(d))) continue
				try {
					next[label] = evaluateParameterExpression(c.derived.expression, next)
					for (const d of deps) {
						if (d === label) continue
						reads.add(d)
						const owners = readOwners[d]
						if (owners) {
							if (!owners.includes(label)) owners.push(label)
						} else {
							readOwners[d] = [label]
						}
					}
				} catch (e) {
					errors.push(`Derived '${label}': ${e instanceof Error ? e.message : String(e)}`)
				}
			}
		}
		for (const label of labels) {
			const c = config[label]!
			if (!c.validate) continue
			if (!visibleInContext(label)) continue
			const deps = c.validate.dependsOn ?? expressionDependencies(c.validate.expression, labels)
			if (deps.some((d) => d in config && d !== label && !visibleInContext(d))) continue
			try {
				const result = evaluateParameterExpression(c.validate.expression, next)
				if (!result) {
					issues.push({
						label,
						message: c.validate.message ?? `'${label}' failed validation: ${c.validate.expression}`,
						expression: c.validate.expression,
						dependsOn: deps,
					})
				}
			} catch (e) {
				errors.push(`Validation '${label}': ${e instanceof Error ? e.message : String(e)}`)
			}
		}
	}
	const ok = graphOk && errors.length === 0 && issues.length === 0
	const finish = (ev: Omit<DerivedEvaluation, 'reads' | 'readOwners'>): DerivedEvaluation => {
		const list = [...reads]
		derivedReadOwners.set(list, readOwners)
		return { ...ev, reads: list, readOwners }
	}
	if (!ok && lastValid) {
		// Retain last valid snapshot for non-derived keys too: callers must not
		// publish the failing snapshot.
		return finish({
			values: { ...lastValid },
			ok: false,
			order,
			issues,
			errors: [...errors, ...issues.map((i) => i.message)],
		})
	}
	return finish({
		values: next,
		ok,
		order,
		issues,
		errors: [...errors, ...issues.map((i) => i.message)],
	})
}

export function validateParameters(
	config: ParametersConfig,
	values: Record<string, unknown>
): ParameterValidationIssue[] {
	return evaluateDerivedParameters(config, values).issues
}

// ---------------------------------------------------------------------------
// Discovery classification
// ---------------------------------------------------------------------------

export interface ClassifyOptions {
	entries: {
		key: string
		label: string
		config: ParameterConfig
		source: ParameterSourceKind
		namespace?: string
	}[]
	selectedExport?: string
	/** Per-key reachability across exports (static analysis merged with per-evaluation reads). */
	discovery?: Record<string, ParameterDiscoveryInfo>
	/** Real per-evaluation render reads (host/worker); refine active vs conditional and may rescue uncertain statically-unreached generation keys. */
	readKeys?: ReadonlySet<string> | readonly string[]
	/** Derived-expression reads (e.g. `evaluateDerivedParameters().reads`); refine only controls the selected export reaches, never unreached/uncertain ones. */
	derivedReadKeys?: ReadonlySet<string> | readonly string[]
	search?: string
	relevantOnly?: boolean
	includeHidden?: boolean
	/** Current label values for conditional-visibility (`visibleWhen`) filtering. */
	values?: Record<string, unknown>
}

export interface ReachabilityLike {
	labels: Record<string, 'active' | 'conditional'>
	globals: Record<string, 'active' | 'conditional'>
	uncertain?: boolean
}

/** Merge per-export static reachability with (optional) per-evaluation reads for one control. */
export function reachabilityDiscovery(
	reachability: Record<string, ReachabilityLike> | undefined,
	key: string,
	kind: 'label' | 'global'
): ParameterDiscoveryInfo | undefined {
	if (!reachability) return undefined
	const exports_: string[] = []
	let conditional = false
	let uncertain = false
	const perExport: NonNullable<ParameterDiscoveryInfo['perExport']> = {}
	for (const [exp, r] of Object.entries(reachability)) {
		const status = kind === 'label' ? r.labels[key] : r.globals[key]
		if (status) {
			exports_.push(exp)
			perExport[exp] = { status, uncertain: Boolean(r.uncertain) }
			if (status === 'conditional') conditional = true
		}
		if (r.uncertain) uncertain = true
	}
	return {
		exports: exports_,
		conditional,
		uncertain,
		reachable: exports_.length > 0,
		perExport,
	}
}

export interface ReachabilityWithSources extends ReachabilityLike {
	sources?: string[]
	/** Namespaced library controls reached by known library operations. */
	libraryLabels?: Record<string, 'active' | 'conditional'>
}

/** Does a static import specifier denote package `pkg` (`gear-lib`, `./gear-lib`, `@scope/gear-lib`)? */
export function sourceMatchesPackage(source: string, pkg: string): boolean {
	const norm = (s: string) =>
		s
			.replace(/^\.\.?\/+/, '')
			.replace(/\/+$/, '')
			.replace(/\.(ts|js|mts|cts)$/, '')
	const a = norm(source)
	const b = norm(pkg)
	return a === b || a.endsWith(`/${b}`) || b.endsWith(`/${a}`)
}

/** Package name encoded in a namespaced library key (`lib:<pkg>:<label>`), if any. */
export function libraryPackageFromKey(key: string): string | undefined {
	if (!key.startsWith('lib:')) return undefined
	const rest = key.slice('lib:'.length)
	const sep = rest.indexOf(':')
	return sep > 0 ? rest.slice(0, sep) : undefined
}

/**
 * Split viewer config props into model and library buckets. Library keys
 * (`lib:<pkg>:<label>`) are never model entries, even if a caller also merges
 * them into `parametersConfig`; libraryConfig values win on duplicates.
 */
export function splitParameterConfigs(
	parametersConfig: ParametersConfig | false | null | undefined,
	libraryConfig?: ParametersConfig
): { model: ParametersConfig; library: ParametersConfig } {
	const model: ParametersConfig = {}
	const library: ParametersConfig = {}
	for (const [key, config] of Object.entries(parametersConfig || {})) {
		if (libraryPackageFromKey(key) !== undefined) library[key] = config
		else model[key] = config
	}
	for (const [key, config] of Object.entries(libraryConfig ?? {})) library[key] = config
	return { model, library }
}

/** Per-export static reachability subset needed to scope derived reads. */
export interface DerivedReadReachability {
	labels?: Record<string, 'active' | 'conditional'>
	globals?: Record<string, 'active' | 'conditional'>
	sources?: string[]
	/** Derived expression labels declared by this export -> labels they read. */
	derived?: Record<string, string[]>
	uncertain?: boolean
}

/** Is `read` attributed to a derived expression the selected export may claim? */
function derivedReadOwnedBy(
	read: string,
	selected: DerivedReadReachability,
	owners: Record<string, string[]> | undefined,
	pkg?: string
): boolean {
	const readers = owners?.[read]
	if (!readers?.length) return true
	const packageOwned = (owner: string) => pkg !== undefined && libraryPackageFromKey(owner) === pkg
	if (selected.derived) {
		return readers.some((owner) => owner in selected.derived! || packageOwned(owner))
	}
	if (selected.uncertain) {
		return readers.some(
			(owner) =>
				packageOwned(owner) ||
				selected.labels?.[owner] !== undefined ||
				selected.globals?.[owner] !== undefined
		)
	}
	return true
}

/**
 * Scope derived-evaluation reads to the selected export. The union derived
 * evaluation sees every export and library package, so a read produced by
 * another export's derived expression must not affect the selected export's
 * classification. Library reads require the selected export to reference the
 * package; model/builtin reads require the selected export to statically reach
 * the label/key (membership is checked even when the export is uncertain) and,
 * when attribution is available, at least one derived expression owned by the
 * selected export (or, for a library control, by that library package) must
 * have read it. Without a selection or reachability data, reads pass through
 * unchanged (union default).
 */
export function derivedReadsForExport(
	reads: readonly string[],
	reachability: Record<string, DerivedReadReachability> | undefined,
	selectedExport?: string,
	readOwners?: Record<string, string[]>
): string[] {
	if (!reachability || !selectedExport) return [...reads]
	const selected = reachability[selectedExport]
	if (!selected) return [...reads]
	const owners = readOwners ?? derivedReadOwners.get(reads)
	return reads.filter((read) => {
		const pkg = libraryPackageFromKey(read)
		if (pkg !== undefined) {
			if (!(selected.sources ?? []).some((s) => sourceMatchesPackage(s, pkg))) return false
			const readers = owners?.[read]
			if (readers?.length) return derivedReadOwnedBy(read, selected, owners, pkg)
			// Without owner attribution, an uncertain export must not let a
			// library read borrow a sibling's derived expression.
			if (selected.uncertain) return false
			return true
		}
		const status = selected.labels?.[read] ?? selected.globals?.[read]
		if (status === undefined) return false
		const readers = owners?.[read]
		if (readers?.length) {
			if (!derivedReadOwnedBy(read, selected, owners)) return false
			return true
		}
		// Without owner attribution, an uncertain export must not let a
		// conditionally-reached read borrow a sibling's derived expression.
		if (selected.uncertain && status !== 'active') return false
		return true
	})
}

/**
 * Discovery for a library control by package source: an export reaches the
 * library only when static reachability lists that package in its `sources`
 * (unused imports never appear there). Perp-export status is retained so
 * classification resolves against the selected export alone; library calls
 * are opaque, so a reached library control is conditional (uncertain when
 * the export itself is uncertain).
 */
export function libraryReachabilityDiscovery(
	reachability: Record<string, ReachabilityWithSources> | undefined,
	pkg: string,
	key?: string
): ParameterDiscoveryInfo | undefined {
	if (!reachability) return undefined
	const prefix = `lib:${pkg}:`
	const perExport: NonNullable<ParameterDiscoveryInfo['perExport']> = {}
	let uncertain = false
	for (const [exp, r] of Object.entries(reachability)) {
		if (r.uncertain) uncertain = true
		let status: 'active' | 'conditional' | undefined
		if (key) {
			status = r.labels?.[key] ?? r.libraryLabels?.[key]
			const hasPackageLabels = [
				...Object.keys(r.labels ?? {}),
				...Object.keys(r.libraryLabels ?? {}),
			].some((labelKey) => labelKey.startsWith(prefix))
			if (!status && hasPackageLabels) continue
		}
		if (!status && (r.sources ?? []).some((s) => sourceMatchesPackage(s, pkg)))
			status = 'conditional'
		if (status) perExport[exp] = { status, uncertain: Boolean(r.uncertain) }
	}
	const exports_ = Object.keys(perExport)
	return {
		exports: exports_,
		conditional: Object.values(perExport).some((info) => info.status === 'conditional'),
		uncertain,
		reachable: exports_.length > 0,
		perExport,
	}
}

export function classifyParameters(opts: ClassifyOptions): ClassifiedParameter[] {
	const renderRead = new Set(opts.readKeys ?? [])
	const derivedRead = new Set(opts.derivedReadKeys ?? [])
	const search = opts.search?.trim().toLowerCase()
	const out: ClassifiedParameter[] = []
	for (const entry of opts.entries) {
		// Library entries are matched by their namespaced key only: bare model
		// labels (and other packages' keys) must never classify a library
		// control, even when the stripped labels collide.
		const isLibrary = entry.source === 'library'
		const info = isLibrary
			? opts.discovery?.[entry.key]
			: (opts.discovery?.[entry.key] ?? opts.discovery?.[entry.label])
		const matchesRead = (reads: ReadonlySet<string>) =>
			isLibrary ? reads.has(entry.key) : reads.has(entry.key) || reads.has(entry.label)
		const hasRenderRead = matchesRead(renderRead)
		const hasDerivedRead = matchesRead(derivedRead)
		const wasRead = hasRenderRead || hasDerivedRead
		let status: ParameterStatus
		if (info?.perExport) {
			if (opts.selectedExport) {
				const mine = info.perExport[opts.selectedExport]
				if (!mine) {
					// No read may override an export that does not reach this
					// control. Only a statically-unreached model/builtin key
					// with uncertain analysis (generation keys read implicitly
					// by constructors) is retained as conditional and may be
					// rescued by a real render read; union derived reads cannot
					// rescue it (they are not attributed to this export).
					if (entry.source !== 'library' && info.uncertain && (info.exports?.length ?? 0) === 0) {
						status = hasRenderRead ? 'active' : 'conditional'
					} else if (entry.source === 'library' || (info.exports?.length ?? 0) === 0) {
						// Library controls whose package the selected export never
						// references, or controls no export reaches, stay hidden.
						status = 'hidden'
					} else {
						// Other exports reach it: shown disabled, never active.
						status = 'disabled'
					}
				} else {
					// Within a reached export, per-evaluation reads (render or
					// scoped derived) upgrade conditional/uncertain -> active.
					status =
						mine.status === 'conditional' || mine.uncertain
							? wasRead
								? 'active'
								: 'conditional'
							: 'active'
				}
			} else {
				const statuses = Object.values(info.perExport)
				status =
					statuses.length === 0
						? 'hidden'
						: statuses.every((s) => s.status === 'active' && !s.uncertain)
							? 'active'
							: 'conditional'
			}
		} else if (info?.reachable === false || (info?.exports && info.exports.length === 0)) {
			// Explicitly unreachable (incl. unused library with exports: []):
			// hidden even if some other export was globally uncertain.
			status = 'hidden'
		} else if (!opts.selectedExport || !info) {
			// No reachability data: union default — read keys are active, visibleWhen-gated are conditional.
			status =
				entry.config.visibleWhen || entry.config.derived || info?.conditional || info?.uncertain
					? 'conditional'
					: 'active'
			if (wasRead) status = 'active'
		} else if (info.exports?.includes(opts.selectedExport)) {
			status = info.conditional || info.uncertain ? (wasRead ? 'active' : 'conditional') : 'active'
		} else if (info.exports && info.exports.length > 0) {
			status = 'disabled'
		} else {
			status = info?.uncertain ? 'conditional' : 'hidden'
		}
		const visible: boolean =
			Boolean(status !== 'hidden' || opts.includeHidden) &&
			(!opts.values || isParameterVisible(entry.config, opts.values))
		const modelPath =
			entry.source === 'model' && entry.key.startsWith('model:')
				? entry.key.slice('model:'.length)
				: entry.key
		const fallbackCaption =
			entry.source === 'model' ? (modelPath.split('.').pop() ?? modelPath) : entry.label
		const caption = entry.config.caption ?? fallbackCaption
		const result: ClassifiedParameter = {
			key: entry.key,
			label: entry.label,
			caption,
			config: entry.config,
			source: entry.source,
			namespace: entry.namespace,
			status,
			disabled: status === 'disabled',
			visible,
		}
		if (search) {
			const hay =
				`${entry.key} ${entry.label} ${caption} ${entry.config.help ?? ''} ${entry.config.group ?? ''} ${entry.source} ${entry.namespace ?? ''}`.toLowerCase()
			// Search filters: non-matching controls are dropped outright, and
			// a match never "reveals" a control that is not visible (hidden
			// by reachability or by a false visibleWhen) — values stay in
			// the store either way.
			if (!hay.includes(search)) continue
			result.visible = visible && hay.includes(search)
		}
		if (opts.relevantOnly && status !== 'active' && status !== 'conditional') continue
		if (!result.visible) continue
		out.push(result)
	}
	return out
}

// ---------------------------------------------------------------------------
// Recursive groups keyed by source + label path
// ---------------------------------------------------------------------------

export interface ParameterGroupNode {
	key: string
	name: string
	params: ClassifiedParameter[]
	children: ParameterGroupNode[]
}

export function buildParameterGroupTree(params: ClassifiedParameter[]): ParameterGroupNode[] {
	const roots: ParameterGroupNode[] = []
	const byKey = new Map<string, ParameterGroupNode>()
	const rootFor = (p: ClassifiedParameter): ParameterGroupNode => {
		const sourceKey = `${p.source}:${p.namespace ?? ''}`
		let root = byKey.get(sourceKey)
		if (!root) {
			root = {
				key: sourceKey,
				name:
					p.namespace ??
					(p.source === 'model' ? 'Model' : p.source === 'builtin' ? 'Globals' : p.source),
				params: [],
				children: [],
			}
			byKey.set(sourceKey, root)
			roots.push(root)
		}
		return root
	}
	for (const p of params) {
		const root = rootFor(p)
		const segments = (p.config.group ?? '')
			.split(' > ')
			.map((s) => s.trim())
			.filter(Boolean)
		let node = root
		const path = [root.key]
		for (const seg of segments) {
			path.push(seg)
			const key = path.join('>')
			let child = node.children.find((c) => c.key === key)
			if (!child) {
				child = { key, name: seg, params: [], children: [] }
				node.children.push(child)
			}
			node = child
		}
		node.params.push(p)
	}
	const prune = (node: ParameterGroupNode): boolean => {
		node.children = node.children.filter(prune)
		return node.params.length > 0 || node.children.length > 0
	}
	return roots.filter((r) => prune(r) || r.params.length > 0 || r.children.length > 0)
}

// ---------------------------------------------------------------------------
// Namespaced library buckets + scoped reads
// ---------------------------------------------------------------------------

export const libraryKeyPrefix = (pkg: string) => `lib:${pkg}:`

/** Rewrite label refs in an expression via `rewrite`; rewritten refs are emitted as quoted labels (namespaced keys contain ':'). */
export function rewriteExpressionRefs(
	expression: string,
	rewrite: (ref: string) => string
): string {
	const parts: string[] = []
	for (const t of tokenize(expression)) {
		if (t.kind === 'eof') break
		if (t.kind === 'number') parts.push(String(t.value))
		else if (t.kind === 'op') parts.push(t.value)
		else if (t.kind === 'string') {
			const r = rewrite(t.value)
			parts.push(`'${r.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`)
		} else {
			const r = rewrite(t.value)
			if (r !== t.value) parts.push(`'${r.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`)
			else parts.push(t.value)
		}
	}
	return parts.join(' ')
}

export function namespacedLibraryConfig(pkg: string, config: ParametersConfig): ParametersConfig {
	const prefix = libraryKeyPrefix(pkg)
	// Only refs to this library's own labels are namespaced; refs to model
	// labels stay bare and resolve against the union's bare model values.
	const rewriteRef = (ref: string): string =>
		ref.startsWith(prefix) ? ref : ref in config ? prefix + ref : ref
	const rewriteExpr = (expr: string): string => rewriteExpressionRefs(expr, rewriteRef)
	const out: ParametersConfig = {}
	for (const [label, c] of Object.entries(config)) {
		const rewritten: ParameterConfig = { ...c, source: pkg, namespace: pkg }
		// Do not prefix the group with the package: buildParameterGroupTree
		// already names the library root after the package/namespace.
		if (c.derived) {
			rewritten.derived = {
				...c.derived,
				expression: rewriteExpr(c.derived.expression),
				dependsOn: c.derived.dependsOn?.map(rewriteRef),
			}
		}
		if (c.validate) {
			rewritten.validate = {
				...c.validate,
				expression: rewriteExpr(c.validate.expression),
				dependsOn: c.validate.dependsOn?.map(rewriteRef),
			}
		}
		if (typeof c.visibleWhen === 'string') {
			rewritten.visibleWhen = rewriteExpr(c.visibleWhen)
		} else if (c.visibleWhen) {
			rewritten.visibleWhen = { ...c.visibleWhen, label: rewriteRef(c.visibleWhen.label) }
		}
		out[prefix + label] = rewritten
	}
	return out
}

export interface LibraryParameterDescriptor {
	package: string
	/** Package-keyed (namespaced) config, ready to merge into the viewer union. */
	config: ParametersConfig
}

/** Package-keyed descriptor a third-party library exposes to the viewer/host. */
export function libraryParameterDescriptor(
	pkg: string,
	config: ParametersConfig
): LibraryParameterDescriptor {
	return { package: pkg, config: namespacedLibraryConfig(pkg, config) }
}

/**
 * Scoped read interface for a library: reads only its own namespace, falling
 * back to a plain label (model values), and records read labels so hosts can
 * invalidate just the affected nodes. Other packages' values are untouched.
 */
export function createScopedParameterReader(
	pkg: string,
	values: Record<string, unknown>,
	onRead?: (label: string, value: unknown) => void
) {
	const prefix = libraryKeyPrefix(pkg)
	const reads = new Set<string>()
	return {
		reads,
		read<T = unknown>(label: string, fallback?: T): T {
			const namespaced = prefix + label
			const value = namespaced in values ? values[namespaced] : values[label]
			reads.add(label)
			onRead?.(label, value)
			return (value === undefined ? fallback : value) as T
		},
		has(label: string): boolean {
			return prefix + label in values || label in values
		},
		/** Snapshot restricted to this package's namespace (unprefixed labels). */
		snapshot(defaults?: Record<string, unknown>): Record<string, unknown> {
			const out: Record<string, unknown> = { ...(defaults ?? {}) }
			for (const [key, value] of Object.entries(values)) {
				if (key.startsWith(prefix)) out[key.slice(prefix.length)] = value
			}
			return out
		},
	}
}

// ---------------------------------------------------------------------------
// Independent preview/final quality profiles
// ---------------------------------------------------------------------------

export type QualityKind = 'preview' | 'final'
export interface QualityProfiles {
	preview?: Record<string, unknown>
	final?: Record<string, unknown>
}

/**
 * Preview and final quality are independently configurable; neither leaks
 * into the other. Explicit per-operation sampling (e.g. `segments`) is not a
 * generation key and always wins in the tessellation rule, so it is never
 * overridden here — this only merges the chosen profile over `base`.
 */
export function resolveQualityParameters<T extends Record<string, unknown>>(
	base: T,
	profiles: QualityProfiles,
	kind: QualityKind
): T {
	return { ...base, ...(kind === 'preview' ? profiles.preview : profiles.final) }
}

/** Snapshot-bound cache: an entry is reused only while its relevant keys hash identically. */
export class ParameterSnapshotCache<V> {
	private map = new Map<string, V>()
	get(values: Record<string, unknown>, relevantKeys?: readonly string[]): V | undefined {
		return this.map.get(this.key(values, relevantKeys))
	}
	set(values: Record<string, unknown>, value: V, relevantKeys?: readonly string[]): void {
		this.map.set(this.key(values, relevantKeys), value)
	}
	/** Drop every entry whose relevant keys intersect `changedKeys`. */
	invalidateKeys(
		changedKeys: readonly string[],
		relevantKeysOf?: (key: string) => readonly string[]
	): number {
		let dropped = 0
		for (const [key, _] of [...this.map]) {
			const keys = relevantKeysOf?.(key) ?? []
			if (keys.some((k) => changedKeys.includes(k))) {
				this.map.delete(key)
				dropped++
			}
		}
		return dropped
	}
	clear(): void {
		this.map.clear()
	}
	get size(): number {
		return this.map.size
	}
	private key(values: Record<string, unknown>, relevantKeys?: readonly string[]): string {
		if (!relevantKeys) return parameterSnapshotKey(values)
		const sub: Record<string, unknown> = {}
		for (const k of relevantKeys) sub[k] = values[k]
		return parameterSnapshotKey(sub)
	}
}

/** Retain `lastValid` when `candidate` fails validation/derivation (viewer rule). */
export function retainLastValid<T extends Record<string, unknown>>(
	candidate: T,
	evaluation: DerivedEvaluation,
	lastValid?: T
): T {
	if (evaluation.ok || !lastValid) return candidate
	return lastValid
}
