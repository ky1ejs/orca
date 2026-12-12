/** A decision's display ID: the workspace slug, "-D" and its number, such as ORCA-D3. */
export function decisionDisplayId(workspaceSlug: string, number: number): string {
  return `${workspaceSlug.toUpperCase()}-D${number}`;
}
