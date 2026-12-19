import js from '@eslint/js';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default tseslint.config(
    { ignores: ['node_modules'] },
    { files: ['**/*.js'], extends: [js.configs.recommended], languageOptions: { globals: globals.node } },
    { files: ['**/*.ts'], extends: [js.configs.recommended, tseslint.configs.recommended], languageOptions: { globals: globals.node } },
    // Mock and test code handles loosely shaped data.
    { files: ['dev/**/*.ts', 'test/**/*.ts'], rules: { '@typescript-eslint/no-explicit-any': 'off' } },
);
