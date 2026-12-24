export default [{
  files: ['**/*.js', '**/*.mjs', '**/*.cjs'],
  languageOptions: { ecmaVersion: 'latest', sourceType: 'module' },
  rules: { 'no-undef': 'warn', 'no-unreachable': 'error', 'no-constant-condition': 'warn',
    'no-eval': 'error', 'no-implied-eval': 'error', 'no-unused-vars': 'warn' }
}];
