import { afterEach, expect, it, vi } from "vitest";
import {
  collectEmployees,
  employeesTurn,
} from "../../../../src/engine/sources/competitor-employees.js";
import type { CompetitorQuery } from "../../../../src/engine/sources/employee-reads.js";
import { env } from "../../../../src/env.js";
import { signalQuery } from "../../../helpers/signal-query.js";

vi.mock("@huglead/shared/constants", async (importOriginal) => {
  const original = await importOriginal<typeof import("@huglead/shared/constants")>();
  const { competitors, ...limits } = original.productLimits;

  return {
    ...original,
    productLimits: { ...limits, competitors: { ...competitors, MAX_EMPLOYEES: 0 } },
  };
});

const spec = {
  type: "competitor",
  domain: "orbit.example",
  linkedinUrl: "https://linkedin.com/company/orbit-example",
} as const;
const query: CompetitorQuery = {
  ...signalQuery({ source: "linkedin", spec, employeesListedAt: new Date(0) }),
  spec,
};

afterEach(() => {
  env.TREG_TOKEN = undefined;
});

it("reads no employees, and asks for none, once the limit is set to 0", async () => {
  env.TREG_TOKEN = "treg-test-token";

  await expect(employeesTurn(query)).resolves.toBeUndefined();
  await expect(collectEmployees(query, query.nextRunAt.toISOString())).resolves.toBeNull();
});
