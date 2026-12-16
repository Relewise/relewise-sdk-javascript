// Each package installs its own parser and runs ESLint from its own directory.
module.exports = (parser, generated = []) => [
    { ignores: ['src/**/generated/**', ...generated] },
    {
        files: ['src/**/*.{js,ts}'],
        languageOptions: { parser },
        rules: {
            'no-console': process.env.NODE_ENV === 'production' ? 'warn' : 'off',
            'no-debugger': process.env.NODE_ENV === 'production' ? 'warn' : 'off',
            indent: ['error', 4],
            quotes: ['error', 'single'],
            semi: ['error', 'always'],
            'comma-dangle': ['error', 'always-multiline'],
            eqeqeq: ['error', 'smart'],
            'lines-between-class-members': ['error', 'always', { exceptAfterSingleLine: true }],
            'space-before-function-paren': ['error', 'never'],
        },
    },
];
