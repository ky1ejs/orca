import { useRef, useState } from 'react';
import type { ProjectCheckInput } from '../../graphql/__generated__/generated.js';
import { useUpdateProject } from '../../hooks/useGraphQL.js';
import { graphQLErrorMessage } from '../../utils/graphql-error.js';
import { Button } from '../ui/Button.js';
import { Field } from '../ui/Field.js';
import { SectionHeading } from '../ui/SectionHeading.js';

type DraftCheck = ProjectCheckInput & { key: number };

export function ProjectChecks({
  projectId,
  checks,
  updatedAt,
  refresh,
}: {
  projectId: string;
  checks: readonly ProjectCheckInput[];
  updatedAt: string;
  refresh: () => void;
}) {
  const { updateProject, fetching } = useUpdateProject();
  const [draft, setDraft] = useState<{ checks: DraftCheck[]; updatedAt: string } | null>(null);
  const [error, setError] = useState<string>();
  const nextKey = useRef(0);

  const newCheck = (check: ProjectCheckInput = { text: '', met: false }): DraftCheck => ({
    text: check.text,
    met: check.met,
    key: nextKey.current++,
  });

  function edit() {
    setError(undefined);
    setDraft({
      checks: checks.length ? checks.map((check) => newCheck(check)) : [newCheck()],
      updatedAt,
    });
  }

  async function save() {
    if (!draft || fetching) return;
    setError(undefined);
    const result = await updateProject(projectId, {
      doneWhen: draft.checks.map(({ text, met }) => ({ text: text.trim(), met })),
      ifUpdatedAt: draft.updatedAt,
    });
    if (result.error) {
      setError(graphQLErrorMessage(result.error));
      refresh();
      return;
    }
    setDraft(null);
  }

  if (!draft && !checks.length) {
    return (
      <Button variant="secondary" onClick={edit}>
        Add Done when checks
      </Button>
    );
  }

  return (
    <section aria-labelledby="project-checks-heading">
      <SectionHeading
        id="project-checks-heading"
        title="Done when"
        count={checks.length}
        action={
          !draft && (
            <Button size="sm" variant="quiet" onClick={edit}>
              Edit checks
            </Button>
          )
        }
      />
      {draft ? (
        <form
          className="space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          {draft.checks.map((check, index) => {
            const editCheck = (next: Partial<ProjectCheckInput>) =>
              setDraft({
                ...draft,
                checks: draft.checks.map((item) =>
                  item.key === check.key ? { ...item, ...next } : item,
                ),
              });
            return (
              <div
                key={check.key}
                className="grid gap-2 border-b border-edge-subtle pb-3 sm:grid-cols-[minmax(0,1fr)_auto_auto] sm:items-end"
              >
                <Field
                  label={`Check ${index + 1}`}
                  value={check.text}
                  onChange={(text) => editCheck({ text })}
                  disabled={fetching}
                  inputProps={{ required: true }}
                />
                <Field
                  type="select"
                  label={`Status of check ${index + 1}`}
                  value={check.met ? 'met' : 'unmet'}
                  options={[
                    { value: 'unmet', label: 'Not met' },
                    { value: 'met', label: 'Met' },
                  ]}
                  onChange={(status) => editCheck({ met: status === 'met' })}
                  disabled={fetching}
                />
                <Button
                  variant="danger"
                  size="lg"
                  aria-label={`Remove check ${index + 1}`}
                  disabled={fetching}
                  onClick={() =>
                    setDraft({
                      ...draft,
                      checks: draft.checks.filter((item) => item.key !== check.key),
                    })
                  }
                >
                  Remove
                </Button>
              </div>
            );
          })}
          <div className="flex flex-wrap gap-2">
            <Button
              type="submit"
              busy={fetching}
              disabled={draft.checks.some(({ text }) => !text.trim())}
            >
              Save checks
            </Button>
            <Button
              variant="secondary"
              disabled={fetching}
              onClick={() => setDraft({ ...draft, checks: [...draft.checks, newCheck()] })}
            >
              Add check
            </Button>
            <Button
              variant="quiet"
              disabled={fetching}
              onClick={() => {
                setDraft(null);
                setError(undefined);
              }}
            >
              Cancel
            </Button>
          </div>
          {error && (
            <p role="alert" className="text-body text-error">
              {error}
            </p>
          )}
        </form>
      ) : (
        <ol className="grid gap-x-10 md:grid-cols-2">
          {checks.map(({ text, met }, index) => (
            <li
              key={index}
              className="flex items-baseline gap-3 border-b border-edge-subtle py-2 text-body"
            >
              <span aria-hidden="true" className="text-fg-muted">
                {index + 1}
              </span>
              <span className="min-w-0 flex-1 break-words">{text}</span>
              <span className={`shrink-0 text-label-sm ${met ? 'text-success' : 'text-fg-muted'}`}>
                {met ? 'Met' : 'Not met'}
              </span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
