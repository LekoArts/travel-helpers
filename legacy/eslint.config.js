import antfu from '@antfu/eslint-config'

export default antfu({
	formatters: true,
	svelte: true,
	typescript: true,
	stylistic: {
		semi: false,
		indent: 'tab',
		quotes: 'single',
	},
}, {
	rules: {
		'pnpm/yaml-enforce-settings': 'off',
	},
})
