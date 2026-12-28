import { Download, Ellipsis, FileText } from 'lucide-react';
import type { ReactNode } from 'react';
import { IconButton } from './IconButton.js';
import { Menu } from './Menu.js';

interface FileRowProps {
  name: string;
  type?: string;
  size: string;
  preview?: ReactNode;
  confirmation?: ReactNode;
  detail?: ReactNode;
  actions?: ReactNode;
  downloading?: boolean;
  onDownload?: () => void;
  onCopyLink?: () => void;
  onRemove?: () => void;
}

export function FileRow({
  name,
  type,
  size,
  preview,
  confirmation,
  detail,
  actions,
  downloading,
  onDownload,
  onCopyLink,
  onRemove,
}: FileRowProps) {
  return (
    <div className="flex min-h-9 items-center gap-3">
      {preview ?? (
        <span
          aria-hidden="true"
          className="grid size-9 shrink-0 place-items-center rounded-md bg-surface-band text-fg-secondary"
        >
          <FileText className="size-4" />
        </span>
      )}
      <div className="min-w-0 flex-1">
        <p title={name} className="break-words text-label-md text-fg">
          {name}
        </p>
        {detail ?? (
          <p className="text-label-sm text-fg-muted">{type ? `${type}, ${size}` : size}</p>
        )}
        {confirmation}
      </div>
      {actions}
      {onDownload && (
        <IconButton
          label={`Download ${name}`}
          icon={<Download />}
          disabled={downloading}
          onClick={onDownload}
        />
      )}
      {!confirmation && (onCopyLink || onRemove) && (
        <Menu
          label={`Actions for ${name}`}
          items={[
            ...(onDownload
              ? [{ value: 'download', label: 'Download', disabled: downloading }]
              : []),
            ...(onCopyLink ? [{ value: 'copy', label: 'Copy link' }] : []),
            ...(onRemove ? [{ value: 'remove', label: 'Remove', destructive: true }] : []),
          ]}
          onSelect={(value) => {
            if (value === 'download') onDownload?.();
            else if (value === 'copy') onCopyLink?.();
            else onRemove?.();
          }}
          trigger={(triggerProps) => (
            <IconButton {...triggerProps} label={`Actions for ${name}`} icon={<Ellipsis />} />
          )}
        />
      )}
    </div>
  );
}
