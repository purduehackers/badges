import { expect, test } from "bun:test";
import { inspectSvg } from "../src/workflow/svg";

for (const role of ["badge", "stamp"] as const) {
  test(`the downloadable ${role} passes the design workflow checks`, async () => {
    const file = new URL(`../public/practice-${role}.svg`, import.meta.url);
    const { checks } = inspectSvg(await Bun.file(file).text(), role);
    expect(checks.length).toBeGreaterThan(0);
    for (const check of checks) {
      expect(check.status).toBe("pass");
    }
  });
}
