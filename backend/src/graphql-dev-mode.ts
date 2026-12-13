import { enableDevMode } from 'graphql';

// GraphQL.js 17 checks for a second copy of the graphql package only in
// development mode, which is off unless enabled. Two copies make its
// `instanceof` checks fail with confusing errors, so turn the check on
// everywhere but production. Imported first so it covers schema building.
if (process.env.NODE_ENV !== 'production') {
  enableDevMode();
}
