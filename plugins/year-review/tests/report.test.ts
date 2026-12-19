import type {
  AcademicSliceKey,
  Course,
  Exam,
  Grade,
  QueryDescriptor,
  QueryService,
  QuerySnapshot,
  TermCalendar,
} from "@orahako/academic-sdk"
import type { ObservableSource } from "@orahako/sdk"
import { describe, expect, it, vi } from "vitest"

import { loadReport, termsForYear } from "../src/report"

type AnyDescriptor = QueryDescriptor<unknown, AcademicSliceKey>
type Response = {
  readonly data?: unknown
  readonly cached?: boolean
  readonly error?: Error
  readonly refresh?: () => Promise<unknown> | unknown
}

function descriptorKey(descriptor: AnyDescriptor): string {
  const params = descriptor.params as { semester?: string } | undefined
  return `${descriptor.feature}:${params?.semester ?? ""}`
}

function createQuery(responses: Record<string, Response>) {
  const descriptors: AnyDescriptor[] = []
  const refreshed: string[] = []
  let active = 0
  let maxActive = 0

  const query: QueryService = {
    source<T, K extends AcademicSliceKey = AcademicSliceKey>(
      descriptor: QueryDescriptor<T, K>
    ): ObservableSource<QuerySnapshot<T>> {
      const untyped = descriptor as QueryDescriptor<unknown, AcademicSliceKey>
      descriptors.push(untyped)
      const response = responses[descriptorKey(untyped)] ?? {}
      const currentData = response.cached ? response.data : undefined
      let snapshot: QuerySnapshot<T> = {
        status: currentData === undefined ? "idle" : "success",
        data: currentData as T | undefined,
        error: null,
        isLoading: false,
        isRefreshing: false,
        isStale: response.cached === false && response.data !== undefined,
        updatedAt: currentData === undefined ? null : 1,
        refresh: async () => {
          refreshed.push(descriptorKey(untyped))
          active += 1
          maxActive = Math.max(maxActive, active)
          try {
            if (response.error) throw response.error
            const value = response.refresh ? await response.refresh() : response.data
            snapshot = {
              ...snapshot,
              data: value as T | undefined,
              status: value === undefined ? "error" : "success",
              isStale: false,
            }
            return snapshot.data
          } finally {
            active -= 1
          }
        },
      }
      return {
        getSnapshot: () => snapshot,
        subscribe: () => () => {},
      }
    },
    activity: {
      getSnapshot: () => ({ loadingCount: 0, refreshingCount: 0, staleCount: 0 }),
      subscribe: () => () => {},
    },
    policy: () => ({ ttl: 0, persist: false }),
    registerPolicy: () => () => {},
    invalidate: () => {},
    key: () => [],
    cacheKey: () => "",
    readPersistent: () => null,
    writePersistent: () => {},
    clearPersistent: () => {},
  }

  return {
    query,
    descriptors,
    refreshed,
    maxActive: () => maxActive,
  }
}

function reportInput(
  query: QueryService,
  overrides: Partial<Parameters<typeof loadReport>[0]> = {}
): Parameters<typeof loadReport>[0] {
  return {
    year: 2026,
    through: "2026-12-31",
    timeZone: "Asia/Shanghai",
    query,
    signal: new AbortController().signal,
    terms: { schedule: [], grades: [], eveningAfter: 8 },
    ...overrides,
  }
}

function calendar(semester: string, startDate: string, totalWeeks = 20): TermCalendar {
  return { semester, startDate, totalWeeks, teachingWeeks: totalWeeks, isInUse: true }
}

function course(overrides: Partial<Course>): Course {
  return {
    name: "课程",
    weekDay: 1,
    startSection: 1,
    endSection: 2,
    weekList: [1],
    ...overrides,
  }
}

function grade(overrides: Partial<Grade>): Grade {
  return {
    courseName: "课程",
    isMajor: true,
    isPass: true,
    isValid: true,
    isDegreeCourse: true,
    ...overrides,
  }
}

function exam(startAt: string, name = "考试"): Exam {
  return { name, startAt }
}

