declare module 'opentype.js' {
	export interface GlyphPathCommand {
		type: 'M' | 'L' | 'Q' | 'C' | 'Z'
		x?: number
		y?: number
		x1?: number
		y1?: number
		x2?: number
		y2?: number
	}
	export interface Glyph {
		index: number
		advanceWidth: number
		path: { commands: GlyphPathCommand[] }
	}
	export interface Font {
		unitsPerEm: number
		charToGlyphIndex(char: string): number
		charToGlyph(char: string): Glyph
		getKerningValue(leftGlyph: Glyph, rightGlyph: Glyph): number
	}
	export function parse(buffer: ArrayBuffer): Font
	const opentype: { parse(buffer: ArrayBuffer): Font }
	export default opentype
}
