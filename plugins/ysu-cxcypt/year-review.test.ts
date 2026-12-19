import { describe, expect, it } from "vitest"
import type { CxcyptRecord } from "./client"
import { summarizeInnovationYear } from "./year-review"

function record(year: string, status: string): CxcyptRecord {
  return {
    itemName: "",
    year,
    categoryMajor: "",
    categoryMinor: "",
    awardLevel: "",
    referenceScore: null,
    actualScore: null,
    grade: "",
    applicant: "",
    className: "",
    department: "",
    batch: "",
    status,
    raw: {},
  }
}

describe("innovation year review", () => {
  it("counts only approved records with the requested achievement year", () => {
    expect(
      summarizeInnovationYear(
        [
          record("2026", "已认定"),
          record(" 2026 ", " 已认定 "),
          record("2025", "已认定"),
          record("2026", "审核中"),
          record("20260", "已认定"),
        ],
        2026
      )
    ).toEqual({ count: 2 })
  })
})
