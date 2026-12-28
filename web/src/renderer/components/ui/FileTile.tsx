import { Ellipsis, Image } from 'lucide-react';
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
    | { state?: 'ready'; onOpen: () => void; onDownload: () => void; onRemove?: () => void }
    | { state: 'uploading'; progress?: number }
    | { state: 'failed'; reason: string; onRetry: () => void; onDismiss: () => void }
  );

export function FileTile(props: FileTileProps) {
  const { name, size, src, state = 'ready' } = props;
  const preview = src ? (
    <img src={src} alt="" className="size-full object-cover object-top" />
  ) : (
    <Image aria-hidden="true" className="size-6 text-fg-muted" />
  );
  const frameClass =
    'relative grid aspect-[16/10] w-full place-items-center overflow-hidden rounded-lg border bg-surface-raised';

  return (
    <div className="min-w-0">
      {props.state === 'uploading' || props.state === 'failed' ? (
        <div className={`${frameClass} ${state === 'failed' ? 'border-error' : 'border-edge'}`}>
          <div
            className={`absolute inset-0 grid place-items-center ${state === 'uploading' ? 'opacity-60' : ''}`}
          >
            {preview}
          </div>
          {props.state === 'uploading' && (
            <div
              role="progressbar"
              aria-label={`Uploading ${name}`}
              aria-valuenow={props.progress}
              className="absolute inset-x-0 bottom-0 h-1 bg-surface-inset"
            >
              <div className="h-full bg-info" style={{ width: `${props.progress ?? 100}%` }} />
            </div>
          )}
        </div>
      ) : (
        <div className="relative">
          <button
            type="button"
            aria-label={`Open ${name}`}
            onClick={props.onOpen}
            className={`focus-ring ${frameClass} border-edge-control hover:border-info`}
          >
            {preview}
          </button>
          <div className="absolute right-1 top-1">
            <Menu
              label={`Actions for ${name}`}
              items={[
                { value: 'download', label: 'Download' },
                ...(props.onRemove
                  ? [{ value: 'remove', label: 'Remove', destructive: true }]
                  : []),
              ]}
              onSelect={(value) => (value === 'download' ? props.onDownload() : props.onRemove?.())}
              trigger={(triggerProps) => (
                <IconButton
                  {...triggerProps}
                  label={`Actions for ${name}`}
                  icon={<Ellipsis />}
                  className="border border-edge bg-surface-overlay"
                />
              )}
            />
          </div>
        </div>
      )}
      <p className="mt-2 break-words text-label-md text-fg">{name}</p>
      {props.state === 'failed' ? (
        <>
          <p className="text-label-sm text-error">{props.reason}</p>
          <div className="flex flex-wrap gap-1">
            <Button variant="secondary" size="sm" onClick={props.onRetry}>
              Retry
            </Button>
            <Button variant="quiet" size="sm" onClick={props.onDismiss}>
              Dismiss
            </Button>
          </div>
        </>
      ) : (
        <p className="text-label-sm text-fg-muted">{state === 'uploading' ? 'Uploading' : size}</p>
      )}
    </div>
  );
}
