import { describe, expect, it } from "vitest";
import { commissionCents } from "../commission";

describe("commission: 15% of the premium a transaction wrote", () => {
  it.each([
    ["GL issued", 365000, 54750],
    ["Cyber added Mar 1", 153000, 22950],
    ["Cyber corrected to Feb 22, net", 3500, 525],
    ["cancel Jul 1 returns GL + Cyber: a chargeback", -276000, -41400],
    ["leap-term Cyber charge 152582: 22887.3 rounds down", 152582, 22887],
    ["10 cents: 1.5 rounds half up", 10, 2],
  ])("%s: %i -> %i", (_, premium, commission) => {
    expect(commissionCents(premium)).toBe(commission);
  });

  it("takes back exactly what it paid: a reversal's commission mirrors the charge's", () => {
    for (const premium of [10, 152582, 365000, 3]) expect(commissionCents(premium) + commissionCents(-premium)).toBe(0);
  });

  it("is a plain zero, never minus zero, when a return is too small to carry commission", () => {
    expect(Object.is(commissionCents(-1), 0)).toBe(true);
  });
});
