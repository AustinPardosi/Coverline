import { createCn } from "cn/config";

// The design system's type styles (globals.css) are font sizes, not text colours: `text-label text-ink-muted` must keep both.
export const cn = createCn({ extend: { classGroups: { "font-size": [{ text: ["display", "heading", "label", "amount"] }] } } });

/** A row id from the URL or a form is checked before it reaches Postgres, which errors on a malformed uuid. */
export const isUuid = (id: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
