import { Kind, parse, print, visit, type ExecutionResult } from 'graphql';
import { makeOperation, mapExchange } from 'urql';

// Match the existing response shape on servers that predate decision metadata.
// __typename identifies the legacy kind value so it can be normalized to null.
const legacyMetadata = parse(
  'fragment DecisionMetadata on Decision { title: question kind: __typename }',
).definitions[0];

function unsupportedDecisionFields(
  result: ExecutionResult | null,
  metadataSelected: boolean,
  impactSelected: boolean,
): Set<string> | null {
  if (!result || result.data !== undefined || !result.errors?.length) return null;
  const unsupported = new Set<string>();
  for (const { message, path } of result.errors) {
    const field =
      /^Cannot query field "(title|kind|activeBlockedTaskCount)" on type "Decision"\./.exec(
        message,
      )?.[1];
    if (
      path !== undefined ||
      !field ||
      (field === 'activeBlockedTaskCount' ? !impactSelected : !metadataSelected)
    ) {
      return null;
    }
    unsupported.add(field);
  }
  return unsupported;
}

/** Web and backend deployments can overlap. Retry a read rejected for an unavailable decision field once. */
export const decisionMetadataExchange = mapExchange({
  onOperation(operation) {
    if (operation.kind !== 'query') return operation;
    const metadata = operation.query.definitions.find(
      (node) => node.kind === Kind.FRAGMENT_DEFINITION && node.name.value === 'DecisionMetadata',
    );
    const name = operation.query.definitions.find((node) => node.kind === Kind.OPERATION_DEFINITION)
      ?.name?.value;
    const impact = name === 'Task' || name === 'ProjectGoal';
    if (!metadata && !impact) return operation;

    const decisionList = name === 'MyDecisions' || name === 'DecisionQueue';
    const request = operation.context.fetch ?? fetch;
    return makeOperation(operation.kind, operation, {
      fetch: async (input, init) => {
        let response = await request(input, init);
        // A reconnect can serve cached decision data that masks a failed refresh.
        // Give this read one retry before handing the response back to the cache.
        if (
          decisionList &&
          response.status === 503 &&
          !response.headers.has('retry-after') &&
          !init?.signal?.aborted
        ) {
          response = await request(input, init);
        }
        const contentType = response.headers.get('content-type');
        if (typeof init?.body !== 'string' || !contentType?.includes('json')) return response;

        const result = (await response
          .clone()
          .json()
          .catch(() => null)) as ExecutionResult | null;
        const unsupported = unsupportedDecisionFields(result, !!metadata, impact);
        if (!unsupported) return response;

        const query = print(
          visit(operation.query, {
            FragmentDefinition(node) {
              if (node === metadata && (unsupported.has('title') || unsupported.has('kind'))) {
                return legacyMetadata;
              }
            },
            Field(node) {
              if (
                node.name.value === 'activeBlockedTaskCount' &&
                unsupported.has(node.name.value)
              ) {
                // Keep the selected response key so Graphcache can store an explicit null.
                return { ...node, alias: node.name, name: { ...node.name, value: '__typename' } };
              }
            },
          }),
        );
        const fallback = await request(input, {
          ...init,
          body: JSON.stringify({ ...JSON.parse(init.body), query }),
        });

        const fallbackType = fallback.headers.get('content-type');
        if (!fallbackType?.includes('json')) return fallback;
        const payload = (await fallback
          .clone()
          .json()
          .catch(() => null)) as ExecutionResult | null;
        if (!payload?.data) return fallback;

        const body = JSON.stringify(payload, function (this: { __typename?: string }, key, value) {
          return this.__typename === 'Decision' &&
            (key === 'kind' || key === 'activeBlockedTaskCount') &&
            value === 'Decision'
            ? null
            : value;
        });
        const headers = new Headers(fallback.headers);
        headers.delete('content-length');
        headers.delete('content-encoding');
        return new Response(body, {
          status: fallback.status,
          statusText: fallback.statusText,
          headers,
        });
      },
    });
  },
});
