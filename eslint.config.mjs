import js from '@eslint/js';
import tseslint from 'typescript-eslint';

export default [
  { ignores: ['**/.next/**', '**/next-env.d.ts', '**/.cache/**', '**/coverage/**'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['packages/motor/src/{dinero,cotizaciones,index}.ts'],
    rules: {
      'no-restricted-globals': ['error', 'parseFloat', 'Number'],
      'no-restricted-properties': [
        'error',
        { object: 'globalThis', property: 'parseFloat' },
        { object: 'globalThis', property: 'Number' },
      ],
    },
  },
];
