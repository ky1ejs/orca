import { Ellipsis, Image } from 'lucide-react';
import type { MouseEvent, ReactNode } from 'react';
import { Button } from './Button.js';
import { IconButton } from './IconButton.js';
import { Menu } from './Menu.js';

interface FileTileBase {
  name: string;
  size: string;
  src?: string;
}

type FileTileProps = FileTileBase &
  (
    | {
        state?: 'ready';
        onOpen: (event: MouseEvent<HTMLButtonElement>) => void;
        onDownload: () => void;
        onCopyLink?: () => void;
        onRemove?: () => void;
        onPreviewRetry?: () => void;
        confirmation?: ReactNode;
      }
    | { state: 'uploading'; progress?: number }
    | {
        state: 'failed';
        reason: string;
        onRetry?: () => void;
        onDismiss: () => void;
      }
  );

export function FileTile(props: FileTileProps) {
  const { name, size, src, state = 'ready' } = props;
  const transient = props.state === 'uploading' || props.state === 'failed';
  const preview = src ? (
    <img src={src} alt={name} className="size-full object-cover object-top" />
  ) : (
    <Image aria-hidden="true" className="size-6 text-fg-muted" />
  );
  const frameClass =
    'relative grid aspect-[16/10] w-full place-items-center overflow-hidden rounded-lg border';

  return (
    <div className="min-w-0">
      {transient ? (
        <div
          className={`${frameClass} bg-surface-raised ${state === 'failed' ? 'border-error' : 'border-edge'}`}
        >
          <div className="absolute inset-0 grid place-items-center opacity-60">{preview}</div>
          {props.state === 'uploading' && (
            <div
              role="progressbar"
              aria-label={`Uploading ${name}`}
              aria-valuenow={props.progress}
              className="absolute inset-x-0 bottom-0 h-1 overflow-hidden bg-surface-inset"
            >
              <div
                className={`h-full bg-info ${props.progress === undefined ? 'attachment-indeterminate' : ''}`}
                style={props.progress === undefined ? undefined : { width: `${props.progress}%` }}
              />
            </div>
          )}
        </div>
      ) : (
        <button
          type="button"
          aria-label={props.onPreviewRetry ? `Retry loading ${name}` : `Open ${name}`}
          onClick={props.onPreviewRetry ?? props.onOpen}
          className={`focus-ring ${frameClass} border-edge-control bg-surface-inset hover:border-info`}
        >
          {props.onPreviewRetry ? (
            <span className="px-2 text-label-sm text-fg-muted">Could not load. Retry</span>
          ) : (
            preview
          )}
        </button>
      )}
      <div className="mt-2 flex items-start gap-1">
        <div className="min-w-0 flex-1">
          <p title={name} className="truncate text-label-md text-fg">
            {name}
          </p>
          {props.state === 'failed' ? (
            <p className="break-words text-label-sm text-error">{props.reason}</p>
          ) : (
            <p className="text-label-sm text-fg-muted">
              {props.state === 'uploading' ? 'Uploading' : size}
            </p>
          )}
        </div>
        {!transient && !props.confirmation && (
          <Menu
            label={`Actions for ${name}`}
            items={[
              { value: 'download', label: 'Download' },
              ...(props.onCopyLink ? [{ value: 'copy', label: 'Copy link' }] : []),
              ...(props.onRemove ? [{ value: 'remove', label: 'Remove', destructive: true }] : []),
            ]}
            onSelect={(value) => {
              if (value === 'download') props.onDownload();
              else if (value === 'copy') props.onCopyLink?.();
              else props.onRemove?.();
            }}
            trigger={(triggerProps) => (
              <IconButton {...triggerProps} label={`Actions for ${name}`} icon={<Ellipsis />} />
            )}
          />
        )}
      </div>
      {!transient && props.confirmation}
      {props.state === 'failed' && (
        <div className="flex flex-wrap gap-1">
          {props.onRetry && (
            <Button variant="secondary" size="sm" onClick={props.onRetry}>
              Retry
            </Button>
          )}
          <Button variant="quiet" size="sm" onClick={props.onDismiss}>
            Dismiss
          </Button>
        </div>
      )}
    </div>
  );
}
