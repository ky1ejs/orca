import { useState, useRef, useEffect, useLayoutEffect, memo } from 'react';
import { PenLine } from 'lucide-react';
import { iconSize } from '../../tokens/icon-size.js';
import { MarkdownRenderer } from '../markdown/MarkdownRenderer.js';
import { CollapsibleContent } from '../shared/CollapsibleContent.js';
import type { UpdateTaskInput } from '../../graphql/__generated__/generated.js';

interface TaskDetailDescriptionProps {
  description: string | null;
  isExternal?: boolean;
  taskId: string;
  updateTask: (id: string, input: UpdateTaskInput) => Promise<unknown>;
}

const TASK_COLLAPSE_HEIGHT = { narrow: 24, wide: 32 };
const TASK_COLLAPSE_WORDS = 900;

function exceedsWordLimit(description: string): boolean {
  if (typeof Intl.Segmenter === 'function') {
    let words = 0;
    for (const part of new Intl.Segmenter(undefined, { granularity: 'word' }).segment(
      description,
    )) {
      if (part.isWordLike && ++words > TASK_COLLAPSE_WORDS) return true;
    }
    return false;
  }

  // Estimate length for scripts commonly written without spaces on browsers
  // without Segmenter. The shared height check still determines if text fits.
  const wordCount = description.match(/\S+/g)?.length ?? 0;
  const unspacedCharacters =
    description.match(
      /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/gu,
    )?.length ?? 0;
  return wordCount > TASK_COLLAPSE_WORDS || unspacedCharacters > TASK_COLLAPSE_WORDS;
}

const KBD_CLASS =
  'inline-flex items-center font-mono text-code-sm bg-surface-inset border border-edge-subtle text-fg-muted px-1 py-px rounded-sm leading-none';

export const TaskDetailDescription = memo(function TaskDetailDescription({
  description,
  isExternal = false,
  taskId,
  updateTask,
}: TaskDetailDescriptionProps) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(description ?? '');
  // Kept here, not in CollapsibleContent, so a long description that was
  // open stays open after an edit. Keyed by task, so another task's starts collapsed.
  const [expandedTaskId, setExpandedTaskId] = useState<string | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const keyActionRef = useRef(false);

  useEffect(() => {
    setValue(description ?? '');
  }, [description]);

  useEffect(() => {
    if (editing && textareaRef.current) {
      textareaRef.current.focus();
      textareaRef.current.setSelectionRange(
        textareaRef.current.value.length,
        textareaRef.current.value.length,
      );
    }
  }, [editing]);

  // Fit the editor to its text when it opens, up to its max height, so a long
  // description reads line by line instead of in a six-row window.
  useLayoutEffect(() => {
    const textarea = textareaRef.current;
    if (!editing || !textarea) return;
    textarea.style.height = 'auto';
    textarea.style.height = `${textarea.scrollHeight}px`;
  }, [editing]);

  // While typing, only grow. Shrinking to measure would shorten the page for
  // a moment and make it jump when scrolled to the bottom, and growing only
  // when the text overflows keeps a size set with the resize handle.
  useLayoutEffect(() => {
    const textarea = textareaRef.current;
    if (!textarea || textarea.scrollHeight <= textarea.clientHeight) return;
    textarea.style.height = `${textarea.scrollHeight}px`;
  }, [value]);

  const save = () => {
    const trimmed = value.trim();
    if (trimmed !== (description ?? '').trim()) {
      updateTask(taskId, { description: trimmed === '' ? null : trimmed });
    }
    setEditing(false);
  };

  const cancel = () => {
    setValue(description ?? '');
    setEditing(false);
  };

  if (editing) {
    return (
      <div className="rounded-lg border border-edge-subtle bg-surface-raised/50 p-1">
        <textarea
          ref={textareaRef}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onBlur={() => {
            if (!keyActionRef.current) save();
            keyActionRef.current = false;
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
              keyActionRef.current = true;
              save();
            }
            if (e.key === 'Escape') {
              keyActionRef.current = true;
              cancel();
            }
          }}
          placeholder="Add a description (Markdown supported)"
          className="w-full px-4 py-3 bg-transparent text-fg placeholder-fg-faint text-body focus:outline-none resize-y min-h-[140px] max-h-[70vh]"
          rows={6}
        />
        <div className="flex items-center gap-2 px-3 py-2 border-t border-edge-subtle text-fg-faint text-label-sm">
          <span>Markdown supported.</span>
          <span className="ml-auto inline-flex items-center gap-1.5 touch:hidden">
            <kbd className={KBD_CLASS}>⌘</kbd>
            <kbd className={KBD_CLASS}>↵</kbd>
            <span>save</span>
            <span className="text-edge mx-1">·</span>
            <kbd className={KBD_CLASS}>esc</kbd>
            <span>cancel</span>
          </span>
        </div>
      </div>
    );
  }

  const isEmpty = !description;
  const longDescription = !!description && exceedsWordLimit(description);

  // The frame holds the Show more button outside the clickable area, so
  // pressing it doesn't open the editor. The border lights up only when the
  // click-to-edit area has focus, not when Show more does.
  return (
    <div
      data-testid="task-description"
      className={`rounded-lg border border-edge-subtle transition-colors hover:border-edge hover:bg-surface-raised/40 has-[[role=button]:focus]:border-edge ${
        isEmpty ? 'bg-surface-raised/20' : 'bg-surface-raised/40'
      }`}
    >
      <CollapsibleContent
        collapseHeight={longDescription ? TASK_COLLAPSE_HEIGHT : null}
        expanded={expandedTaskId === taskId}
        onExpandedChange={(open) => setExpandedTaskId(open ? taskId : null)}
        toggleClassName="px-5 pb-3"
      >
        <div
          role="button"
          tabIndex={0}
          onClick={() => setEditing(true)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              setEditing(true);
            }
          }}
          className="group relative px-5 py-4 cursor-text focus:outline-none"
        >
          {isEmpty ? (
            <div className="flex items-center gap-2 text-fg-faint text-body-sm italic">
              <PenLine className={`${iconSize.sm} text-fg-faint`} />
              <span>Add a description...</span>
            </div>
          ) : (
            <MarkdownRenderer content={description} isUntrusted={isExternal} />
          )}
        </div>
      </CollapsibleContent>
    </div>
  );
});
