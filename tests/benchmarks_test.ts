import { assert, assertEquals } from "@std/assert";
import { runBenchmarks } from "../benchmarks/run.ts";

Deno.test("benchmark suite: all 5 tasks pass in both Safescript and TypeScript", async () => {
  const report = await runBenchmarks();

  assertEquals(report.tasks.length, 5);
  for (const task of report.tasks) {
    assertEquals(
      task.ssErrors,
      [],
      `${task.id} Safescript errors: ${task.ssErrors.join("; ")}`,
    );
    assertEquals(
      task.tsErrors,
      [],
      `${task.id} TypeScript errors: ${task.tsErrors.join("; ")}`,
    );
    assertEquals(task.casesPassed, task.casesTotal, `${task.id} case mismatch`);
    assert(task.ss.loc > 0);
    assert(task.ts.loc > 0);
  }
  assertEquals(report.totals.casesPassed, report.totals.casesTotal);
});

Deno.test("benchmark suite: all 8 adversarial bugs are caught statically by Safescript", async () => {
  const report = await runBenchmarks();

  assertEquals(report.adversarial.length, 8);
  for (const adv of report.adversarial) {
    assert(
      adv.ssCaught,
      `Expected Safescript to catch adversarial case '${adv.id}' statically`,
    );
  }
  assertEquals(
    report.totals.ssAdversarialCaught,
    report.totals.adversarialTotal,
  );
  // Every adversarial TS file is intentionally valid TypeScript so deno check accepts it.
  assertEquals(report.totals.tsAdversarialCaught, 0);
});
