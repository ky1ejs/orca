import js from '@eslint/js';
import { defineConfig, globalIgnores } from 'eslint/config';
import tseslint from 'typescript-eslint';

const noLooseRecords = {
  selector:
    'TSTypeReference[typeName.name="Record"] > TSTypeParameterInstantiation > TSUnknownKeyword',
  message:
    'Avoid Record<string, unknown>. Use a concrete type (e.g., Prisma.XxxUncheckedUpdateInput, Prisma.XxxWhereInput).',
};

export default defineConfig(
  globalIgnores(['**/dist/**', '**/__generated__/**']),
  {
    files: ['**/*.{js,mjs}'],
    extends: [js.configs.recommended],
  },
  {
    files: ['**/*.ts'],
    extends: [js.configs.recommended, tseslint.configs.recommended],
    rules: {
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
      'no-restricted-syntax': [
        'error',
        noLooseRecords,
        {
          // A change published straight to pubsub never reaches webhooks.
          selector: [
            'MemberExpression[property.name="publish"]',
            'MemberExpression[property.value="publish"]',
            'MemberExpression[property.quasis.0.value.cooked="publish"]',
            'ObjectPattern > Property[key.name="publish"]',
          ].join(', '),
          message:
            'Announce changes with writeChanges or writeChange (src/changes.ts), which queue their webhook deliveries in the same transaction.',
        },
      ],
    },
  },
  {
    // The one place that publishes, after the transaction commits.
    files: ['src/changes.ts'],
    rules: {
      'no-restricted-syntax': ['error', noLooseRecords],
    },
  },
  {
    files: ['**/*.test.ts'],
    rules: {
      'no-restricted-syntax': 'off',
    },
  },
);
