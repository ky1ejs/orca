/**
 * A description written line by line, the way agents write decisions: fields
 * one per line with single newlines, a numbered list, a bulleted list,
 * inline code, a blockquote and headings with blank lines around them. No task IDs, which would need the app's
 * workspace and GraphQL providers.
 */
export const description = [
  'Question: Give the sign-in task one more review round, or narrow it?',
  'Kind: choose',
  'Blocks: the inbox views and bug reports.',
  'Where: `web/src/auth`',
  'The open findings:',
  '1. Blocking: the linked state is kept only in memory.',
  '2. Non-blocking: the account picker shows no hint.',
  'Options:',
  '- A: One more round.',
  '- B: Narrow it, then one more round.',
  'Decides: Kyle',
  '',
  '> Quoted from the review.',
  '',
  '## Answer',
  '',
  '## Log',
  '- 2026-12-12 12:10 [loop] Raised when the sign-in task reached the review limit.',
  '',
].join('\n');
