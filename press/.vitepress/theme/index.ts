import DefaultTheme from 'vitepress/theme'
import './custom.css'
import Demo from './components/Demo.vue'

export default {
	...DefaultTheme,
	enhanceApp(ctx: any) {
		ctx.app.component('Demo', Demo)
	},
}
