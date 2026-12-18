// PRINT_PDF=1 npx vitest run tests/unit/employer-print.test.ts
// Requires Playwright Chromium and Poppler's pdftotext.
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PrintableClaimPacket } from "@/components/printable-claim-packet";
import { PrintablePcsPacket } from "@/components/printable-pcs-packet";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { convexTest } from "convex-test";
import { useQuery } from "convex/react";
import { expect, it, vi } from "vitest";
import { api } from "../../convex/_generated/api";
import schema from "../../convex/schema";
import { nativeWebsiteIdentity } from "../helpers/website-session";
import { PrintableEmployerPacket } from "@/components/printable-employer-packet";

vi.mock("convex/react", () => ({
  useConvexAuth: () => ({ isLoading: false, isAuthenticated: true }),
  useQuery: vi.fn(),
}));
vi.mock("@/components/print-move", () => ({
  usePrintMove: () => ({ householdId: "test", moveId: "test" }),
}));

it.runIf(process.env.PRINT_PDF)(
  "ends employer PDFs on the last shipment page and preserves claim and PCS pagination",
  async () => {
    const { chromium } = await import("playwright");
    const { default: postcss } = await import("postcss");
    const { default: tailwind } = await import("@tailwindcss/postcss");
    const from = "src/app/globals.css";
    const { css } = await postcss([tailwind()]).process(
      readFileSync(from, "utf8"),
      { from },
    );
    const font = readFileSync(
      "node_modules/next/dist/next-devtools/server/font/geist-latin.woff2",
      "base64",
    );
    const t = convexTest(schema, import.meta.glob("../../convex/**/*.ts"));
    const subject = "seed:print";
    const { householdId, moveIds } = await t
      .withIdentity({ subject, issuer: "assistwithmoving-seed" })
      .mutation(api.seed.seedDemoData, {
        confirm: "assistwithmoving-dev-seed",
      });
    const owner = t.withIdentity(nativeWebsiteIdentity(subject));
    const browser = await chromium.launch({
      executablePath: process.env.CHROMIUM_PATH,
    });
    const dir = mkdtempSync(join(tmpdir(), "packet-"));
    try {
      const page = await browser.newPage();
      async function printPages(element: ReactElement) {
        const html = renderToStaticMarkup(element);
        const file = join(dir, "packet.pdf");
        await page.setContent(
          `<style>@font-face{font-family:Geist;src:url(data:font/woff2;base64,${font})}${css}</style><main>${html}</main>`,
        );
        await page.evaluate(() => document.fonts.ready.then(() => true));
        await page.pdf({
          path: file,
          format: "Letter",
          printBackground: true,
        });
        const pages = execFileSync("pdftotext", [file, "-"], {
          encoding: "utf8",
        }).split("\f");
        pages.pop();
        return pages;
      }
      for (const mode of ["owner", "submission"] as const) {
        // The storage and donation demos expose changes to the shared bottom padding.
        const [, , storage, donation] = moveIds;
        for (const moveId of [storage, donation]) {
          const args = { householdId, moveId, mode };
          vi.mocked(useQuery).mockReturnValue(
            await owner.query(api.claimPackets.getForMove, args),
          );
          const claim = await printPages(
            createElement(PrintableClaimPacket, { mode }),
          );
          vi.mocked(useQuery).mockReturnValue(
            await owner.query(api.pcsPackets.getForMove, args),
          );
          const pcs = await printPages(
            createElement(PrintablePcsPacket, { mode }),
          );
          expect.soft(claim, `Claim ${mode} ${moveId}`).toHaveLength(2);
          expect.soft(pcs, `PCS ${mode} ${moveId}`).toHaveLength(4);
        }
        const packet = await owner.query(api.employerPackets.getForMove, {
          householdId,
          moveId: moveIds[0],
          mode,
        });
        for (const count of [0, 1, 12]) {
          const shipmentItems = Array.from({ length: count }, (_, i) => ({
            itemId: String(i),
            name: "Line" + i + '- A, "B" & <C> ' + "two rooms ".repeat(7),
            quantity: 2,
            disposition: "move",
            status: "active",
            boxCodes: [],
            private: mode === "owner" ? { valueCents: 73519 } : undefined,
          }));
          vi.mocked(useQuery).mockReturnValue({
            ...packet,
            sections: { ...packet.sections, shipmentItems },
          });
          const pages = await printPages(
            createElement(PrintableEmployerPacket, { mode }),
          );
          expect(pages).toHaveLength(count === 12 ? 3 : 2);
          expect.soft(pages.at(-1)?.trim(), mode + count).toBeTruthy();
          if (count)
            expect.soft(pages.at(-1)).toContain("Line" + (count - 1) + "-");
          const text = pages.join(" ");
          expect(text).not.toContain("NaN");
          expect(text.match(/Line\d+-/g) ?? []).toHaveLength(count);
          expect(text).toContain("Employer packet readiness");
          expect(text.includes("$735.19")).toBe(count > 0 && mode === "owner");
        }
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
      await browser.close();
    }
  },
  60000,
);
