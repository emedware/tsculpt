/*
export async function multipart({
	'Board length': boardLength = 60 as Decimal<40, 100>,
	'Board width': boardWidth = 40 as Decimal<25, 80>,
	'Board thickness': boardThickness = 1.6 as Decimal<0.8, 3>,
	'Wall thickness': wall = 2 as Decimal<1.2, 4>,
	'Lid thickness': lidThickness = 1.6 as Decimal<1, 3>,
	'Component height': componentHeight = 8 as Decimal<3, 20>,
	'Mounting hole diameter': mountingHoleDiameter = 3 as Decimal<2, 5>,
	'Mounting inset': mountingInset = 6 as Decimal<4, 12>,
	Fastening: fastening = 'insert' as 'insert' | 'snap',
	'Button diameter': buttonDiameter = 8 as Decimal<3, 12>,
	'Vent count': ventCount = 5 as Integer<1, 8>,
	'Vent diameter': ventDiameter = 2.5 as Decimal<1.5, 4>,
	Label: label = 'BO' as 'BO' | 'BB' | 'OO' | 'BOB' | 'OBO',
	Gasket: gasket = true as boolean,
	'Gasket thickness': gasketThickness = 1.2 as Decimal<0.6, 2.5>,
	'Engrave depth': engraveDepth = 0.4 as Decimal<0.1, 0.8>,
	Exploded: exploded = 0 as Decimal<0, 100>,
} = {}) {
}*/

// becomes

// In our libraries

function parameterBucket<T extends Record<string, unknown>>(defaults: T) {
	return Object.assign(
		(values: Partial<T> = {}) => {
			for (const key in defaults) values[key] ??= defaults[key]
			return values as T
		},
		{ defaults }
	) as {
		(values?: Partial<T>): T
		readonly defaults: T
		readonly Input: Partial<T>
	}
}

// In the sculpt file

const positionBucket = parameterBucket({
	/** X position */ x: 0,
	/** Y position */ y: 0 as Decimal,
	/** Steps */ steps: 1 as Integer<0, 10>,
})

//const materialBucket = ...

export function someExp({
	/** Parameter 1 */ parm1 = 60,
	/** Target position */ target = {} as typeof positionBucket.Input,
	...buckets
} = {}) {
	const { x, y, steps } = positionBucket(buckets)
	positionBucket(target)
	//const { ... } = materialBucket(buckets);
	// We would here have `x` as well as `target.x`
}
