import type { LaborRecord } from "./client"

export interface YearReviewSummary {
  readonly count: number
  readonly hours?: number
}

export interface LaborYearReviewService {
  summarize(year: number, through: string): Promise<YearReviewSummary>
}

export function summarizeLaborYear(
  records: readonly LaborRecord[],
  year: number,
  through: string
): YearReviewSummary {
  const selected = records.filter((record) => {
    const activityDate = record.timeStart.slice(0, 10)
    return (
      record.status.trim() === "已认定" &&
      activityDate.startsWith(`${year}-`) &&
      activityDate <= through
    )
  })
  const hoursKnown = selected.every((record) => record.hours !== null)
  return {
    count: selected.length,
    ...(hoursKnown ? { hours: selected.reduce((total, record) => total + record.hours!, 0) } : {}),
  }
}
