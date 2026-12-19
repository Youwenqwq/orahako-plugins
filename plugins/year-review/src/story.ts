import type { Report } from "./report"
import type { Translate } from "./dictionary"

export type Extra = "labor" | "innovation"
export interface Summary {
  count: number
  hours?: number
}
export type Additions = Partial<Record<Extra, Summary>>
export type Story = Report & Additions
export interface Period {
  year: number
  current: number
  through: string
}

export function resolvePeriod(raw: string | undefined, today: string): Period {
  const current = Number(today.slice(0, 4))
  const requested = Number(raw)
  // Keep the December edition easy to find when autumn grades arrive in January.
  const latest = today.slice(5, 7) === "01" ? current - 1 : current
  const year =
    Number.isInteger(requested) && requested >= 2026 && requested <= current
      ? requested
      : Math.max(2026, latest)
  return { year, current, through: year === current ? today : `${year}-12-31` }
}

export type Chapter =
  | "schedule"
  | "morning"
  | "day"
  | "room"
  | "exams"
  | "grades"
  | "star"
  | Extra
  | "postcard"
  | "letter"
export function chapters({ schedule, exams, grades, labor, innovation }: Story, revealed = false) {
  const pages: Chapter[] = []
  if (schedule) {
    pages.push("schedule", "morning", "day")
    if (schedule.room) pages.push("room")
  }
  if (exams) pages.push("exams")
  if (grades) {
    pages.push("grades")
    if (revealed && grades.top && grades.top.score >= 60) pages.push("star")
  }
  if (labor?.count) pages.push("labor")
  if (innovation?.count) pages.push("innovation")
  if (pages.length) pages.push("postcard", "letter")
  return pages
}

// Public cards never infer an award from private grades or third-party data.
export interface Postcard {
  badges: string[]
  stats: [string, number][]
}
export function postcard(story: Story, t: Translate, includeGrades: boolean): Postcard {
  const { schedule: s, exams, grades } = story
  const badges: string[] = []
  const stats: [string, number][] = []
  if (includeGrades && grades) {
    if (grades.excellent > 0) badges.push(t("badge.star"))
    stats.push([t("credits"), grades.credits])
    if (grades.average !== undefined) stats.push([t("weighted"), Number(grades.average.toFixed(2))])
  }
  if (s) {
    if (s.mornings === 0) badges.push(t("badge.sleep"))
    if (s.mornings >= s.days / 2) badges.push(t("badge.early"))
    if (s.evenings >= s.days / 3) badges.push(t("badge.late"))
    if (s.busiest.sections >= 10) badges.push(t("badge.full"))
    stats.push([t("days"), s.days], [t("mornings"), s.mornings], [t("sections"), s.sections])
  }
  if (exams) {
    if (exams.peak.count >= 3) badges.push(t("badge.rush"))
    stats.push([t("examCount"), exams.count])
  }
  if (!badges.length) badges.push(t("badge.traveler"))
  return { badges: badges.slice(0, 3), stats: stats.slice(0, 3) }
}
