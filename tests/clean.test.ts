import { describe, expect, it } from "vitest";
import { cleanName, cleanPhone, parseLooseDate, parseQuantity } from "../scripts/clean";
import { can, guestCanSee } from "../server/policy";
import { parseTimestampIST } from "../shared/dates";

describe("parseLooseDate", () => {
  it.each([
    ["2023-05-08", "2023-05-08"],
    ["2019-03-13 10:15:00", "2019-03-13"],
    ["16/04/2023", "2023-04-16"], // day first
    ["05/02/2020", "2020-02-05"],
    ["23-Aug-2023", "2023-08-23"],
    ["31/02/2023", null],
    ["", null],
  ])("%s -> %s", (input, out) => expect(parseLooseDate(input)).toBe(out));
});

describe("cleanPhone", () => {
  it.each([
    ["+91 83774 92663", "+918377492663"],
    ["+91-6388158814", "+916388158814"],
    ["918565775809", "+918565775809"],
    ["08233944953", "+918233944953"],
    ["757-754-5847", "+917577545847"],
    ["", null],
    ["12345", null],
  ])("%s -> %s", (input, out) => expect(cleanPhone(input)).toBe(out));
});

describe("cleanName / parseQuantity", () => {
  it("tidies names", () => {
    expect(cleanName("  Kabir  Pillai ")).toBe("Kabir Pillai");
    expect(cleanName("DIYA MEHTA")).toBe("Diya Mehta");
    expect(cleanName("N. Khan")).toBe("N. Khan");
  });
  it("reads quantities", () => {
    expect(parseQuantity("1,200")).toBe(1200);
    expect(parseQuantity("-40")).toBe(-40);
    expect(parseQuantity("1.5")).toBeNull();
  });
});

describe("policy", () => {
  it("roles", () => {
    expect(can("analyst", "calls:replace")).toBe(true);
    expect(can("rm", "calls:replace")).toBe(false);
    expect(can("fund_manager", "calls:withdraw")).toBe(true);
    expect(can("analyst", "calls:withdraw")).toBe(false);
    expect(can("guest", "clients:read")).toBe(false);
    expect(can("guest", "calls:read")).toBe(true);
  });
  it("guests see calls at least 7 days old (Indian calendar date)", () => {
    expect(guestCanSee(parseTimestampIST("2026-10-23 23:59")!, "2026-10-30")).toBe(true);
    expect(guestCanSee(parseTimestampIST("2026-10-24 00:01")!, "2026-10-30")).toBe(false);
    // 22:30 UTC on the 23rd is already the 24th in India.
    expect(guestCanSee(parseTimestampIST("2026-10-23T22:30:00Z")!, "2026-10-30")).toBe(false);
  });
});
