"use client";

import { useAction } from "convex/react";
import { ArrowUpRight, ShieldCheck } from "lucide-react";
import { useId, useState, type FormEvent } from "react";

import { api } from "../../convex/_generated/api";
import {
  CPSC_ATTRIBUTION,
  CPSC_DISCLAIMER,
  CPSC_KEYWORD_HELP,
  normalizeCpscKeyword,
  officialCpscRecallUrl,
} from "../../shared/cpsc-recalls";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";

const examples = ["space heater", "jogging stroller", "microwave"];

export function CpscRecallSheet() {
  return (
    <Sheet>
      <SheetTrigger asChild>
        <Button type="button" size="sm" variant="outline">
          <ShieldCheck aria-hidden="true" />
          Check CPSC Recalls
        </Button>
      </SheetTrigger>
      <SheetContent className="gap-0 data-[side=right]:w-full data-[side=right]:sm:max-w-md">
        <SheetHeader className="border-b border-border pr-12">
          <SheetTitle>Check CPSC Recalls</SheetTitle>
          <SheetDescription>
            Search U.S. safety notices before packing, selling, or donating an item.
          </SheetDescription>
        </SheetHeader>
        <RecallSearch />
      </SheetContent>
    </Sheet>
  );
}

function RecallSearch() {
  const checkRecalls = useAction(api.cpscRecalls.check);
  const inputId = useId();
  const [keyword, setKeyword] = useState("");
  const [state, setState] = useState<
    | { status: "idle" | "loading" | "invalid" | "failed" }
    | Awaited<ReturnType<typeof checkRecalls>>
  >({ status: "idle" });
  const loading = state.status === "loading";

  function editKeyword(value: string) {
    setKeyword(value);
    setState({ status: "idle" });
  }

  async function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (loading) return;
    const normalized = normalizeCpscKeyword(keyword);
    if (normalized === null) {
      setState({ status: "invalid" });
      return;
    }
    setState({ status: "loading" });
    try {
      setState(await checkRecalls({ keyword: normalized }));
    } catch {
      setState({ status: "failed" });
    }
  }

  return (
    <div className="min-h-0 space-y-4 overflow-y-auto p-4">
      <form className="space-y-2" onSubmit={search}>
        <label htmlFor={inputId} className="text-sm font-medium">Product keyword</label>
        <div className="flex items-center gap-2">
          <Input
            id={inputId}
            name="keyword"
            placeholder="e.g. space heater"
            autoComplete="off"
            maxLength={80}
            value={keyword}
            disabled={loading}
            aria-invalid={state.status === "invalid"}
            aria-describedby={`${inputId}-help`}
            onChange={(event) => editKeyword(event.target.value)}
          />
          <Button type="submit" disabled={loading}>Search</Button>
        </div>
        <p id={`${inputId}-help`} className="text-xs text-muted-foreground">
          Only the product keyword is sent to CPSC. Leave out personal details and serial numbers.
        </p>
        <div className="flex flex-wrap gap-2">
          {examples.map((example) => (
            <Button
              key={example}
              type="button"
              variant="outline"
              size="xs"
              disabled={loading}
              onClick={() => editKeyword(example)}
            >
              {example}
            </Button>
          ))}
        </div>
      </form>
      <div className="text-sm" role="status">
        {loading && "Checking CPSC recalls…"}
        {state.status === "invalid" && CPSC_KEYWORD_HELP}
        {state.status === "failed" && "The recall check could not start. Try again."}
        {state.status === "unavailable" &&
          "CPSC results are unavailable for this search. Try again or use a more specific keyword."}
        {state.status === "ok" && (state.totalCount === 0
          ? `No matching U.S. CPSC recalls found since ${state.sinceDate}`
          : `Showing ${state.recalls.length} of ${state.totalCount} matching U.S. CPSC recalls since ${state.sinceDate}`)}
      </div>
      {state.status === "ok" && state.recalls.length > 0 && (
        <ul className="space-y-3" aria-label="Matching recalls">
          {state.recalls.map((notice) => {
            const url = officialCpscRecallUrl(notice.url);
            return (
              <li key={notice.recallId} className="space-y-2 rounded-md border border-border p-3">
                <p className="text-xs text-muted-foreground">
                  Recall {notice.recallNumber} · <time dateTime={notice.recallDate}>{notice.recallDate}</time>
                </p>
                <h3 className="font-semibold">{notice.title}</h3>
                <dl className="space-y-1 text-sm">
                  <div><dt className="inline font-medium">Product</dt>{" · "}<dd className="inline">{notice.product || "See official notice"}</dd></div>
                  <div><dt className="inline font-medium">Hazard</dt>{" · "}<dd className="inline">{notice.hazard || "See official notice"}</dd></div>
                  <div><dt className="inline font-medium">Remedy</dt>{" · "}<dd className="inline">{notice.remedy || "See official notice"}</dd></div>
                </dl>
                {url && (
                  <a href={url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-sm text-primary underline underline-offset-4">
                    Official CPSC notice <ArrowUpRight className="size-3.5" aria-hidden="true" />
                  </a>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <div className="space-y-1 border-t border-border pt-3 text-xs text-muted-foreground">
        <p>{CPSC_ATTRIBUTION}.</p>
        <p>{CPSC_DISCLAIMER}.</p>
      </div>
    </div>
  );
}
