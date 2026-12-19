import { describe, expect, it } from "vitest"
import type { LaborRecord } from "./client"
import { summarizeLaborYear } from "./year-review"

function record(timeStart: string, status: string, hours: number | null): LaborRecord {
  return {
    term: "",
    name: "",
    enrollType: "",
    category: "",
    department: "",
    timeStart,
    timeEnd: "",
    teacher: "",
    hours,
    student: "",
    status,
    raw: {},
  }
}

describe("labor year review", () => {
  it("counts only approved activities in the requested year through the inclusive date", () => {
    expect(
      summarizeLaborYear(
        [
          record("2026-01-01T08:00:00", "已认定", 2),
          record("2026-12-19T23:00:00", " 已认定 ", 1.5),
          record("2026-12-20T00:00:00", "已认定", 4),
          record("2025-12-31T23:00:00", "已认定", 3),
          record("2026-06-01T08:00:00", "审核中", 8),
        ],
        2026,
        "2026-12-19"
      )
    ).toEqual({ count: 2, hours: 3.5 })
  })

  it("omits hours when any selected record has no known duration", () => {
    expect(
      summarizeLaborYear(
        [record("2026-01-01T08:00:00", "已认定", 2), record("2026-01-02T08:00:00", "已认定", null)],
        2026,
        "2026-12-31"
      )
    ).toEqual({ count: 2 })
    expect(summarizeLaborYear([], 2026, "2026-12-31")).toEqual({
      count: 0,
      hours: 0,
    })
  })
})
