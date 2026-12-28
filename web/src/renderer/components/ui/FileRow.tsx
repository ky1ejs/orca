import { Download, Ellipsis, FileText } from 'lucide-react';
import { IconButton } from './IconButton.js';
import { Menu } from './Menu.js';

interface FileRowProps {
  name: string;
  type: string;
  size: string;
  onDownload: () => void;
  onCopyLink?: () => void;
  onRemove?: () => void;
}

export function FileRow({ name, type, size, onDownload, onCopyLink, onRemove }: FileRowProps) {
  const actions = [
    ...(onCopyLink ? [{ value: 'copy', label: 'Copy link' }] : []),
    ...(onRemove ? [{ value: 'remove', label: 'Remove', destructive: true }] : []),
  ];
  return (
    <div className="flex min-h-9 items-center gap-3">
      <span
        aria-hidden="true"
        className="grid size-9 shrink-0 place-items-center rounded-md bg-surface-band text-fg-secondary"
      >
        <FileText className="size-4" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="break-words text-label-md text-fg">{name}</p>
        <p className="text-label-sm text-fg-muted">
          {type}, {size}
        </p>
      </div>
      <IconButton label={`Download ${name}`} icon={<Download />} onClick={onDownload} />
      {actions.length > 0 && (
        <Menu
          label={`Actions for ${name}`}
          items={actions}
          onSelect={(value) => (value === 'copy' ? onCopyLink?.() : onRemove?.())}
          trigger={(triggerProps) => (
            <IconButton {...triggerProps} label={`Actions for ${name}`} icon={<Ellipsis />} />
          )}
        />
      )}
    </div>
  );
}
