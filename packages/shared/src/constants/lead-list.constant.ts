import type { AiScoreLevel, LeadSort, SortDirection } from "../dtos/lead.dto.js";

interface AiScoreBand {
  below: number | null;
  from: number | null;
}

export const leadSearch = { MAX_LENGTH: 100 } as const;

export const aiScoreBands: Readonly<Record<AiScoreLevel, AiScoreBand>> = {
  "1": { from: null, below: 80 },
  "2": { from: 80, below: 90 },
  "3": { from: 90, below: null },
};

export const leadSortDirections: Readonly<Record<LeadSort, SortDirection>> = {
  score: "desc",
  found: "desc",
  contact: "asc",
  company: "asc",
  signal: "asc",
  status: "asc",
};