describe("year review report", () => {
  it("includes January finals from the previous autumn without counting its grades", () => {
    expect(termsForYear(2026, { id: "ysu", slices: {} })).toEqual({
      schedule: ["2025-2026-1", "2025-2026-2", "2026-2027-1"],
      grades: ["2025-2026-2", "2026-2027-1"],
      eveningAfter: 8,
    })
  })
  it("deduplicates dated lessons, includes labs, and counts only dates through the cutoff", async () => {
    const previous = "2025-2026-1"
    const spring = "2025-2026-2"
    const operatingSystem = course({
      name: "操作系统",
      code: "CS301",
      classroom: "一教 302",
      weekList: [1, 19, 20],
    })
    const harness = createQuery({
      [`schedule:${previous}`]: {
        data: [operatingSystem, operatingSystem],
      },
      [`term-calendar:${previous}`]: { data: calendar(previous, "2025-09-01") },
      [`exams:${previous}`]: { data: [] },
      [`schedule:${spring}`]: {
        data: [
          course({
            name: "操作系统实验",
            code: "CS301L",
            classroom: "一教 302",
            startSection: 9,
            endSection: 10,
            classType: "lab",
          }),
          course({
            name: "编译原理",
            code: "CS307",
            classroom: "二教 205",
            startSection: 1,
            endSection: 4,
          }),
        ],
      },
      [`term-calendar:${spring}`]: { data: calendar(spring, "2026-02-23", 1) },
      [`exams:${spring}`]: { data: [] },
    })

    const report = await loadReport(
      reportInput(harness.query, {
        through: "2026-02-23",
        terms: { schedule: [previous, spring], grades: [], eveningAfter: 8 },
      })
    )

    expect(report).toEqual({
      schedule: {
        days: 3,
        sections: 10,
        courses: 3,
        mornings: 3,
        evenings: 1,
        busiest: {
          date: "2026-02-23",
          sections: 6,
          lessons: [
            { name: "编译原理", start: 1, end: 4 },
            { name: "操作系统实验", start: 9, end: 10 },
          ],
        },
        room: { name: "一教 302", sections: 6 },
        months: [4, 6, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
      },
      partial: false,
      hiddenGrades: true,
    })
    expect(
      harness.descriptors
        .filter((descriptor) => descriptor.feature === "schedule")
        .map((descriptor) => descriptor.params)
    ).toEqual([
      { semester: previous, courseCategory: "all", includeLabSchedule: true },
      { semester: spring, courseCategory: "all", includeLabSchedule: true },
    ])
    expect(harness.descriptors.some((descriptor) => descriptor.feature === "grades")).toBe(false)
  })

  it("uses a rolling seven-day exam peak, Shanghai timestamps, and inclusive filtering", async () => {
    const semester = "2025-2026-2"
    const juneFirst = exam("2026-06-01T09:00:00", "A")
    const harness = createQuery({
      [`schedule:${semester}`]: { data: [] },
      [`term-calendar:${semester}`]: { data: calendar(semester, "2026-02-23") },
      [`exams:${semester}`]: {
        data: [
          juneFirst,
          juneFirst,
          { name: "B", startTimestamp: Date.parse("2026-06-04T16:00:00Z") },
          exam("2026-06-06T09:00:00", "C"),
          exam("2026-06-07T09:00:00", "D"),
          exam("2026-06-08T09:00:00", "E"),
          exam("2026-06-20T23:59:59", "F"),
          exam("2026-06-21T00:00:00", "outside"),
          exam("2025-12-31T23:59:59", "previous year"),
        ],
      },
    })

    const report = await loadReport(
      reportInput(harness.query, {
        through: "2026-06-20",
        terms: { schedule: [semester], grades: [], eveningAfter: 8 },
      })
    )

    expect(report.exams).toEqual({ count: 6, peak: { start: "2026-06-01", count: 4 } })
    expect(report.schedule).toBeUndefined()
    expect(report.partial).toBe(false)
  })

  it("deduplicates courses, weights failed scores but not failed credits, and queries only top class statistics", async () => {
    const spring = "2025-2026-2"
    const autumn = "2026-2027-1"
    const top = grade({
      courseName: "编译原理",
      courseCode: "CS307",
      classId: "class-b",
      numericScore: 90,
      numericCredit: 3,
      semester: spring,
    })
    const harness = createQuery({
      [`grades:${spring}`]: {
        data: [
          grade({
            courseName: "操作系统",
            courseCode: "CS301",
            score: "80",
            credit: "2",
            isPass: false,
            semester: spring,
          }),
          top,
          grade({
            courseName: "无效成绩",
            courseCode: "INVALID",
            numericScore: 100,
            numericCredit: 10,
            isValid: false,
            semester: spring,
          }),
          grade({
            courseName: "错学期",
            courseCode: "WRONG",
            numericScore: 100,
            semester: "2024-2025-2",
          }),
        ],
      },
      [`grades:${autumn}`]: {
        data: [
          grade({
            courseName: "操作系统",
            courseCode: "CS301",
            score: "85",
            credit: "2",
            isPass: false,
            semester: autumn,
          }),
          grade({
            courseName: "音乐鉴赏",
            courseCode: "ART102",
            score: "优秀",
            numericCredit: 1,
            semester: autumn,
          }),
        ],
      },
      "grade-statistics:2025-2026-2": {
        data: { scope: "class", averageScore: 80, highestScore: 100, lowestScore: 50 },
      },
    })
    const visibleGrades = vi.fn((grades: readonly Grade[]) => grades)

    const report = await loadReport(
      reportInput(harness.query, {
        terms: { schedule: [], grades: [spring, autumn], eveningAfter: 8 },
        visibleGrades,
      })
    )

    expect(report).toEqual({
      grades: {
        courses: 3,
        credits: 4,
        average: 88,
        top: { name: "编译原理", score: 90, aboveMean: 10 },
        excellent: 1,
      },
      partial: false,
      hiddenGrades: false,
    })
    const statistics = harness.descriptors.filter(
      (descriptor) => descriptor.feature === "grade-statistics"
    )
    expect(statistics).toHaveLength(1)
    expect(statistics[0]?.params).toEqual({ semester: spring, classId: "class-b" })
    expect(harness.descriptors.some((descriptor) => descriptor.feature === "grade-ranking")).toBe(
      false
    )
  })

  it("credits a pass/fail retake once and skips ungraded rows", async () => {
    const course = { courseCode: "A", credit: "2" }
    const harness = createQuery({
      "grades:spring": { data: [grade({ ...course, score: "52", isPass: false })] },
      "grades:autumn": {
        data: [
          grade({ ...course, gradeLevel: "通过" }),
          grade({ ...course, gradeLevel: "通过" }),
          grade({ courseName: "尚未出分", credit: "5" }),
        ],
      },
    })
    const result = await loadReport(
      reportInput(harness.query, {
        terms: { schedule: [], grades: ["spring", "autumn"], eveningAfter: 8 },
        visibleGrades: (grades) => grades,
      })
    )
    expect(result.grades).toMatchObject({ courses: 1, credits: 2, average: 52, excellent: 0 })
  })

  it("marks partially hidden grades and honors a null visibility result", async () => {
    const semester = "2025-2026-2"
    const visible = grade({ courseName: "公开", numericScore: 80, semester })
    const hidden = grade({ courseName: "隐藏", numericScore: 100, semester })
    const first = createQuery({ [`grades:${semester}`]: { data: [visible, hidden] } })

    const partialPrivacy = await loadReport(
      reportInput(first.query, {
        terms: { schedule: [], grades: [semester], eveningAfter: 8 },
        visibleGrades: (grades) => grades.filter((item) => item === visible),
      })
    )
    expect(partialPrivacy.grades).toEqual({
      courses: 1,
      credits: 0,
      top: { name: "公开", score: 80 },
      excellent: 0,
    })
    expect(partialPrivacy.hiddenGrades).toBe(true)

    const second = createQuery({ [`grades:${semester}`]: { data: [visible] } })
    const fullyHidden = await loadReport(
      reportInput(second.query, {
        terms: { schedule: [], grades: [semester], eveningAfter: 8 },
        visibleGrades: () => null,
      })
    )
    expect(fullyHidden).toEqual({ partial: false, hiddenGrades: true })
  })

  it("isolates source failures, reuses fresh snapshots, and bounds work to three requests", async () => {
    const bad = "2025-2026-1"
    const good = "2025-2026-2"
    const cachedGrade = grade({ courseName: "缓存成绩", numericScore: 88, semester: good })
    const harness = createQuery({
      [`schedule:${bad}`]: { error: new Error("schedule unavailable") },
      [`term-calendar:${bad}`]: { error: new Error("calendar unavailable") },
      [`exams:${bad}`]: { data: [exam("2026-01-08T09:00:00")] },
      [`schedule:${good}`]: { data: [] },
      [`term-calendar:${good}`]: { data: calendar(good, "2026-02-23") },
      [`exams:${good}`]: { error: new Error("exams unavailable") },
      [`grades:${good}`]: { data: [cachedGrade], cached: true },
    })

    const report = await loadReport(
      reportInput(harness.query, {
        terms: { schedule: [bad, good], grades: [good], eveningAfter: 8 },
        visibleGrades: (grades) => grades,
      })
    )

    expect(report).toEqual({
      exams: { count: 1, peak: { start: "2026-01-08", count: 1 } },
      grades: {
        courses: 1,
        credits: 0,
        top: { name: "缓存成绩", score: 88 },
        excellent: 0,
      },
      partial: true,
      hiddenGrades: false,
    })
    expect(harness.refreshed).not.toContain(`grades:${good}`)
    expect(harness.maxActive()).toBeLessThanOrEqual(3)
  })

  it("omits empty sections and does not mark optional unusable class averages as partial", async () => {
    const semester = "2025-2026-2"
    const harness = createQuery({
      [`grades:${semester}`]: {
        data: [
          grade({
            courseName: "最高分",
            classId: "class-a",
            numericScore: 90,
            semester,
          }),
        ],
      },
      "grade-statistics:2025-2026-2": {
        data: { scope: "course", averageScore: 70, highestScore: 90, lowestScore: 0 },
      },
    })

    const report = await loadReport(
      reportInput(harness.query, {
        terms: { schedule: [], grades: [semester], eveningAfter: 8 },
        visibleGrades: (grades) => grades,
      })
    )
    expect(report).toEqual({
      grades: {
        courses: 1,
        credits: 0,
        top: { name: "最高分", score: 90 },
        excellent: 1,
      },
      partial: false,
      hiddenGrades: false,
    })

    const zeroAverage = createQuery({
      [`grades:${semester}`]: {
        data: [grade({ courseName: "最高分", classId: "class-a", numericScore: 90, semester })],
      },
      "grade-statistics:2025-2026-2": {
        data: { scope: "class", averageScore: 0, highestScore: 90, lowestScore: 0 },
      },
    })
    const withoutMean = await loadReport(
      reportInput(zeroAverage.query, {
        terms: { schedule: [], grades: [semester], eveningAfter: 8 },
        visibleGrades: (grades) => grades,
      })
    )
    expect(withoutMean.grades?.top).toEqual({ name: "最高分", score: 90 })
    expect(withoutMean.partial).toBe(false)

    const empty = createQuery({})
    await expect(
      loadReport(
        reportInput(empty.query, {
          visibleGrades: (grades) => grades,
        })
      )
    ).resolves.toEqual({ partial: false, hiddenGrades: false })
    expect(empty.descriptors).toHaveLength(0)
  })

  it("stops immediately before or during an unbounded provider refresh", async () => {
    const preaborted = new AbortController()
    preaborted.abort(new Error("already stopped"))
    const unused = createQuery({})
    await expect(
      loadReport(reportInput(unused.query, { signal: preaborted.signal }))
    ).rejects.toThrow("already stopped")
    expect(unused.descriptors).toHaveLength(0)

    const semester = "2025-2026-2"
    const controller = new AbortController()
    const reason = new Error("stop loading")
    const harness = createQuery({
      [`schedule:${semester}`]: { refresh: () => new Promise(() => {}) },
      [`term-calendar:${semester}`]: {
        data: calendar(semester, "2026-02-23"),
        cached: true,
      },
      [`exams:${semester}`]: { data: [], cached: true },
    })
    const pending = loadReport(
      reportInput(harness.query, {
        signal: controller.signal,
        terms: { schedule: [semester], grades: [semester], eveningAfter: 8 },
        visibleGrades: (grades) => grades,
      })
    )
    controller.abort(reason)
    await expect(pending).rejects.toBe(reason)
    expect(harness.descriptors.some((descriptor) => descriptor.feature === "grades")).toBe(false)
  })
})
