Coverline is a policy admin tool for commercial insurance. Brokers work in it all day; policyholders come to pay and to check what they owe. The look is a clean ledger: warm paper, dark ink, one teal for action and one marigold for coverage. Every number lines up and every status has a word.

## Voice

- Write plain English in sentence case. On policyholder pages, never show internal names: write "Your Cyber coverage now starts on Feb 22, 2027.", not "Endorsement T3 posted".
- Brokers see the real terms (Reversal, Return premium, Earned, Effective date) because they work with them.
- Say what happened and what it costs: "This change adds $35.00 to your balance."
- Errors say what to do next: "Policy changed, preview again."
- No emoji, no exclamation marks, no "Oops".
- Dates read `Feb 22, 2027`. Money reads `$1,530.00`; ledger lines carry a sign: `+1,565.00`, `-1,530.00`.

## Color

- Ground every page in `paper`. Put tables, cards and the trace drawer on `surface` with a 1px `line` border.
- Set text in `ink`, secondary text (labels, recorded dates, help) in `ink-muted`.
- Use `brand` for the one primary action in a view, for links and for the focus ring. Label a brand button in `on-brand`.
- Draw the focus ring as a solid 2px `brand` outline with a 2px offset on every focusable element.
- Use `accent` only as a fill: the logo arc, coverage bars on the policy timeline, the today marker. Put any text on it in `on-accent`.
- Show the balance by its sign: above zero is "Amount due" in `status-due`, below zero is "Credit" in `status-credit`, zero is "Paid up" in `status-paid`.
- Show payment, refund and email states with `status-paid`, `status-pending` and `status-failed`.
- Never use color alone: every status shows its word.
- Mark the selected table row and the active nav item with a `brand-tint` ground.
- Give input, select and checkbox borders `line-strong`, never `line`.
- In shadcn/ui, map `--background` to `paper`, `--card` and `--popover` to `surface`, `--foreground` to `ink`, `--muted-foreground` to `ink-muted`, `--primary` to `brand`, `--primary-foreground` to `on-brand`, `--accent` to `brand-tint`, `--border` to `line`, `--input` to `line-strong`, `--ring` to `brand`, `--destructive` to `status-failed`.

## Type

- Set UI text in `body`. Use `display` once per page for the insured's name or page title, `heading` for section titles, `label` for field labels, table headers and badge words.
- Set every number in IBM Plex Mono: `money` in tables, previews and statements, `amount-lg` for the balance headline, `id` for display IDs like `CVL-2027-000001-T3` and `L-000006`.
- Right-align money columns. Always show two decimals.
- Load IBM Plex Sans 400, 500, 600 and IBM Plex Mono 400, 500 (files in `fonts/`). In Next.js, load the same weights with `next/font/google` (`IBM_Plex_Sans`, `IBM_Plex_Mono`).

## Space, radius, depth

- Lay out on the 4px steps `space-1` to `space-8`. Pad broker table cells `space-2` by `space-3`, cards `space-4`, the drawer `space-6`.
- Round inputs `radius-sm`, buttons and cards `radius-md`, status badges `radius-full`. Nothing else is rounder.
- Keep cards flat with a `line` border. Only the trace drawer, dialogs and menus get `shadow-overlay`.

## Ledger patterns

- Keep reversed ledger lines visible: text in `ink-muted`, struck through in `line-strong`, with "Reversed by L-000005" in `id` beside it.
- In a money preview, highlight the lines that will be added with `brand-tint` and show the net change in `money` with its sign before the Confirm button.
- Show effective date and recorded date side by side: effective in `ink`, recorded in `ink-muted`.
- Draw a status badge as a `radius-full` pill: 1px border and text in the status color, `surface` ground, `label` type, word always present.

## Logo

- The mark is a canopy arc (the cover) over a line (the policy timeline).
- Use `coverline-logo.svg` on `paper` and `surface`, `coverline-logo-reverse.svg` on `ink` or `brand` grounds, `coverline-icon.svg` for the favicon and app icon, `coverline-mark.svg` where the lockup does not fit on a light ground.
- Keep clear space around the logo equal to the height of the arc. Do not set the lockup narrower than 96px or the icon smaller than 16px.
- Never recolor, stretch, outline or add effects to the logo, and never retype "coverline" in another face.

## Iconography

- Use lucide-react icons (they ship with shadcn/ui) at 16px, stroke 1.75, in `ink-muted`; 20px in empty states.
- Icons support words and never replace them. No emoji.
