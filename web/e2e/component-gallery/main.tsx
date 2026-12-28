import { Download, Ellipsis, Paperclip, X } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { Button } from '../../src/renderer/components/ui/Button.js';
import { Field } from '../../src/renderer/components/ui/Field.js';
import { IconButton } from '../../src/renderer/components/ui/IconButton.js';
import { Menu } from '../../src/renderer/components/ui/Menu.js';
import '../../src/renderer/index.css';

const assignees = [
  { value: '', label: 'Nobody' },
  { value: 'sam', label: 'Sam' },
  { value: 'robin', label: 'Robin' },
];
if (new URLSearchParams(location.search).has('long-select')) {
  assignees.push(
    ...Array.from({ length: 38 }, (_, index) => ({
      value: `person-${index}`,
      label: `Person ${index + 1}`,
    })),
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid gap-3 border-t border-edge-subtle py-5 lg:grid-cols-[8rem_minmax(0,1fr)]">
      <h3 className="font-mono text-code text-fg-muted">{label}</h3>
      <div className="min-w-0">{children}</div>
    </div>
  );
}

function ThemePanel({ theme }: { theme: 'Dark' | 'Light' }) {
  const [action, setAction] = useState('');
  const [assignee, setAssignee] = useState('');
  const [title, setTitle] = useState('');
  const [limit, setLimit] = useState('3');
  const [date, setDate] = useState('2026-12-31');

  return (
    <section
      aria-label={theme}
      className={`${theme.toLowerCase()} min-w-0 bg-surface px-5 py-8 text-fg lg:px-9`}
    >
      <h2 className="mb-4 text-heading-md">{theme}</h2>
      <Row label="Button">
        <div className="flex flex-wrap items-center gap-3">
          <Button>Start loop</Button>
          <Button variant="secondary" icon={<Paperclip />}>
            Attach files
          </Button>
          <Button variant="quiet">Other options</Button>
          <Button variant="danger">Remove</Button>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <Button size="sm">Small</Button>
          <Button size="lg">Large</Button>
          <Button disabled>Disabled</Button>
          <Button busy>Save</Button>
        </div>
      </Row>
      <Row label="IconButton">
        <div className="flex flex-wrap gap-3">
          <IconButton icon={<Download />} label="Download" onClick={() => setAction('Download')} />
          <IconButton icon={<X />} label="Close" onClick={() => setAction('Close')} />
          <IconButton icon={<Ellipsis />} label="More actions unavailable" disabled />
        </div>
      </Row>
      <Row label="Menu">
        <div className="flex min-h-40 flex-wrap items-start gap-3">
          <Menu
            label="File actions"
            items={[
              { value: 'Download', label: 'Download' },
              { value: 'Copy link', label: 'Copy link' },
              { value: 'Remove', label: 'Remove', destructive: true },
            ]}
            onSelect={setAction}
            trigger={(props) => (
              <Button {...props} variant="secondary">
                File actions
              </Button>
            )}
          />
          <output className="text-body text-fg-muted">{action}</output>
        </div>
      </Row>
      <Row label="Field">
        <div className="grid gap-3 xl:grid-cols-2">
          <Field label="Title" value={title} onChange={setTitle} placeholder="Untitled task" />
          <Field
            type="select"
            label="Assignee"
            value={assignee}
            options={assignees}
            onChange={setAssignee}
            placeholder="Nobody"
          />
          <Field
            type="number"
            label="Review limit"
            value={limit}
            onChange={setLimit}
            inputProps={{ min: 1 }}
          />
          <Field type="date" label="Due date" value={date} onChange={setDate} />
          <Field label="Status" value="In review" disabled onChange={() => undefined} />
          <Field label="Project" value="Orca" saving onChange={() => undefined} />
          <Field
            label="Branch"
            value="orca/invalid branch"
            error="Branch names cannot include spaces."
            onChange={() => undefined}
          />
        </div>
      </Row>
    </section>
  );
}

function Gallery() {
  return (
    <main className="fathom-gallery min-h-screen bg-surface font-sans text-fg">
      <header className="px-5 py-8 lg:px-9 lg:py-10">
        <h1 className="text-heading-lg">Fathom components</h1>
      </header>
      <div className="grid md:grid-cols-2">
        <ThemePanel theme="Dark" />
        <ThemePanel theme="Light" />
      </div>
    </main>
  );
}

const root = document.getElementById('root');
if (import.meta.env.DEV && root) createRoot(root).render(<Gallery />);
