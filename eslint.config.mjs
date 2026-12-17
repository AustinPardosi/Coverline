import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    // The policy engine is pure (CLAUDE.md "Layer rule"): no server or app code, no clock, no env.
    files: ["src/domain/**/*.ts"],
    ignores: ["src/domain/__tests__/**"],
    rules: {
      "no-restricted-imports": ["error", { patterns: [{ regex: "^(?!\\./)", message: "src/domain is pure: import only from src/domain." }] }],
      "no-restricted-globals": ["error", { name: "process", message: "No env in the engine: pass values in." }],
      "no-restricted-syntax": [
        "error",
        { selector: "MemberExpression[object.name='Date'][property.name='now']", message: "No clock in the engine: pass today in." },
        { selector: "NewExpression[callee.name='Date'][arguments.length=0]", message: "No clock in the engine: pass today in." },
      ],
    },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
  ]),
]);

export default eslintConfig;
