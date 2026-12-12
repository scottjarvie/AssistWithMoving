export function EditorialTitle({ title }: { title: string }) {
  const split = title.lastIndexOf(" ");
  return split < 0 ? (
    <em>{title}</em>
  ) : (
    <>
      {title.slice(0, split)} <em>{title.slice(split + 1)}</em>
    </>
  );
}
