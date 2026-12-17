"use client";

import { Check, Link2 } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";

/** Copies this site's URL for `path`; if the browser refuses the clipboard, shows the URL to copy by hand. */
export function CopyLinkButton({ path, label }: { path: string; label: string }) {
  const [state, setState] = useState<"idle" | "copied" | { failed: string }>("idle");
  async function copy() {
    const url = new URL(path, window.location.origin).href; // this deployment's own address
    try {
      await navigator.clipboard.writeText(url);
      setState("copied");
      setTimeout(() => setState("idle"), 2000);
    } catch {
      setState({ failed: url });
    }
  }
  return (
    <span className="flex items-center gap-2">
      <Button type="button" variant="outline" onClick={copy}>
        {state === "copied" ? <Check /> : <Link2 />}
        {state === "copied" ? "Copied" : label}
      </Button>
      {typeof state === "object" && (
        <span role="alert" className="text-xs text-ink-muted">
          Copy it by hand: <span className="font-mono select-all">{state.failed}</span>
        </span>
      )}
    </span>
  );
}
