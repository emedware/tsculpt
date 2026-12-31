import { existsSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitepress'

const pressDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const redirects = JSON.parse(readFileSync(resolve(pressDir, 'redirects.json'), 'utf8'))
	.redirects as {
	from: string
	to: string
}[]

/** Static redirect pages for reorganized routes, emitted as part of the
 * site build. They are not navigation/search entries and the sitemap only
 * lists canonical routes. Each target is a real page in the same locale. */
function redirectPlugin(): any {
	const html = (target: string) =>
		`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Redirecting…</title><link rel="canonical" href="${target}"><meta name="robots" content="noindex"><meta http-equiv="refresh" content="0; url=${target}"></head><body><p>This page moved to <a href="${target}">${target}</a>.</p><script>location.replace(${JSON.stringify(target)})</script></body></html>\n`
	return {
		name: 'tsculpt-press-redirects',
		apply: 'build' as const,
		generateBundle() {
			for (const { from, to } of redirects) {
				const rel = from.replace(/\.md$/, '.html')
				for (const [prefix, targetPrefix] of [
					['', '/'],
					['zh-Hans/', '/zh-Hans/'],
				] as const) {
					const target = `${targetPrefix}${to.replace(/\.md$/, '.html')}`
					this.emitFile({ type: 'asset', fileName: `${prefix}${rel}`, source: html(target) })
				}
			}
		},
	}
}

/** Demo bundles are static, pre-bundled ESM assets under press/public/demos.
 * Vite 8 appends `?import` to non-analyzable dynamic imports (Demo.vue loads
 * boot.js and each demo entry that way), and its dev server refuses both to
 * transform files under public/ and to serve public files with that query.
 * Dropping the injected query lets the static public middleware serve them. */
function demoAssetsPlugin(): any {
	return {
		name: 'tsculpt-press-demo-assets',
		apply: 'serve' as const,
		configureServer(server: any) {
			server.middlewares.use((req: any, _res: any, next: any) => {
				const url = req.url as string | undefined
				if (!url?.startsWith('/demos/')) return next()
				const queryAt = url.indexOf('?')
				if (queryAt === -1) return next()
				const params = new URLSearchParams(url.slice(queryAt + 1))
				if (!params.has('import')) return next()
				params.delete('import')
				const rest = params.toString()
				req.url = url.slice(0, queryAt) + (rest ? `?${rest}` : '')
				next()
			})
		},
	}
}

// Task-ordered Guide navigation, independent of OpenSpec capability names
// and order. Grouped navigation lists each page once.
function sidebar(zh: boolean) {
	const p = zh ? '/zh-Hans/docs' : '/docs'
	const item = (en: string, zhText: string, page: string) => ({
		text: zh ? zhText : en,
		link: `${p}/${page}`,
	})
	return [
		{
			text: zh ? '从这里开始' : 'Start here',
			items: [
				item('Quickstart', '快速开始', 'quickstart'),
				item('Feature demos', '功能演示', 'feature-demos'),
				item('Integrated examples', '集成示例', 'integration-demos'),
			],
		},
		{
			text: zh ? '轮廓与面' : 'Profiles and faces',
			items: [
				item('Parametric curves', '参数曲线', 'parametric-curves'),
				item('Text contours', '文本轮廓', 'text-contours'),
				item('Contour offset', '轮廓偏移', 'contour-offset'),
				item('Polygon smoothing', '多边形平滑', 'polygon-smoothing'),
				item('Polygon simplification', '多边形简化', 'polygon-simplification'),
				item('Polygon fillet & chamfer', '多边形圆角与倒角', 'polygon-fillet-chamfer'),
				item('Planar faces with holes', '带孔平面面', 'planar-face-with-holes'),
			],
		},
		{
			text: zh ? '实体' : 'Solids',
			items: [
				item('Booleans & intersection', '布尔运算与相交', 'solid-booleans'),
				item('Convex hull', '凸包', 'convex-hull'),
				item('Lofting solids', '实体放样', 'solid-loft'),
				item('Branching lofts', '分支放样', 'branching-lofts'),
				item('Guided sweeps', '引导扫掠', 'guided-sweep'),
				item('Surface sewing', '曲面缝合', 'surface-sewing'),
				item('Surface patches', '曲面面片', 'surface-patches'),
				item('NURBS surfaces', 'NURBS 曲面', 'nurbs-surfaces'),
				item('Solid deformation', '实体变形', 'solid-deformation'),
				item('Geometric constraints', '几何约束', 'geometric-constraints'),
				item('Shells', '壳体', 'solid-shell'),
				item('Wall draft', '壁面拔模', 'wall-draft'),
				item('Target extrusion', '目标拉伸', 'target-extrusion'),
				item('Solid edge treatments', '实体边缘处理', 'solid-fillet-chamfer'),
				item('Variable-radius fillets', '变半径圆角', 'variable-fillets'),
			],
		},
		{
			text: zh ? '放置与重复' : 'Placement and repetition',
			items: [
				item('Local frames', '局部坐标系', 'local-coordinate-frames'),
				item('Mirroring', '镜像', 'mirror'),
				item('Arrays & patterns', '阵列与图案', 'geometry-patterns'),
			],
		},
		{
			text: zh ? '网格检查与编辑' : 'Mesh inspection and editing',
			items: [
				item('Local mesh edits', '局部网格编辑', 'local-mesh-edits'),
				item('Sections', '截面', 'mesh-section'),
				item('Projection & thickening', '投影与增厚', 'mesh-projection'),
				item('Normals', '法线', 'mesh-normals'),
				item('Repair', '修复', 'mesh-repair'),
				item('Validation', '验证', 'mesh-validation'),
				item('Model diagnostics', '模型诊断', 'model-diagnostics'),
				item('Smoothing', '平滑', 'mesh-smoothing'),
				item('Subdivision', '细分', 'mesh-subdivision'),
				item('Decimation', '抽减', 'mesh-decimation'),
			],
		},
		{
			text: zh ? '调优与导出' : 'Tuning and export',
			items: [
				item('Tessellation controls', '细分控制', 'control-parameters'),
				item('Parameter controls', '参数控件', 'parameter-controls'),
				item('Parameter files', '参数文件', 'parameter-files'),
				item('Manufacturing profiles', '制造配置', 'manufacturing-profiles'),
				item('Mating fits', '配合公差', 'mating-fits'),
				item('Assembly checks', '装配检查', 'assembly-checks'),
				item('Print joints', '打印连接', 'print-joints'),
				item('Fastener seats', '紧固件座', 'fastener-seats'),
				item('Printable threads', '可打印螺纹', 'printable-threads'),
				item('Captive mechanisms', '自锁机构', 'captive-mechanisms'),
				item('Print feature analysis', '打印特征分析', 'print-feature-analysis'),
				item('Build orientation & supports', '构建朝向与支撑', 'build-orientation'),
				item('Build-volume splitting', '构建体积拆分', 'build-volume-splitting'),
				item('Cavity drainage', '空腔排液', 'cavity-drainage'),
				item('Multi-part export', '多部件导出', 'multipart-export'),
				item('Configuration', '配置', 'configuration-loading'),
				item('Preview', '预览', 'mesh-preview'),
				item('Export formats & orientation', '导出格式与朝向', 'mesh-export'),
			],
		},
		{
			text: zh ? '参考' : 'Reference',
			items: [
				item('DSL expressions', 'DSL 表达式', 'dsl'),
				item('CLI geometry compilation', 'CLI 几何编译', 'cli-geometry-compilation'),
			],
		},
		{
			text: zh ? '内部实现' : 'Internals',
			items: [
				item('Geometry model', '几何模型', 'geometry-model'),
				item('Geometry representation', '几何表示', 'geometry-representation'),
				item('Algorithm selection', '算法选择', 'algorithm-selection'),
				item('Algorithm fallback', '算法回退', 'algorithm-fallback'),
				item('Computed runtime', '计算运行时', 'computed-runtime'),
				item('Computed facade', '计算门面', 'computed-facade'),
				item('Computed architecture', '计算架构', 'builders'),
				item('CLI module evaluation', 'CLI 模块求值', 'cli-module-evaluation'),
				item('Benchmarks', '基准测试', 'benchmarks'),
				item('Geometry backend optimizations', '几何后端优化', 'geometry-backend-optimizations'),
				item('Contributing documentation', '贡献文档', 'contributing-docs'),
			],
		},
	]
}

export default defineConfig({
	base: '/',
	title: 'tsculpt',
	description: 'tsculpt documentation — TypeScript 3D mesh generation',
	head: [['link', { rel: 'icon', type: 'image/svg+xml', href: '/tsculpt.svg' }]],
	sitemap: { hostname: 'https://tsculpt.emedware.dev' },
	vite: { plugins: [redirectPlugin(), demoAssetsPlugin()] },
	locales: {
		root: {
			label: 'English',
			lang: 'en',
			themeConfig: {
				nav: [
					{ text: 'Guide', link: '/docs/quickstart' },
					{ text: 'Solids', link: '/docs/solid-booleans' },
					{ text: 'DSL', link: '/docs/dsl' },
					{ text: 'Internals', link: '/docs/geometry-model' },
				],
				sidebar: sidebar(false),
				search: { provider: 'local' },
			},
		},
		'zh-Hans': {
			label: '简体中文',
			lang: 'zh-Hans',
			link: '/zh-Hans/',
			themeConfig: {
				nav: [
					{ text: '指南', link: '/zh-Hans/docs/quickstart' },
					{ text: '实体', link: '/zh-Hans/docs/solid-booleans' },
					{ text: 'DSL', link: '/zh-Hans/docs/dsl' },
					{ text: '内部实现', link: '/zh-Hans/docs/geometry-model' },
				],
				sidebar: sidebar(true),
				search: { provider: 'local' },
			},
		},
	},
	themeConfig: {
		logo: '/tsculpt.svg',
		siteTitle: 'tsculpt',
	},
})
