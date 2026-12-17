"use client";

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
      <Button type="button" variant="outline" size="sm" onClick={explain} disabled={pending}>
        {pending ? "Explaining…" : "Explain my bill"}
      </Button>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {explanation && (
        <div role="status" className="space-y-2 rounded-lg border bg-muted/40 p-4 text-sm">
          {explanation.sentences.map((sentence) => (
            <p key={sentence}>{sentence}</p>
          ))}
          <p className="text-xs text-muted-foreground">
            {explanation.source === "ai"
              ? "Written by AI from your statement; every amount in it was checked against your statement."
              : "Standard explanation from your statement."}
          </p>
        </div>
      )}
    </div>
  );
}
