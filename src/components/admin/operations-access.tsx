"use client";

import { useAction, useConvexAuth } from "convex/react";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";

import { api } from "../../../convex/_generated/api";
import { AdminGate } from "./commandCenter/AdminCommandCenter";

type Access = {
  proof: string;
  getFreshProof: () => Promise<string>;
};

const OperationsAccess = createContext<Access | null>(null);

export function OperationsAccessProvider({ children }: { children: ReactNode }) {
  const { isAuthenticated, isLoading } = useConvexAuth();
  const getProof = useAction(api.adminCommandCenter.operationsProof);
  const [result, setResult] = useState<{ proof: string; expiresAt: number } | "denied" | null>(null);
  useEffect(() => {
    if (!isAuthenticated) return;
    let current = true;
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      try {
        const proof = await getProof();
        if (!current) return;
        setResult(proof);
        timer = setTimeout(refresh, Math.max(1000, proof.expiresAt - Date.now() - 30_000));
      } catch {
        if (current) setResult("denied");
      }
    }
    void refresh();
    return () => { current = false; clearTimeout(timer); };
  }, [getProof, isAuthenticated]);

  if (isLoading || (isAuthenticated && result === null)) return <AdminGate status="loading" />;
  if (!isAuthenticated || result === null || result === "denied") return <AdminGate status="denied" />;
  return <OperationsAccess value={{ proof: result.proof, getFreshProof: async () => (await getProof()).proof }}>
    {children}
  </OperationsAccess>;
}

export function useOperationsAccess() {
  return useContext(OperationsAccess);
}
