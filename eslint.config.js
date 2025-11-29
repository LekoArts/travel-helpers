import antfu from '@antfu/eslint-config'

export default antfu({
	formatters: true,
	svelte: true,
	stylistic: {
		semi: false,
		indent: 'tab',
		quotes: 'single',
	},
})
