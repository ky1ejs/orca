import { Kind, parse, print, type ExecutionResult } from 'graphql';
import { makeOperation, mapExchange } from 'urql';

// Match the existing response shape on servers that predate decision metadata.
// __typename identifies the legacy kind value so it can be normalized to null.
const legacyMetadata = parse(
  'fragment DecisionMetadata on Decision { title: question kind: __typename }',
).definitions[0];

function isUnsupportedMetadata(result: ExecutionResult | null): boolean {
  return (
    !!result &&
    result.data === undefined &&
    !!result.errors?.length &&
    result.errors.every(
      ({ message, path }) =>
        path === undefined &&
        /^Cannot query field "(title|kind)" on type "Decision"\./.test(message),
    )
  );
}

/** Web and backend deployments can overlap. Retry a rejected metadata query once. */
export const decisionMetadataExchange = mapExchange({
  onOperation(operation) {
    if (operation.kind !== 'query') return operation;
    const metadata = operation.query.definitions.find(
      (node) => node.kind === Kind.FRAGMENT_DEFINITION && node.name.value === 'DecisionMetadata',
    );
    if (!metadata) return operation;

    const decisionList = operation.query.definitions.some(
      (node) =>
        node.kind === Kind.OPERATION_DEFINITION &&
        (node.name?.value === 'MyDecisions' || node.name?.value === 'DecisionQueue'),
    );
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
        if (!isUnsupportedMetadata(result)) return response;

        const query = print({
          ...operation.query,
          definitions: operation.query.definitions.map((node) =>
            node === metadata ? legacyMetadata : node,
          ),
        });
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
          return this.__typename === 'Decision' && key === 'kind' && value === 'Decision'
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
