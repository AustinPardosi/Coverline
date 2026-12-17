"use client";

import { useActionState, useState } from "react";
import { Button } from "@/components/ui/button";
import { suggestFromNote } from "@/server/actions/aiActions";

/** Paste a customer's note; AI pre-fills the matching money dialog. The broker still previews and confirms. */
export function EmailToAction({ policyId }: { policyId: string }) {
  const [note, setNote] = useState("");
  const [state, action, pending] = useActionState(suggestFromNote.bind(null, policyId), null);
  return (
    <form action={action} className="space-y-2 rounded-lg border p-4">
      <label className="block space-y-1 text-sm">
        <span className="font-medium">Email to action</span>
        <span className="block text-muted-foreground">Paste the customer&apos;s note. AI fills in the matching dialog; you still preview and confirm.</span>
        <textarea
          name="note"
          rows={3}
          required
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="Acme confirmed Cyber actually started on Feb 22, see signed application"
          className="w-full rounded-md border bg-background p-2"
        />
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" variant="outline" disabled={pending}>
          {pending ? "Reading the note…" : "Suggest action"}
        </Button>
        {state && !state.ok && (
          <p role="alert" className={state.error.code === "unclear" ? "text-sm text-muted-foreground" : "text-sm text-destructive"}>
            {state.error.message}
          </p>
        )}
      </div>
    </form>
  );
}
