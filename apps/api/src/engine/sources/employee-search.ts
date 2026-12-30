import type { EmployeesReading } from "./employee-engagers.js";
import { type FoundEmployee, searchActiveEmployees } from "./linkedin-treg.js";

type Outcome = "empty" | "people" | "unanswered";

export async function searchEmployees({
  query,
  treg,
}: Pick<EmployeesReading, "query" | "treg">): Promise<FoundEmployee[] | null> {
  const { id: queryId, spec } = query;
  const ask = async () => searchActiveEmployees(treg, spec.linkedinUrl);
  let people = await ask();
  const isAskedAgain = people.length === 0 && treg.charge() === "free";

  if (isAskedAgain) {
    people = await ask();
  }

  let outcome: Outcome = treg.charge() === "paid" ? "empty" : "unanswered";

  if (people.length > 0) {
    outcome = "people";
  }

  if (isAskedAgain || outcome === "unanswered") {
    console.log(
      JSON.stringify({ message: "employee_search_empty", queryId, isAskedAgain, outcome }),
    );
  }

  return outcome === "unanswered" ? null : people;
}
