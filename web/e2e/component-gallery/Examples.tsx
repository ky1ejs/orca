import { useId, useState } from 'react';
import { Button } from '../../src/renderer/components/ui/Button.js';
import { ConfirmInPlace } from '../../src/renderer/components/ui/ConfirmInPlace.js';
import { Dialog } from '../../src/renderer/components/ui/Dialog.js';
import { DropSlot } from '../../src/renderer/components/ui/DropSlot.js';
import { FileRow } from '../../src/renderer/components/ui/FileRow.js';
import { FileTile } from '../../src/renderer/components/ui/FileTile.js';
import { OptionCard } from '../../src/renderer/components/ui/OptionCard.js';
import { PropertyRow } from '../../src/renderer/components/ui/PropertyRow.js';
import { SectionHeading } from '../../src/renderer/components/ui/SectionHeading.js';
import { StageBar } from '../../src/renderer/components/ui/StageBar.js';
import { StateBand } from '../../src/renderer/components/ui/StateBand.js';
import type { ReactNode } from 'react';
import boardPreview from './review-board.png';
import phonePreview from './phone-queue.png';

export function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid gap-3 border-t border-edge-subtle py-5 lg:grid-cols-[8rem_minmax(0,1fr)]">
      <h3 className="font-mono text-code text-fg-muted">{label}</h3>
      <div className="min-w-0">{children}</div>
    </div>
  );
}

const statuses = [
  { value: 'writing', label: 'Writing' },
  { value: 'review', label: 'In review' },
  { value: 'merged', label: 'Merged' },
];
const stages = ['Writing', 'In review', 'Merged'] as const;
const params = new URLSearchParams(location.search);
const longDialog = params.has('long-dialog');

function ConfirmationExamples({ onDelete }: { onDelete: () => void }) {
  const [finishRemoval, setFinishRemoval] = useState<(() => void) | null>(null);
  return (
    <div className="grid justify-items-start gap-2">
      <ConfirmInPlace
        question="Remove for everyone?"
        confirmLabel="Remove"
        cancelLabel="Keep"
        busyLabel="Removing…"
        initiallyAsking
        onConfirm={() => new Promise<void>((resolve) => setFinishRemoval(() => resolve))}
      >
        Remove file
      </ConfirmInPlace>
      {finishRemoval && (
        <Button
          variant="quiet"
          size="sm"
          onClick={() => {
            finishRemoval();
            setFinishRemoval(null);
          }}
        >
          Finish removal
        </Button>
      )}
      <ConfirmInPlace
        question="Remove the archived notes?"
        confirmLabel="Remove notes"
        initiallyAsking
        onConfirm={async () => {
          throw new Error('Example failed removal');
        }}
      >
        Remove archived notes
      </ConfirmInPlace>
      <ConfirmInPlace question="Remove the draft?" onConfirm={onDelete}>
        Delete draft
      </ConfirmInPlace>
    </div>
  );
}

