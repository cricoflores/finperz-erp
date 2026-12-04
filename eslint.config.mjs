import js from '@eslint/js';
import tseslint from 'typescript-eslint';

export default [
  { ignores: ['**/.next/**', '**/next-env.d.ts', '**/.cache/**', '**/coverage/**', 'docs/diseno/**'] }, // las maquetas de diseño no son código del producto
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['packages/{motor,importadores,db}/src/**/*.ts'],
    ignores: ['**/*.test.ts'],
    rules: {
      'no-restricted-globals': ['error', 'parseFloat', 'Number', 'Math'],
      'no-restricted-properties': [
        'error',
        { object: 'globalThis', property: 'parseFloat' },
        { object: 'globalThis', property: 'Number' },
        { object: 'globalThis', property: 'Math' },
      ],
      'no-restricted-syntax': ['error', {
        selector: "UnaryExpression[operator='+']",
        message: 'No conviertas importes a números flotantes.',
      }],
    },
  },
];
