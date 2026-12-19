import { fetchAction } from "convex/nextjs";

import { api } from "../../../convex/_generated/api";
import type { MovingAdminView } from "../../../convex/adminCommandCenter";
import { AdminDashboard } from "@/components/admin-dashboard";
import { AppProviders } from "@/components/app-providers";
import { getAdminSessionToken } from "@/lib/admin/session";
import { AdminLink } from "./admin-link";
import { OperationsAccessProvider } from "./operations-access";
import {
  AdminAiView, AdminEmpty, AdminGate, AdminHealthView, AdminOverviewView, AdminPageHeader, AdminSection, AdminShell,
  AdminSiteStoryView,
} from "./commandCenter/AdminCommandCenter";
import { evaluateHealthLights, formatCompactNumber, runUptimeChecks } from "./commandCenter/contract";
import { MovingUsageReport, MovingUsersReport } from "./moving-admin-reports";
import story from "@/lib/admin/siteStory.json";

const extraTabs = [{ key: "operations", path: "/admin/operations", label: "Operations" }];
const site = { name: "Assist With Moving", accent: "#e2aa65", logo: "M" };

export async function MovingAdminPage({ view, cursor }: { view: MovingAdminView; cursor?: string }) {
  const token = await getAdminSessionToken();
  const dashboard = token
    ? await fetchAction(api.adminCommandCenter.dashboard, { view, cursor }, { token }).catch(() => null)
    : null;
  if (!dashboard) return <AdminGate status="denied" LinkComponent={AdminLink} />;

  const { generatedAt, signals } = dashboard;
  let content;
  switch (dashboard.view) {
    case "overview":
      content = <>
        <AdminOverviewView data={dashboard.data} LinkComponent={AdminLink} />
        <p id="pro-passes" className="acc-footnote moving-admin-return"><AdminLink href="/admin/pro-passes">Manage complimentary Pro Passes</AdminLink></p>
      </>;
      break;
    case "users":
      content = <>
        <MovingUsersReport users={dashboard.data.users} generatedAt={generatedAt} />
        <div className="moving-admin-pagination">
          <p className="acc-footnote">{dashboard.data.totalCount === null ? "Active accounts" : `${dashboard.data.totalCount.toLocaleString()} active accounts at last rollup`}. Search and filters apply to this page.</p>
          {cursor ? <AdminLink href="/admin/users">First page</AdminLink> : null}
          {dashboard.data.nextCursor ? <AdminLink href={{ pathname: "/admin/users", query: { cursor: dashboard.data.nextCursor } }}>Next page</AdminLink> : null}
        </div>
      </>;
      break;
    case "usage":
      content = <MovingUsageReport {...dashboard.data} />;
      break;
    case "ai":
      content = <>
        <AdminAiView data={dashboard.data} />
        <p className="acc-footnote">Call telemetry covers the canonical OAuth endpoint after instrumentation. Latencies are histogram estimates. Private client names and authentication material are hidden.</p>
        <AdminSection title="Self-reported models" aside="Last 7 UTC days">
          {dashboard.reportedModels?.models.length ? (
            <ul className="acc-kv">
              {dashboard.reportedModels.models.map(({ label, calls }) => (
                <li key={label}><span>{label}</span><span>{formatCompactNumber(calls)} calls</span></li>
              ))}
            </ul>
          ) : <AdminEmpty>No model labels reported yet.</AdminEmpty>}
          <p className="acc-footnote">Clients supply these labels. Counts cover canonical OAuth calls that reported a model.</p>
          {dashboard.reportedModels?.otherCalls ? (
            <p className="acc-footnote">{formatCompactNumber(dashboard.reportedModels.otherCalls)} additional calls reported a label. Detailed counts are capped.</p>
          ) : null}
        </AdminSection>
      </>;
      break;
    case "health": {
      const uptime = await runUptimeChecks(fetch, "https://movingmanifest.com", Date.now, undefined, 2500);
      const deployment = {
        ...dashboard.data.deployment,
        environment: process.env.VERCEL_ENV ?? "Local",
        version: process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 12) ?? null,
        commit: process.env.VERCEL_GIT_COMMIT_SHA ?? null,
        state: process.env.VERCEL_ENV ? "ready" as const : "unknown" as const,
      };
      signals.deploy = { state: deployment.state, version: deployment.version, uptimeFailures: uptime.filter((check) => !check.ok).length };
      content = <AdminHealthView data={{ ...dashboard.data, deployment, uptime }} />;
      break;
    }
    case "site":
      content = <AdminSiteStoryView story={story} extras={dashboard.data.extras} toolCalls={dashboard.data.toolCalls} now={generatedAt} />;
      break;
    case "proPasses":
      content = <>
        <AdminPageHeader title="Pro Passes" description="Complimentary Pro for friends and testers" />
        <AdminSection title="Pass status" aside={!dashboard.data.exact ? "Bounded totals" : undefined}>
          <dl className="acc-tiles">
            {(["live", "expiring_soon", "expired", "revoked"] as const).map((key) => (
              <div className="acc-tile" key={key}>
                <dt className="acc-tile-label">{({ live: "Live", expiring_soon: "Expiring soon", expired: "Expired", revoked: "Revoked" })[key]}</dt>
                <dd className="acc-tile-value">{dashboard.data.counts[key].toLocaleString()}{dashboard.data.exact ? "" : "+"}</dd>
              </div>
            ))}
          </dl>
        </AdminSection>
        <p className="moving-admin-return"><AdminLink href="/admin/operations#pro-passes">Open Pro Pass controls</AdminLink></p>
      </>;
      break;
    case "operations":
      content = <AppProviders><OperationsAccessProvider><AdminDashboard verifiedAdmin /></OperationsAccessProvider></AppProviders>;
      break;
  }

  return (
    <AdminShell pendingCue={false} site={site} active={view} lights={evaluateHealthLights(signals)} extraTabs={extraTabs} LinkComponent={AdminLink}>
      {content}
      <div className="moving-admin-return"><AdminLink href="/app">Back to workspace</AdminLink></div>
    </AdminShell>
  );
}