export function Examples({ theme }: { theme: string }) {
  const [status, setStatus] = useState('review');
  const [priority, setPriority] = useState('High');
  const [option, setOption] = useState('start');
  const [dialog, setDialog] = useState<'preview' | 'attach' | null>(null);
  const [action, setAction] = useState('');
  const group = useId();
  const report = (message: string) => () => setAction(message);

  return (
    <>
      <Row label="PropertyRow">
        <div className="grid gap-1.5">
          <PropertyRow
            type="select"
            label="Status"
            value={status}
            onChange={setStatus}
            options={statuses}
          />
          <PropertyRow label="Priority" value={priority} onChange={setPriority} />
        </div>
      </Row>
      <Row label="SectionHeading">
        <SectionHeading
          title="Attachments"
          count={2}
          storageKey={`gallery-${theme}-attachments`}
          action={
            <Button variant="quiet" size="sm" onClick={() => setDialog('attach')}>
              Attach
            </Button>
          }
        >
          <p className="mb-3 text-body text-fg-secondary">Two files attached to this review.</p>
        </SectionHeading>
        <SectionHeading
          title="Sub-tasks"
          count={4}
          storageKey={`gallery-${theme}-sub-tasks`}
          defaultExpanded={false}
        >
          <p className="mb-3 text-body text-fg-secondary">Draft, review, revise and merge.</p>
        </SectionHeading>
        <SectionHeading title="Related tasks" count={0} />
      </Row>
      <Row label="StateBand">
        <div className="grid gap-2">
          <StateBand
            tone="waiting"
            label="Waiting on you"
            primaryAction={{ label: 'Yes, allow', onClick: report('Review limit increased') }}
            quietAction={{ label: 'Keep limit', onClick: report('Review limit kept') }}
          >
            Allow up to three more reviews?
          </StateBand>
          <StateBand tone="neutral" label="Moving">
            In review: second review running
          </StateBand>
        </div>
      </Row>
      <Row label="StageBar">
        <div className="grid gap-3">
          <StageBar stages={stages} current={1} />
          <StageBar stages={stages} current={1} waiting />
        </div>
      </Row>
      <Row label="OptionCard">
        <fieldset className="grid gap-2" aria-label="Review options">
          <OptionCard
            name={group}
            value="start"
            title="Yes, start as drafted"
            detail="Nothing else waits"
            recommended
            checked={option === 'start'}
            onChange={setOption}
          />
          <OptionCard
            name={group}
            value="pause"
            title={params.has('long-option') ? 'x'.repeat(300) : 'Pause the review'}
            detail={
              params.has('long-option') ? 'y'.repeat(300) : 'Unavailable while a review is running'
            }
            checked={false}
            disabled
            onChange={setOption}
          />
          <OptionCard
            name={group}
            value="change"
            title="No, change something first"
            detail="Say what to change"
            checked={option === 'change'}
            onChange={setOption}
          />
        </fieldset>
      </Row>
      <Row label="ConfirmInPlace">
        <ConfirmationExamples onDelete={report('Draft deleted')} />
      </Row>
      <Row label="FileTile / DropSlot">
        <div className="grid grid-cols-2 gap-3 xl:grid-cols-3">
          <FileTile
            name="review-board.png"
            size="22 KB"
            src={boardPreview}
            onOpen={() => setDialog('preview')}
            onDownload={report('Board downloaded')}
            onRemove={report('Board removed')}
          />
          <FileTile
            state="uploading"
            name="phone-queue.png"
            size="12 KB"
            src={phonePreview}
            progress={60}
          />
          <DropSlot />
          <FileTile
            state="failed"
            name="notes.png"
            size="15 KB"
            reason="Upload timed out."
            onRetry={report('Retry requested')}
            onDismiss={report('Failed upload dismissed')}
          />
        </div>
      </Row>
      <Row label="FileRow">
        <FileRow
          name="review-notes.md"
          type="Markdown"
          size="4 KB"
          onDownload={report('Notes downloaded')}
          onCopyLink={report('Link copied')}
          onRemove={report('Notes removed')}
        />
      </Row>
      <Row label="Dialog">
        <Button variant="secondary" onClick={() => setDialog('attach')}>
          Open dialog
        </Button>
        <Dialog
          open={dialog !== null}
          title={dialog === 'preview' ? 'Review board' : 'Attach files'}
          onDismiss={() => setDialog(null)}
          actions={
            <Button variant="quiet" onClick={() => setDialog(null)}>
              Done
            </Button>
          }
        >
          {dialog === 'preview' ? (
            <img src={boardPreview} alt="Example review board" className="w-full rounded-lg" />
          ) : (
            <>
              <p className="text-body text-fg-secondary">Choose files to add to this review.</p>
              {longDialog && (
                <ul className="mt-3 grid gap-2">
                  {Array.from({ length: 40 }, (_, index) => (
                    <li className="rounded-md bg-surface-raised p-3 text-body" key={index}>
                      Review notes {index + 1}
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
        </Dialog>
        <output className="block text-body text-fg-muted">{action}</output>
      </Row>
    </>
  );
}
