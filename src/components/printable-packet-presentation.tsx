import type { Key, ReactNode } from "react";
import Link from "next/link";
import { Download, Printer, ShieldCheck } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";

export function PrintablePacketLayout({
  title,
  description,
  recipientLabel,
  recipientIcon,
  recipientHref,
  ownerHref,
  ownerMode,
  trimPrintBottom = false,
  onDownload,
  children,
}: {
  title: string;
  description: string;
  recipientLabel: "Submission" | "Recipient";
  recipientIcon: ReactNode;
  recipientHref: string;
  ownerHref: string;
  ownerMode: boolean;
  trimPrintBottom?: boolean;
  onDownload?: () => void;
  children: ReactNode;
}) {
  return (
    // Trailing padding can spill onto a separate sheet after a full table.
    <div className={trimPrintBottom ? "p-4 sm:p-6 print:pb-0" : "p-4 sm:p-6"}>
      <style>{`
        @media print {
          header, aside, .print-hidden { display: none !important; }
          main { padding: 0 !important; }
          body { background: white !important; }
          .packet-page { color: #111 !important; }
          .packet-section { break-inside: avoid; page-break-inside: avoid; }
          .packet-table th, .packet-table td { border-color: #111 !important; }
        }
      `}</style>
      <div className="print-hidden mb-6 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-3xl font-semibold tracking-tight">{title}</h2>
          <p className="mt-2 text-sm leading-6 text-muted-foreground">
            {description}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button asChild variant={!ownerMode ? "default" : "outline"}>
            <Link href={recipientHref}>
              {recipientIcon}
              {recipientLabel}
            </Link>
          </Button>
          <Button asChild variant={ownerMode ? "default" : "outline"}>
            <Link href={ownerHref}>Owner</Link>
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={!onDownload}
            onClick={onDownload}
          >
            <Download aria-hidden="true" />
            CSV
          </Button>
          <Button type="button" onClick={() => window.print()}>
            <Printer aria-hidden="true" />
            Print
          </Button>
        </div>
      </div>
      {children}
    </div>
  );
}

export function PacketLoading() {
  return (
    <div className="space-y-2">
      <Skeleton className="h-40 w-full" />
      <Skeleton className="h-40 w-4/5" />
    </div>
  );
}

export function PacketSignIn({ description }: { description: string }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Sign in required</CardTitle>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <CardContent>
        <Button asChild variant="outline">
          <Link href="/sign-in">
            <ShieldCheck aria-hidden="true" />
            Sign in
          </Link>
        </Button>
      </CardContent>
    </Card>
  );
}

function PacketSectionHeading({ title }: { title: string }) {
  return <h2 className="text-xl font-semibold tracking-normal">{title}</h2>;
}

export function PacketSection({
  title,
  children,
}: {
  title?: string;
  children: ReactNode;
}) {
  return (
    <section className="packet-section rounded-md border border-border p-4">
      {title === undefined ? null : <PacketSectionHeading title={title} />}
      {children}
    </section>
  );
}

export function PacketSummary({
  title,
  disclaimer,
  audience,
  ownerMode,
  metricGridClassName = "mt-4 grid grid-cols-3 gap-3 sm:grid-cols-5",
  children,
}: {
  title: ReactNode;
  disclaimer: string;
  audience: string;
  ownerMode: boolean;
  metricGridClassName?: string;
  children: ReactNode;
}) {
  return (
    <PacketSection>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-3xl font-semibold tracking-normal">{title}</h1>
          <p className="mt-2 text-sm text-muted-foreground">{disclaimer}</p>
        </div>
        <Badge variant={ownerMode ? "outline" : "secondary"}>{audience}</Badge>
      </div>
      <div className={metricGridClassName}>{children}</div>
    </PacketSection>
  );
}

export function PacketMetric({
  label,
  value,
}: {
  label: string;
  value: string | number;
}) {
  return (
    <div className="border-t border-border pt-2">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="mt-1 font-mono text-xl font-semibold wrap-anywhere sm:text-2xl">
        {value}
      </p>
    </div>
  );
}

export function PacketInfo({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="text-xs font-medium text-muted-foreground">{label}</p>
      <p className="mt-1 text-sm">{value}</p>
    </div>
  );
}

