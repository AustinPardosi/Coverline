# Domain Docs

How the engineering skills should read this repo's domain documentation.

## Before exploring, read these

- **`GLOSSARY.md`** at the repo root: the project's vocabulary.
- **`docs/decision-log.md`**: the single dated decision log (newest first). Read the entries that touch the area you're working in.
- **`docs/SPEC.md`**: the source of truth for behavior and money rules.

This repo keeps **no `docs/adr/`**. The trial brief asks for one short, dated decision log, so a decision that would be an ADR elsewhere is a dated entry in `docs/decision-log.md` instead. Never create `docs/adr/`.

## File structure

Single-context:

```
/
├── GLOSSARY.md
├── docs/
│   ├── SPEC.md
│   └── decision-log.md
└── src/
```

## Use the glossary's vocabulary

When your output names a domain concept (in an issue title, a refactor proposal, a hypothesis, a test name), use the term as `GLOSSARY.md` defines it. Don't drift to synonyms it lists under _Avoid_.

If the concept you need isn't in the glossary yet, either you're inventing language the project doesn't use (reconsider) or there's a real gap (note it for `/domain-modeling`).

## Flag decision conflicts

If your output contradicts an entry in `docs/decision-log.md`, say so explicitly rather than silently overriding it:

> _Contradicts "Pending refunds count against the credit" (2026-12-17 19:12), but worth reopening because…_
