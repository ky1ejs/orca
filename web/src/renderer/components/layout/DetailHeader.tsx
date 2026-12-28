import type { ReactNode } from 'react';
import { Pencil, Trash } from 'lucide-react';
import { iconSize } from '../../tokens/icon-size.js';
import { ConfirmInPlace } from '../ui/ConfirmInPlace.js';

interface DetailHeaderProps {
  title: string;
  largeTitle?: boolean;
  onEdit: () => void;
  /** Asked before deleting, such as "Delete this project?". */
  deleteQuestion: string;
  onDelete: () => void | Promise<void>;
  /** Buttons before Edit, such as "Mark done". */
  actions?: ReactNode;
  /** Lines under the title, such as the description. */
  children?: ReactNode;
}

/**
 * An initiative's or project's title with its Edit and Delete buttons. On a
 * phone the buttons sit under the title, so a long title keeps the full width.
 */
export function DetailHeader({
  title,
  largeTitle = false,
  onEdit,
  deleteQuestion,
  onDelete,
  actions,
  children,
}: DetailHeaderProps) {
  return (
    <div className="mb-6">
      <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between md:gap-4">
        <h1
          className={`min-w-0 break-words font-bold text-fg ${largeTitle ? 'text-heading-xl' : 'text-heading-lg'}`}
        >
          {title}
        </h1>
        <div className="flex flex-wrap items-center gap-2 md:flex-shrink-0">
          {actions}
          <button
            onClick={onEdit}
            className="px-3 py-1.5 bg-surface-inset hover:bg-surface-hover text-fg text-label-md rounded-md transition-colors inline-flex items-center"
          >
            <Pencil className={`${iconSize.sm} mr-1`} />
            Edit
          </button>
          <ConfirmInPlace icon={<Trash />} question={deleteQuestion} onConfirm={onDelete}>
            Delete
          </ConfirmInPlace>
        </div>
      </div>
      {children}
    </div>
  );
}
