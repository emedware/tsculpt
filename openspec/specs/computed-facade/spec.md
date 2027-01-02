# computed-facade Specification

## Purpose

Let callers chain geometry operations while keeping base classes usable with ordinary resolved inputs.

## Requirements

### Requirement: Deferred construction and calls

`computedClass(Base)` SHALL defer construction and expose marked base methods. Constructors, methods and functions wrapped by `lift` SHALL resolve direct plain, promised and computed arguments in order before invocation.

#### Scenario: Fluent evaluation

- **WHEN** a computed counter starting at 2 chains marked multiply by 3 and add 1 operations
- **THEN** computing the chain yields a base counter with value 7

#### Scenario: Method visibility

- **WHEN** a known counter facade marks add but leaves hidden unmarked
- **THEN** the facade exposes add and hides hidden

#### Scenario: Lifted input

- **WHEN** a lifted difference function receives a promise for 8 and a computation for 3
- **THEN** computing the result yields 5 and invalidating the second input invalidates the difference

### Requirement: Result wrapping

The facade SHALL support same-class chaining, resolve registered result types through their prototype chain and keep plain results computable.

#### Scenario: Cross-class result

- **WHEN** a lifted function asynchronously returns a subclass of a registered counter base
- **THEN** the caller can chain the registered counter methods before awaiting the result

#### Scenario: Scalar result

- **WHEN** a marked value method returns a number
- **THEN** computing its wrapper resolves to that number

#### Scenario: Deferred method check

- **WHEN** a lifted object resolves to a registered class and a queued call targets an unexposed method
- **THEN** computing the queued call rejects without invoking the method

### Requirement: Composable printable geometry

The public facade SHALL accept concrete and deferred geometry throughout the brick and plate construction and resolve the returned expression at the viewer or CLI evaluation boundary.

#### Scenario: A patterned hollow part

- **WHEN** a sculpt patterns the studs and underside tubes, combines them with the body and subtracts the cavity and bores
- **THEN** the complete expression SHALL type-check and evaluate without author-side compute calls, casts or execution caches
- **AND** viewer and CLI SHALL produce matching dimensions and closed parts for both supported heights

### Requirement: Computed expression tags

The public `mesh`, `contour`, and `vector` template tags SHALL return `Computed<AMesh>`, `Computed<AContour>`, and `Computed<Vector>` respectively for concrete, promised, or computed interpolations. The tags SHALL defer operand resolution and expression evaluation until computation and expose the registered composable methods of the result.

#### Scenario: Consistent return contract

- **WHEN** each public tag receives concrete, promised, or computed operands
- **THEN** its result satisfies the corresponding computed return type and can be resolved with `.compute()` or `resolveComputable`
- **AND** tag invocation does not compute interpolated computations or execute expression operations

#### Scenario: Compose before evaluation

- **WHEN** a mesh expression chains a supported mesh transform, or a contour expression is passed into extrusion, before computation
- **THEN** evaluating the resulting computation produces the same geometry as the equivalent public modeling operations

### Requirement: Expression dependency lifecycle

Computed expression results SHALL track computed interpolations as dependencies. Invalidating an operand SHALL invalidate dependent expression results and chained operations, and subsequent evaluation SHALL use current operand values under the active evaluation context.

#### Scenario: Updated operand

- **WHEN** an operand is changed and invalidated after an expression and its transform were evaluated
- **THEN** reevaluating the transformed expression reflects the changed operand without rebuilding the template

#### Scenario: Evaluation context

- **WHEN** an expression containing a deferred primitive is resolved within a scoped generation configuration
- **THEN** the primitive and expression evaluate within that scope using the existing computed runtime semantics

### Requirement: Expression semantics and concrete resolution

Computed tags SHALL preserve existing operator meanings, precedence, and result validation. Evaluation errors SHALL reject computation. Concrete consumers SHALL explicitly resolve computed results; bare `await` SHALL NOT be the documented concrete-resolution contract. Concrete `v2` and `v3` construction and dimension validation SHALL retain their existing contract.

#### Scenario: LEGO union

- **WHEN** a sculpt returns a mesh expression subtracting the opening from the body and unioning studs and inner tubes with `|`
- **THEN** the expression type-checks as `Computed<AMesh>` and resolves to geometry equivalent to the public subtraction and union calls

#### Scenario: Invalid translation

- **WHEN** a mesh expression adds another mesh with `+` and is computed
- **THEN** computation rejects because `+` denotes translation rather than union

#### Scenario: Concrete and invalid results

- **WHEN** a consumer explicitly resolves a valid vector expression or computes a mesh tag whose expression produces a vector
- **THEN** the vector expression yields a concrete vector and the mismatched mesh expression rejects with result-type validation
