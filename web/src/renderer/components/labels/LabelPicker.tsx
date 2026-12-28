import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { Check, ChevronDown, Plus } from 'lucide-react';
import { iconSize } from '../../tokens/icon-size.js';
import { useLabels } from '../../hooks/useGraphQL.js';

interface LabelPickerProps {
  workspaceId: string;
  selectedLabelIds: string[];
  selectedLabels: { id: string; name: string; color: string }[];
  onChange: (labelIds: string[]) => void;
}

export function LabelPicker({
  workspaceId,
  selectedLabelIds,
  selectedLabels,
  onChange,
}: LabelPickerProps) {
  const { data } = useLabels(workspaceId);
  const labels = data?.labels ?? [];

  const toggleLabel = (labelId: string) => {
    if (selectedLabelIds.includes(labelId)) {
      onChange(selectedLabelIds.filter((id) => id !== labelId));
    } else {
      onChange([...selectedLabelIds, labelId]);
    }
  };

  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger
        aria-label="Labels"
        className="group inline-flex min-h-10 w-full min-w-0 items-center gap-1.5 rounded-md border border-edge-control bg-surface-raised px-2 text-left text-body-sm text-fg transition-colors hover:bg-surface-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-info focus-visible:outline-offset-2 data-[state=open]:bg-surface-hover max-sm:min-h-11 touch:min-h-11"
        data-testid="label-picker-toggle"
      >
        <span className="flex min-w-0 flex-1 flex-wrap items-center gap-1">
          {selectedLabels.length ? (
            selectedLabels.map((label) => (
              <span
                key={label.id}
                className="inline-flex max-w-full items-center gap-1 rounded-sm border border-edge-subtle bg-surface-inset px-1.5 py-0.5 text-label-sm text-fg"
              >
                <span
                  className="h-2 w-2 shrink-0 rounded-full"
                  style={{ backgroundColor: label.color }}
                />
                <span className="truncate">{label.name}</span>
              </span>
            ))
          ) : (
            <span className="inline-flex items-center gap-1.5 text-fg-muted">
              <Plus className={iconSize.xs} /> Add labels
            </span>
          )}
        </span>
        <ChevronDown
          className={`${iconSize.xs} shrink-0 text-fg-faint transition-colors group-hover:text-fg-muted`}
        />
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="start"
          sideOffset={4}
          collisionPadding={8}
          className="bg-surface-hover border border-edge rounded-md shadow-dropdown z-dropdown min-w-[200px] max-h-[280px] overflow-y-auto animate-slide-up py-1 focus:outline-none"
        >
          {labels.length === 0 && (
            <div className="px-3 py-2 text-body-sm text-fg-muted">No labels available</div>
          )}
          {labels.map((label) => {
            const isSelected = selectedLabelIds.includes(label.id);
            return (
              <DropdownMenu.CheckboxItem
                key={label.id}
                checked={isSelected}
                onSelect={(e) => {
                  e.preventDefault();
                  toggleLabel(label.id);
                }}
                data-testid={`label-option-${label.id}`}
                className="w-full flex items-center gap-2 px-3 py-1.5 text-body-sm text-left cursor-pointer outline-none transition-colors text-fg data-[highlighted]:bg-surface-active"
              >
                <span
                  className="w-3 h-3 rounded-full flex-shrink-0"
                  style={{ backgroundColor: label.color }}
                />
                <span className="text-fg flex-1 truncate">{label.name}</span>
                {isSelected && <Check className={`${iconSize.xs} text-fg-muted`} />}
              </DropdownMenu.CheckboxItem>
            );
          })}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
