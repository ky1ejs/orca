/** A visual placeholder during drag and drop. The caller announces the drop target. */
export function DropSlot() {
  return (
    <div
      aria-hidden="true"
      className="aspect-[16/10] w-full rounded-xl border-2 border-dashed border-info bg-info-muted"
    />
  );
}
