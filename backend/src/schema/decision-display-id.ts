/** A decision's display ID: the workspace slug, "-D" and its number, such as ORCA-D3. */
export function decisionDisplayId(workspaceSlug: string, number: number): string {
  return `${workspaceSlug.toUpperCase()}-D${number}`;
}

const DISPLAY_ID = /^([a-z0-9][a-z0-9-]*[a-z0-9])-d(\d+)$/i;

/** The workspace slug (lower case) and number in a display ID such as ORCA-D3, or null. */
export function parseDecisionDisplayId(ref: string): { slug: string; number: number } | null {
  const match = DISPLAY_ID.exec(ref.trim());
  return match ? { slug: match[1].toLowerCase(), number: Number(match[2]) } : null;
}
