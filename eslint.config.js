import antfu from '@antfu/eslint-config'

export default antfu({
	formatters: true,
	typescript: true,
	ignores: [
		'legacy/**',
		'docs/**',
		'.agents/**',
		'.claude/**',
	],
	stylistic: {
		semi: false,
		indent: 'tab',
		quotes: 'single',
	},
}, {
	rules: {
		'pnpm/yaml-enforce-settings': 'off',
	},
}, {
	// channels() from @mastra/connect has to be awaited while the Mastra instance is built
	files: ['src/mastra/index.ts'],
	rules: {
		'antfu/no-top-level-await': 'off',
	},
})
