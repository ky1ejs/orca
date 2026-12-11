import { GraphQLError } from 'graphql';

/** A GraphQL error for input the caller can fix. */
export function invalidInput(message: string): GraphQLError {
  return new GraphQLError(message, { extensions: { code: 'BAD_USER_INPUT' } });
}
