/**
 * A long description, the kind an agent writes into a project or a task:
 * headings, lists, a quote and, near the end, a link. No task IDs, which
 * would need the app's workspace and GraphQL providers.
 */
export const longDescription = [
  '## Goal',
  'Cut the steps between the cart and a paid order from five to three, without losing the address checks that stop failed deliveries.',
  '',
  '## Background',
  'Customers drop off at the delivery step more than anywhere else. The session recordings show three patterns:',
  '',
  '1. They re-enter an address the account already holds.',
  '2. They wait for the delivery quote, which takes up to four seconds.',
  '3. They leave when the promo code field rejects a code without saying why.',
  '',
  '## Scope',
  '- Merge the address and delivery steps into one page.',
  '- Load delivery quotes while the customer is still on the cart.',
  '- Explain every promo code rejection in plain words.',
  '- Keep guest checkout working, including the saved cart from `cart-v2`.',
  '',
  '## Out of scope',
  '- New payment providers.',
  '- The mobile app, which has its own checkout.',
  '',
  '## Risks',
  '> Merging steps moves the address check later, so a bad address could reach payment.',
  '',
  'We keep the check, but run it as the customer types.',
  '',
  '## Notes',
  'The design review is on Thursday. The notes are in the [design doc](https://example.com/design).',
].join('\n');

export const shortDescription = 'Fewer steps from cart to paid.';
