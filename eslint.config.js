import js from '@eslint/js';
import hooks from 'eslint-plugin-react-hooks';
import globals from 'globals';
import ts from 'typescript-eslint';

const features = ['feed', 'account', 'messages', 'discover', 'library'];

export default ts.config(
  { ignores: ['dist', 'server/target', 'dist-mock', 'node_modules', 'design', '**/*.dc.html', '**/.wrangler', '**/node_modules'] },
  js.configs.recommended,
  ...ts.configs.strict,
  hooks.configs.flat['recommended-latest'],
  {
    languageOptions: { globals: { ...globals.browser, ...globals.node } },
    rules: {
      '@typescript-eslint/no-non-null-assertion': 'off',
      '@typescript-eslint/consistent-type-imports': 'error',
      'no-console': 'error',
      '@typescript-eslint/no-dynamic-delete': 'off',
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      // These assume the React Compiler. Gestures here write to DOM nodes through refs on purpose.
      'react-hooks/immutability': 'off',
      'react-hooks/refs': 'off',
      'no-restricted-syntax': [
        'error',
        { selector: "JSXAttribute[name.name='dangerouslySetInnerHTML']", message: 'Event content is hostile. Render text nodes.' },
      ],
    },
  },
  { files: ['tests/**', 'scripts/**', 'server/public/**'], rules: { 'no-console': 'off' } },
  // Features never import each other. Link by URL (src/app/links.ts) instead.
  ...features.map((name) => ({
    files: [`src/features/${name}/**`],
    rules: {
      'no-restricted-imports': [
        'error',
        { patterns: [{ group: features.filter((f) => f !== name).flatMap((f) => [`@/features/${f}`, `@/features/${f}/*`, `**/${f}/**`]), message: 'Features do not import each other. Use links or src/ui, src/nostr.' }] },
      ],
    },
  })),
  { files: ['src/ui/**', 'src/nostr/**', 'src/lib/**'], rules: { 'no-restricted-imports': ['error', { patterns: ['@/features/*', '@/app/*', '**/app/*'] }] } },
);
