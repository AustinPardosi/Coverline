"use client";

import { Sparkles } from "lucide-react";
import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { explainMyBill } from "@/server/actions/aiActions";

type Explanation = { source: "ai" | "template"; sentences: string[] };

/** One button on the policyholder's statement: 3 to 5 plain sentences on why the balance is what it is. */
export function ExplainBill({ policyId }: { policyId: string }) {
  const [explanation, setExplanation] = useState<Explanation | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const explain = () =>
    start(async () => {
      setError(null);
      const result = await explainMyBill(policyId);
      if (result.ok) setExplanation(result.data);
      else setError(result.error.message);
    });

  return (
    <div className="space-y-2">
      {!explanation && (
        <Button type="button" variant="secondary" size="sm" onClick={explain} disabled={pending}>
          <Sparkles />
          {pending ? "Explaining…" : "Explain my bill"}
        </Button>
      )}
      {error && (
        <p role="alert" className="text-sm text-status-failed">
          {error}
        </p>
      )}
      {explanation && (
        <div role="status" className="space-y-2 rounded-md border border-brand/20 bg-brand-tint p-4 text-sm leading-relaxed">
          <p className="flex items-center gap-2 font-medium text-brand">
            <Sparkles className="size-4" strokeWidth={1.75} />
            Your bill, explained
          </p>
          {explanation.sentences.map((sentence) => (
            <p key={sentence}>{sentence}</p>
          ))}
          <p className="text-xs text-ink-muted">
            {explanation.source === "ai"
              ? "Written by AI from your statement; every amount in it was checked against your statement."
              : "Standard explanation from your statement."}
          </p>
        </div>
      )}
    </div>
  );
}
