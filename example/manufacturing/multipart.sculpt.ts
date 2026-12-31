import {
	type AMesh,
	type Decimal,
	box,
	exportMultipart,
	frameBase,
	info,
	note,
	readMultipart3mf,
	union,
	v3,
} from 'tsculpt'

// Multi-part export demo (add-multipart-export). Two instances of one named
// body and a second part are exported together as a 3MF project and as
// separate print-ready part files. Both outputs share a placement manifest
// with millimeter units, stable part ids and separate assembly and print
// transforms; the demo reads the 3MF package back and reports names, units,
// instances and transforms. Controls are demo-local model parameters with safe
// ranges; every boundary value still exports valid packages and files.
// Runnable example: `example/manufacturing/multipart.sculpt.ts`.
export default async function multipartExportDemo({
	'Assembly spacing': spacing = 14 as Decimal<10, 24>,
	'Print rotation': rotation = 0 as Decimal<0, 90>,
} = {}) {
	note`
		## Expected behaviour

		Two instances of **Bracket body** and one **Spacer body** are exported to
		both a 3MF project and separate STL part files. The **Status** panel shows
		readback of the two definitions, three placements, millimeter units and
		both assembly and print transforms; changing the controls updates the
		placements without losing instancing or part names.
	`
	const body = (await box({ radius: v3(4, 3, 2) }).compute()) as AMesh
	const second = (await box({ radius: v3(2, 2, 5) }).compute()) as AMesh
	const radians = (rotation * Math.PI) / 180
	const tiltedZ: [number, number, number] = [0, Math.sin(radians), Math.cos(radians)]
	const assemblyLeft = frameBase({ origin: [-spacing, 0, 0] })
	const assemblyRight = frameBase({ origin: [spacing, 0, 0] })
	const assemblySecond = frameBase({ origin: [0, spacing, 3] })
	const printLeft = frameBase({ origin: [-spacing, 0, 6], z: tiltedZ })
	const printRight = frameBase({ origin: [spacing, 0, 6], z: tiltedZ })
	const printSecond = frameBase({ origin: [0, spacing, 9], z: tiltedZ })

	const exported = exportMultipart({
		parts: [
			{ id: 'bracket', name: 'Bracket body', mesh: body },
			{ id: 'spacer', name: 'Spacer body', mesh: second },
		],
		placements: [
			{
				id: 'bracket-left',
				name: 'Bracket left',
				partId: 'bracket',
				assemblyTransform: assemblyLeft,
				printTransform: printLeft,
			},
			{
				id: 'bracket-right',
				name: 'Bracket right',
				partId: 'bracket',
				assemblyTransform: assemblyRight,
				printTransform: printRight,
			},
			{
				id: 'spacer',
				partId: 'spacer',
				assemblyTransform: assemblySecond,
				printTransform: printSecond,
			},
		],
		format: 'both',
	})
	const readback = readMultipart3mf(exported.package!)
	info(
		`multipart export: ${exported.manifest.definitions.length} definitions, ${exported.manifest.placements.length} placements, units ${readback.units}, 3MF entries ${readback.entries.length}, separate files ${exported.partFiles.length}`
	)
	info(
		`readback: ${readback.objects.map((object) => object.name).join(', ')}; placements ${readback.buildItems.length}; part ids ${readback.objects.map((object) => object.partId).join(', ')}`
	)
	const first = exported.manifest.placements[0]!
	info(
		`transforms: ${first.name} assembly [${first.assemblyTransform.origin.map((v) => v.toFixed(1)).join(', ')}] print [${first.printTransform.origin.map((v) => v.toFixed(1)).join(', ')}]`
	)
	info(
		`separate files: ${exported.partFiles.map((file) => file.name).join(', ')} + ${exported.manifestFile.name}`
	)

	const placed: AMesh[] = [
		assemblyLeft.place(body),
		assemblyRight.place(body),
		assemblySecond.place(second),
	]
	return (await union(placed[0]!, ...placed.slice(1)).compute()) as AMesh
}
