"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";

import { parseWhenMs, safeIsoTimestamp } from "@/lib/safe-timestamp";
import type { MovingUsageData } from "../../../convex/adminCommandCenter";
import {
  AdminDailyBars, AdminEmpty, AdminLed, AdminQuotaBar, AdminSection, AdminUsageHeader, AdminUsersView,
} from "./commandCenter/AdminCommandCenter";
import { formatBytesCompact, formatCompactNumber, formatPastTime, formatShortDate, type AdminUserRow } from "./commandCenter/contract";

const usagePeriods = ["7d", "30d"] as const;

export function MovingUsageReport({ dataByPeriod, generatedAt, storage, topAccounts, failingUploads }: MovingUsageData) {
  const router = useRouter();
  const [period, setPeriod] = useState<(typeof usagePeriods)[number]>("30d");
  const { daily } = dataByPeriod[period];
  const recordsByType = dataByPeriod["30d"].recordsByType;
  const weekByType = new Map(dataByPeriod["7d"].recordsByType.map((record) => [record.type, record]));
  return (
    <div className="acc-view" data-view="usage">
      <AdminUsageHeader generatedAt={generatedAt} period={period} periods={usagePeriods}
        onPeriodChange={(value) => { if (value === "7d" || value === "30d") setPeriod(value); }}
        onRefresh={() => router.refresh()} />
      <p className="acc-footnote">New record counts and charts use UTC days with a reading. Daily rollups are kept for up to a year.</p>
      <div className="acc-split">
        <AdminSection title="Storage">
          {storage.b2Bytes === null ? <AdminEmpty>Awaiting the first storage rollup.</AdminEmpty> : (
            <dl className="acc-tiles">
              <div className="acc-tile">
                <dt className="acc-tile-label">B2 files counted</dt>
                <dd className="acc-tile-value">{formatBytesCompact(storage.b2Bytes)}</dd>
              </div>
            </dl>
          )}
          <p className="acc-footnote">
            {storage.measuredAt === null ? null : <>Measured {formatShortDate(storage.measuredAt)}. </>}
            This reading covers ready B2 counters. Convex bytes and deduplication savings are unavailable.
          </p>
        </AdminSection>
        <AdminSection title="Records by type">
          {recordsByType.length ? (
            <table className="acc-table acc-table-compact">
              <thead><tr>
                <th scope="col">Type</th>
                <th scope="col" className="acc-num">Latest total</th>
                <th scope="col" className="acc-num">New in 7 days</th>
                <th scope="col" className="acc-num">New in 30 days</th>
              </tr></thead>
              <tbody>
                {recordsByType.map((record) => (
                  <tr key={record.type}>
                    <td data-label="Type">{record.label}</td>
                    <td data-label="Latest total" className="acc-num">{formatCompactNumber(record.total)}</td>
                    <UsageWindowCell days={7} record={weekByType.get(record.type)} />
                    <UsageWindowCell days={30} record={record} />
                  </tr>
                ))}
              </tbody>
            </table>
          ) : <AdminEmpty>Awaiting the first record rollup.</AdminEmpty>}
        </AdminSection>
      </div>
      {daily.length ? (
        <div className="acc-charts">
          {daily.map(({ metric, label, points }) => (
            <AdminSection key={metric} title={label}><AdminDailyBars points={points} label={label} /></AdminSection>
          ))}
        </div>
      ) : (
        <AdminSection title="Daily activity"><AdminEmpty>No daily readings in this window.</AdminEmpty></AdminSection>
      )}
      <div className="acc-split">
        <AdminSection title="Top accounts by storage">
          {topAccounts.length ? (
            <ul className="acc-ranked">
              {topAccounts.map((account) => (
                <li key={account.id}>
                  <span className="acc-ranked-head">
                    <span className="acc-strong">{account.label}</span>
                    <span className="acc-muted">{formatCompactNumber(account.recordCount)}{account.recordCount === 65 ? "+" : ""} owned households</span>
                  </span>
                  <AdminQuotaBar used={account.storedBytes} quota={account.quotaBytes} label={account.label} />
                </li>
              ))}
            </ul>
          ) : <AdminEmpty>No account storage readings yet.</AdminEmpty>}
        </AdminSection>
        <AdminSection title="Failing uploads">
          {failingUploads.length ? (
            <ul className="acc-rows">
              {failingUploads.map((upload) => (
                <li key={upload.id}>
                  <AdminLed level={upload.state === "failed" ? "red" : "amber"} label={upload.state === "failed" ? "Failed" : "Stuck"} />
                  <span className="acc-cell-stack">
                    <span className="acc-strong">{upload.accountLabel}</span>
                    <span className="acc-muted">{upload.fileKind} · {formatBytesCompact(upload.bytes)} · {upload.state}</span>
                  </span>
                  <time className="acc-muted" dateTime={safeIsoTimestamp(upload.startedAt)}>
                    {parseWhenMs(upload.startedAt) === null
                      ? "—"
                      : formatPastTime(upload.startedAt, parseWhenMs(generatedAt))}
                  </time>
                </li>
              ))}
            </ul>
          ) : <AdminEmpty>No failed or stuck uploads found.</AdminEmpty>}
        </AdminSection>
      </div>
    </div>
  );
}

function UsageWindowCell({ days, record }: { days: number; record?: { added: number | null; daysReported: number } }) {
  const daysReported = record?.daysReported ?? 0;
  return (
    <td data-label={`New in ${days} days`} className="acc-num">
      {formatCompactNumber(record?.added)}
      {daysReported < days ? <span className="acc-muted"> ({daysReported}/{days} days reported)</span> : null}
    </td>
  );
}

export function MovingUsersReport({ users, generatedAt }: { users: readonly AdminUserRow[]; generatedAt: number }) {
  const safeGeneratedAt = parseWhenMs(generatedAt);
  const [clock, setClock] = useState<number | null>(safeGeneratedAt);
  useEffect(() => {
    const tick = () => setClock(Date.now());
    const first = window.setTimeout(tick, 0);
    const timer = window.setInterval(tick, 60_000);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(timer);
    };
  }, []);
  const now =
    safeGeneratedAt !== null && clock !== null
      ? Math.max(safeGeneratedAt, clock)
      : (clock ?? safeGeneratedAt ?? Number.NaN);
  return (
    <>
      <p className="acc-footnote moving-admin-report-note">
        Records shows how many households each account owns. A count of 65 means at least 65. A dash means the B2 storage reading is unavailable.
      </p>
      <AdminUsersView users={users} now={now} generatedAt={safeGeneratedAt ?? undefined} />
    </>
  );
}