export function PacketMoveOverview({
  move,
  children,
}: {
  move: {
    title: string;
    origin?: string;
    destination?: string;
    dateStart?: string;
    dateEnd?: string;
  };
  children?: ReactNode;
}) {
  return (
    <PacketSection title="Move overview">
      <div className="mt-3 grid grid-cols-2 gap-3 xl:grid-cols-4">
        <PacketInfo label="Move" value={move.title} />
        <PacketInfo label="Origin" value={move.origin ?? "Not set"} />
        <PacketInfo label="Destination" value={move.destination ?? "Not set"} />
        <PacketInfo
          label="Window"
          value={
            [move.dateStart, move.dateEnd].filter(Boolean).join(" to ") ||
            "Not set"
          }
        />
      </div>
      {children}
    </PacketSection>
  );
}

type ReadinessItem = {
  key: string;
  label: string;
  status: "missing" | "attention" | "ready";
  detail: string;
  action: string;
};

export function PacketReadinessChecklist({
  title,
  description,
  items,
}: {
  title: string;
  description: string;
  items: readonly ReadinessItem[];
}) {
  return (
    <PacketSection>
      <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
        <div>
          <PacketSectionHeading title={title} />
          <p className="mt-1 text-sm text-muted-foreground">{description}</p>
        </div>
        <Badge variant="outline">{items.length} checks</Badge>
      </div>
      <div className="grid gap-2 md:grid-cols-2">
        {items.map((item) => (
          <div key={item.key} className="border-t border-border pt-2">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <p className="text-sm font-medium">{item.label}</p>
              <ChecklistStatus status={item.status} />
            </div>
            <p className="mt-2 text-sm text-muted-foreground">{item.detail}</p>
            <p className="mt-2 text-xs text-muted-foreground">{item.action}</p>
          </div>
        ))}
      </div>
    </PacketSection>
  );
}

function ChecklistStatus({ status }: { status: ReadinessItem["status"] }) {
  if (status === "missing") return <Badge variant="destructive">missing</Badge>;
  if (status === "attention")
    return <Badge variant="secondary">attention</Badge>;
  return <Badge variant="outline">ready</Badge>;
}

type PacketColumn<Row> = readonly [
  heading: string,
  render: (row: Row) => ReactNode,
  className?: string,
];

export function PacketTable<Row>({
  title,
  rows,
  rowKey,
  columns,
  alignTop = false,
  showItemCount = false,
  emptyMessage,
}: {
  title: string;
  rows: readonly Row[];
  rowKey: (row: Row) => Key;
  columns: readonly (PacketColumn<Row> | false)[];
  alignTop?: boolean;
  showItemCount?: boolean;
  emptyMessage?: string;
}) {
  const visibleColumns = columns.filter((column) => column !== false);
  const rowClassName = alignTop
    ? "border-b border-border align-top last:border-b-0"
    : "border-b border-border last:border-b-0";
  return (
    <PacketSection title={showItemCount ? undefined : title}>
      {showItemCount ? (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <PacketSectionHeading title={title} />
          <Badge variant="outline">{rows.length} items</Badge>
        </div>
      ) : null}
      <div
        className={showItemCount ? "overflow-x-auto" : "mt-3 overflow-x-auto"}
        role="region"
        aria-label={`${title} table`}
        tabIndex={0}
      >
        <table className="packet-table w-full border-collapse text-left text-sm">
          <thead>
            <tr className="border-b border-border">
              {visibleColumns.map(([heading]) => (
                <th key={heading} className="px-2 py-2">
                  {heading}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={rowKey(row)} className={rowClassName}>
                {visibleColumns.map(([heading, render, className]) => (
                  <td
                    key={heading}
                    className={
                      className ? `px-2 py-2 ${className}` : "px-2 py-2"
                    }
                  >
                    {render(row)}
                  </td>
                ))}
              </tr>
            ))}
            {rows.length === 0 && emptyMessage ? (
              <tr>
                <td
                  colSpan={visibleColumns.length}
                  className="px-2 py-4 text-muted-foreground"
                >
                  {emptyMessage}
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
    </PacketSection>
  );
}

export function formatPacketNumber(value: number) {
  return new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 }).format(
    value,
  );
}
