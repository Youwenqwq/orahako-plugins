import type { CxcyptRecord } from "./client"

export interface YearReviewSummary {
  readonly count: number
  readonly hours?: number
}

export interface InnovationYearReviewService {
  summarize(year: number, through: string): Promise<YearReviewSummary>
}

export function summarizeInnovationYear(
  records: readonly CxcyptRecord[],
  year: number
): YearReviewSummary {
  return {
    count: records.filter(
      (record) => record.status.trim() === "已认定" && record.year.trim() === String(year)
    ).length,
  }
}
