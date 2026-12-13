import tseslint from 'typescript-eslint'

export default tseslint.config(
  tseslint.configs.recommended,
  {
    ignores: ['dist/**', '**/dist/**', 'drizzle/**', 'node_modules/**', '**/*.cjs'],
  },
  {
    rules: {
      '@typescript-eslint/no-explicit-any': 'warn',
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
      // A `!` is an unchecked claim that a value exists; app code checks instead.
      '@typescript-eslint/no-non-null-assertion': 'error',
    },
  },
  {
    // Tests assert on what they just set up, where a `!` is the clearer read.
    files: ['**/*.test.ts', '**/test-support/**'],
    rules: { '@typescript-eslint/no-non-null-assertion': 'off' },
  },
)
