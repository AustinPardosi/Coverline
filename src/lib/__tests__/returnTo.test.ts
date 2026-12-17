import { describe, expect, it } from "vitest";
import { returnTo } from "../returnTo";

describe("returnTo: where sign-in sends the user", () => {
  it("back to the page they were sent away from, when it is in their own area", () => {
    expect(returnTo("/account", "/account/policies/31794fef-0404-42f0-9aa0-4b84492367a8")).toBe("/account/policies/31794fef-0404-42f0-9aa0-4b84492367a8");
    expect(returnTo("/broker", "/broker/integrations?direction=outbound")).toBe("/broker/integrations?direction=outbound");
    expect(returnTo("/account", "/account")).toBe("/account");
  });

  it("home otherwise: nothing given, another role's area, another site, or a path that climbs out", () => {
    for (const next of [null, undefined, "", "/broker", "/accounting", "https://evil.test/account", "//evil.test/account", "/account/../broker", "/account\\..\\broker"]) {
      expect(returnTo("/account", next)).toBe("/account");
    }
  });
});
