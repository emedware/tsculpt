import { inject } from 'vue'
import type { Ref } from 'vue'
import type { MenuItem } from 'primevue/menuitem'

/**
 * Shared menu-data provider/injector.
 *
 * Lives in its own module (not in App.vue) and uses a globally-registered
 * Symbol so that `provide` (in App.vue) and `inject` (in child views) always
 * reference the same key — even if Vite ever serves App.vue as two distinct
 * module instances (e.g. one with a `?v=` query and one without, which
 * produces two distinct `Symbol('menuItems')` values).
 */
export const menuDataSymbol = Symbol.for('tsculpt:menuItems')

export interface MenuData {
	hashes: Ref<string[]>
	extraMenuItems: Ref<MenuItem[]>
	hash: Ref<string>
}

export function useMenuItems(): MenuData {
	return inject(menuDataSymbol) as MenuData
}
