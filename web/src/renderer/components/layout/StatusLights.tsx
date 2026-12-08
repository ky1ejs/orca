interface StatusLightsProps {
  /** Omitted where there is no daemon (the web app); its dot is then hidden. */
  daemon?: boolean;
  /** Omitted where there is no local MCP server (the web app). */
  mcpServer?: boolean;
  backend: boolean;
}

function StatusDot({
  connected,
  label,
  showLabel = true,
}: {
  connected: boolean;
  label: string;
  showLabel?: boolean;
}) {
  const statusText = connected ? 'Connected' : 'Disconnected';
  return (
    <span
      className="flex items-center gap-1"
      title={`${label}: ${statusText}`}
      role="status"
      aria-label={`${label}: ${statusText}`}
    >
      <span
        className={`inline-block h-1.5 w-1.5 rounded-full ${connected ? 'bg-success' : 'bg-error'}`}
        data-testid={`status-dot-${label.toLowerCase()}`}
        aria-hidden="true"
      />
      {showLabel && <span className="text-label-xs text-fg-faint">{label}</span>}
    </span>
  );
}

export function StatusLights({ daemon, mcpServer, backend }: StatusLightsProps) {
  return (
    <div className="flex items-center gap-3 px-3 py-1.5" data-testid="status-lights">
      {daemon !== undefined && <StatusDot connected={daemon} label="Daemon" />}
      {mcpServer !== undefined && <StatusDot connected={mcpServer} label="MCP" />}
      <StatusDot connected={backend} label="API" />
    </div>
  );
}

export function StatusLightsCollapsed({ daemon, mcpServer, backend }: StatusLightsProps) {
  return (
    <div
      className="flex flex-col items-center gap-1 py-2"
      data-testid="status-lights-collapsed"
      title={[
        daemon !== undefined && `Daemon: ${daemon ? 'OK' : 'Down'}`,
        mcpServer !== undefined && `MCP: ${mcpServer ? 'OK' : 'Down'}`,
        `API: ${backend ? 'OK' : 'Down'}`,
      ]
        .filter(Boolean)
        .join(', ')}
    >
      {daemon !== undefined && <StatusDot connected={daemon} label="Daemon" showLabel={false} />}
      {mcpServer !== undefined && <StatusDot connected={mcpServer} label="MCP" showLabel={false} />}
      <StatusDot connected={backend} label="API" showLabel={false} />
    </div>
  );
}
