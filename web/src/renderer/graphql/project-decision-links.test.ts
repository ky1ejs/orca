import { readFileSync } from 'node:fs';
import { buildASTSchema, parse, validate, visit } from 'graphql';
import { describe, expect, it } from 'vitest';
import {
  AcknowledgeDecisionDocument,
  AnswerDecisionDocument,
  CancelDecisionDocument,
  DecisionChangedDocument,
  DecisionDocument,
  DecisionProjectLinksDocument,
  MyDecisionChangedDocument,
  ProjectDecisionLinksDocument,
  ProjectDocument,
  ReopenDecisionDocument,
} from './__generated__/generated.js';

const schema = parse(
  readFileSync(new URL('../../../../backend/src/schema/schema.graphql', import.meta.url), 'utf8'),
);
const current = buildASTSchema(schema);
const previous = buildASTSchema(
  visit(schema, {
    ObjectTypeDefinition(node) {
      const field =
        node.name.value === 'Decision'
          ? 'blockedProjects'
          : node.name.value === 'Project'
            ? 'blockingDecisions'
            : undefined;
      return field ? { ...node, fields: node.fields?.filter((f) => f.name.value !== field) } : node;
    },
  }),
);

describe('project decision links during a rollout', () => {
  it('keeps pages, actions and subscriptions valid on both schemas', () => {
    for (const document of [
      ProjectDocument,
      DecisionDocument,
      AnswerDecisionDocument,
      CancelDecisionDocument,
      ReopenDecisionDocument,
      AcknowledgeDecisionDocument,
      DecisionChangedDocument,
      MyDecisionChangedDocument,
    ]) {
      expect(validate(previous, document)).toEqual([]);
      expect(validate(current, document)).toEqual([]);
    }
  });

  it('asks for the new fields in separate read-only operations', () => {
    for (const [document, field] of [
      [DecisionProjectLinksDocument, 'blockedProjects'],
      [ProjectDecisionLinksDocument, 'blockingDecisions'],
    ] as const) {
      expect(validate(current, document)).toEqual([]);
      expect(validate(previous, document).map(({ message }) => message)).toEqual([
        expect.stringContaining(`Cannot query field "${field}"`),
      ]);
    }
  });
});
