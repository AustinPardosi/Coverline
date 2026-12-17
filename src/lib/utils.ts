import { createCn } from "cn/config";

// The design system's type styles (globals.css) are font sizes, not text colours: `text-label text-ink-muted` must keep both.
export const cn = createCn({ extend: { classGroups: { "font-size": [{ text: ["display", "heading", "label", "amount"] }] } } });
