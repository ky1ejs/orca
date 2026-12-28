import { createRoot } from 'react-dom/client';
import '../../src/renderer/index.css';
import { CollapsibleContent } from '../../src/renderer/components/shared/CollapsibleContent.js';
import { MarkdownRenderer } from '../../src/renderer/components/markdown/MarkdownRenderer.js';
import { TaskDetailDescription } from '../../src/renderer/components/tasks/TaskDetailDescription.js';
import { longDescription, shortDescription } from './description.js';

/**
 * A project's header with a long description, then one with a short
 * description, then a task's description, each followed by a marker that
 * stands in for the rest of its page.
 */
createRoot(document.getElementById('root')!).render(
  <div className="p-4 md:p-6 max-w-3xl space-y-10">
    <section data-testid="long">
      <h1 className="text-heading-lg font-bold text-fg">Checkout</h1>
      <CollapsibleContent className="mt-4" toggleClassName="mt-1">
        <MarkdownRenderer content={longDescription} />
      </CollapsibleContent>
      <p data-testid="after-long">The project's tasks</p>
    </section>
    <section data-testid="short">
      <h1 className="text-heading-lg font-bold text-fg">Payments</h1>
      <CollapsibleContent className="mt-4" toggleClassName="mt-1">
        <MarkdownRenderer content={shortDescription} />
      </CollapsibleContent>
    </section>
    <section data-testid="task">
      <TaskDetailDescription
        description={[
          longDescription,
          ...Array.from(
            { length: 30 },
            () =>
              'The checkout checks should cover both a saved address and a new address, with the same result in each case. The customer keeps the option to pay as a guest.',
          ),
        ].join('\n\n')}
        taskId="1"
        updateTask={async () => undefined}
      />
      <p>The task's sub-tasks</p>
    </section>
    {/* Room to scroll past the last section. */}
    <div className="h-[600px]" />
  </div>,
);
