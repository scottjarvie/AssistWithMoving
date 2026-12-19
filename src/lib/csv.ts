export function downloadCsv(filename: string, csv: string) {
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

export function csvCell(
  value: string,
  kind: "text" | "number",
  quoteAll = false,
) {
  const literal =
    kind === "text" && /^[=+@\t\r-]/.test(value) ? "'" + value : value;
  if (quoteAll || /[",\r\n]/.test(literal)) {
    return `"${literal.replaceAll('"', '""')}"`;
  }
  return literal;
}

export function packetCsv(
  header: string[],
  rows: (string | number | undefined)[][],
  numericColumns: string[],
  { quoteAll = false } = {},
) {
  const kinds = header.map((name) =>
    numericColumns.includes(name) ? "number" : "text",
  );
  return [header, ...rows]
    .map((row) =>
      row
        .map((value, index) =>
          csvCell(String(value ?? ""), kinds[index], quoteAll),
        )
        .join(","),
    )
    .join("\n");
}
