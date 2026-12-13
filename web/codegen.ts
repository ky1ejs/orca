import type { CodegenConfig } from '@graphql-codegen/cli';

const config: CodegenConfig = {
  schema: '../backend/src/schema/schema.graphql',
  documents: ['src/renderer/graphql/**/*.ts', '!src/renderer/graphql/__generated__/**'],
  generates: {
    'src/renderer/graphql/__generated__/generated.ts': {
      // typescript-operations generates the enums and input types that the
      // operations use, so the schema-wide `typescript` plugin isn't needed.
      // Type a component's data with the query or fragment type, not a schema
      // object type.
      plugins: ['typescript-operations', 'typed-document-node'],
      config: {
        // TypeScript enums (`TaskStatus.Done`), as the renderer uses them.
        enumType: 'native',
        // urql adds `__typename` to every selection set except the
        // operation's root, so the result types say the same.
        nonOptionalTypename: true,
        skipTypeNameForRoot: true,
        scalars: {
          DateTime: 'string',
        },
      },
    },
  },
};

export default config;
