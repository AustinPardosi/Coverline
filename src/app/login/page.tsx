import { FileCheck2, Receipt, ShieldCheck } from "lucide-react";
import type { Metadata } from "next";
import { Logo } from "@/components/Logo";
import { DEMO_BROKER_EMAIL, DEMO_PASSWORD, DEMO_POLICYHOLDER_EMAIL } from "@/lib/demo";
import { LoginForm } from "./login-form";

export const metadata: Metadata = { title: "Sign in · Coverline" };

const POINTS = [
  { icon: FileCheck2, title: "Issue, change, correct, cancel", text: "Every change shows its money before it posts." },
  { icon: Receipt, title: "A statement that adds up", text: "Each line carries its formula and its Stripe record." },
  { icon: ShieldCheck, title: "A ledger you can audit", text: "Append-only, locked per policy, safe against duplicate webhooks." },
];

// The correction from the demo policy, drawn as the money preview draws it.
const SAMPLE = [
  { text: "Reversal: Cyber from Mar 1, 2027", calc: "−($1,825.00 × 306 ÷ 365)", amount: "−1,530.00" },
  { text: "Cyber from Feb 22, 2027", calc: "$1,825.00 × 313 ÷ 365", amount: "+1,565.00" },
];

export default async function LoginPage({ searchParams }: PageProps<"/login">) {
  const { next } = await searchParams;
  return (
    <main className="grid flex-1 lg:grid-cols-2">
      <section className="hidden flex-col justify-between gap-12 bg-brand p-12 text-paper lg:flex">
        <Logo reverse className="h-8 w-auto self-start" />
        <div className="max-w-md space-y-10">
          <h1 className="text-[2.5rem] leading-[1.1] font-semibold tracking-tight">Commercial policies, with every dollar traced.</h1>
          <ul className="space-y-5">
            {POINTS.map(({ icon: Icon, title, text }) => (
              <li key={title} className="flex gap-4">
                <span className="flex size-9 shrink-0 items-center justify-center rounded-md bg-paper/10">
                  <Icon className="size-5 text-marigold" strokeWidth={1.75} />
                </span>
                <span>
                  <span className="block font-medium">{title}</span>
                  <span className="block text-sm text-paper/75">{text}</span>
                </span>
              </li>
            ))}
          </ul>
          <figure className="rounded-md bg-surface p-4 text-ink shadow-overlay">
            <figcaption className="mb-3 flex items-center justify-between text-label text-ink-muted">
              <span>Correct Cyber&apos;s effective date</span>
              <span>Preview</span>
            </figcaption>
            <ul className="divide-y divide-line/70 rounded-sm bg-brand-tint text-sm">
              {SAMPLE.map((line) => (
                <li key={line.text} className="flex justify-between gap-4 px-3 py-2">
                  <span>
                    {line.text}
                    <span className="block font-mono text-xs text-ink-muted">{line.calc}</span>
                  </span>
                  <span className="font-mono font-medium">{line.amount}</span>
                </li>
              ))}
            </ul>
            <p className="mt-3 flex justify-between px-3 text-sm font-medium">
              <span>Net change</span>
              <span className="font-mono">+35.00</span>
            </p>
          </figure>
        </div>
        <p className="text-sm text-paper/70">Test mode. Payments run in a Stripe sandbox and emails land in a Mailtrap sandbox: no real money moves.</p>
      </section>

      <section className="flex items-center justify-center p-6 sm:p-12">
        <div className="w-full max-w-sm space-y-8">
          <Logo className="h-7 w-auto lg:hidden" />
          <div className="space-y-2">
            <h2 className="text-display">Sign in</h2>
            <p className="text-sm text-ink-muted">Policy administration for Startup Liability.</p>
          </div>
          <LoginForm next={typeof next === "string" ? next : undefined} />
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 rounded-md border border-line bg-surface px-3 py-2.5 text-xs">
            <dt className="col-span-2 mb-0.5 text-label text-ink-muted">Demo accounts</dt>
            <dt className="text-ink-muted">Broker</dt>
            <dd className="font-mono select-all">{DEMO_BROKER_EMAIL}</dd>
            <dt className="text-ink-muted">Policyholder</dt>
            <dd className="font-mono select-all">{DEMO_POLICYHOLDER_EMAIL}</dd>
            <dt className="text-ink-muted">Password</dt>
            <dd className="font-mono select-all">{DEMO_PASSWORD}</dd>
          </dl>
        </div>
      </section>
    </main>
  );
}
