// Small read-only metric tile shared by the movable-units summary and the
// lazily loaded rough-unit intake preview.
export function MetricPill({
  label,
  value,
}: {
  label: string;
  value: number | string;
}) {
  return (
    <div
      className="rounded-md border border-border bg-background/70 px-3 py-2"
      aria-label={`${label}: ${value}`}
    >
      <div className="font-mono text-lg font-semibold leading-none">
        {value}
      </div>
      <div className="mt-1 text-[11px] uppercase text-muted-foreground">
        {label}
      </div>
    </div>
  );
}
