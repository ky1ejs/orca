import type { CombinedError } from 'urql';

/** The server's own message for a failed operation, or urql's when there is none. */
export function graphQLErrorMessage(error: CombinedError): string {
  return error.graphQLErrors[0]?.message ?? error.message;
}
