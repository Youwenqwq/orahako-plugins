import type {
  Course,
  Exam,
  Grade,
  GradeStatistics,
  QueryService,
  QuerySnapshot,
  SchoolProvider,
  TermCalendar,
} from "@orahako/academic-sdk"

export interface Report {
  schedule?: {
    days: number
    sections: number
    courses: number
    mornings: number
    evenings: number
    busiest: {
      date: string
      sections: number
      lessons: { name: string; start: number; end: number }[]
    }
    room?: { name: string; sections: number }
    months: number[]
  }
  exams?: { count: number; peak: { start: string; count: number } }
  grades?: {
    courses: number
    credits: number
    average?: number
    top?: { name: string; score: number; aboveMean?: number }
    excellent: number
  }
  partial: boolean
  hiddenGrades: boolean
}

interface DateRange {
  readonly start: number
  readonly end: number
}

interface DatedLesson {
  readonly date: string
  readonly name: string
  readonly start: number
  readonly end: number
  readonly courseKey: string
  readonly room?: string
}

interface QueryValue<T> {
  readonly data: T
  readonly partial: boolean
}

interface GradeEntry {
  readonly grade: Grade
  readonly semester: string
}

const DAY_MS = 86_400_000
const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/

async function withAbort<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  signal.throwIfAborted()
  const { promise: aborted, resolve, reject } = Promise.withResolvers<T>()
  const onAbort = (): void => reject(signal.reason)
  signal.addEventListener("abort", onAbort, { once: true })
  promise.then(
    (value) => {
      signal.removeEventListener("abort", onAbort)
      if (signal.aborted) reject(signal.reason)
      else resolve(value)
    },
    (error: unknown) => {
      signal.removeEventListener("abort", onAbort)
      if (signal.aborted) reject(signal.reason)
      else reject(error)
    }
  )
  return aborted
}

function formatDay(day: number): string {
  return new Date(day * DAY_MS).toISOString().slice(0, 10)
}

function parseDay(value: string): number | null {
  const match = DATE_PATTERN.exec(value)
  if (!match) return null
  const day = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])) / DAY_MS
  return formatDay(day) === value ? day : null
}

function parseDatePrefix(value: string | undefined): number | null {
  return value ? parseDay(value.slice(0, 10)) : null
}

function resolveRange(year: number, through: string): DateRange {
  if (!Number.isInteger(year)) throw new RangeError("year must be an integer")
  const throughDay = parseDay(through)
  if (throughDay === null) throw new RangeError("through must be a valid YYYY-MM-DD date")
  const start = Date.UTC(year, 0, 1) / DAY_MS
  return { start, end: Math.min(throughDay, Date.UTC(year, 11, 31) / DAY_MS) }
}

async function readSource<T>(
  source: { getSnapshot(): QuerySnapshot<T> },
  signal: AbortSignal
): Promise<QueryValue<T>> {
  signal.throwIfAborted()
  const initial = source.getSnapshot()
  if (initial.data !== undefined && !initial.isStale) {
    return { data: initial.data, partial: false }
  }

  try {
    const refreshed = await withAbort(initial.refresh(), signal)
    const snapshot = source.getSnapshot()
    const data = refreshed ?? snapshot.data ?? initial.data
    if (data === undefined) throw new Error("Query data is unavailable")
    return { data, partial: snapshot.isStale || snapshot.status === "error" }
  } catch (error) {
    signal.throwIfAborted()
    if (initial.data !== undefined) return { data: initial.data, partial: true }
    throw error
  }
}

function uniqueTerms(terms: readonly string[]): string[] {
  return [...new Set(terms.map((term) => term.trim()).filter(Boolean))]
}

export function schoolDate(date: Date, timeZone: string): string {
  return date.toLocaleDateString("sv-SE", { timeZone })
}

export function termsForYear(year: number, school: Pick<SchoolProvider, "id" | "slices">) {
  const spring = `${year - 1}-${year}-2`
  const autumn = `${year}-${year + 1}-1`
  // January lessons and finals can still belong to the previous autumn.
  return {
    schedule: school.id === "demo" ? [autumn] : [`${year - 1}-${year}-1`, spring, autumn],
    grades: [spring, autumn],
    eveningAfter: school.slices.timetable?.scheduleRules?.dinnerAfter ?? 8,
  }
}

function expandTerm(
  courses: readonly Course[],
  calendar: TermCalendar | undefined,
  semester: string,
  range: DateRange
): { lessons: DatedLesson[]; incomplete: boolean } {
  if (courses.length === 0) return { lessons: [], incomplete: false }
  const termStart = calendar?.startDate ? parseDay(calendar.startDate) : null
  const totalWeeks = Math.max(calendar?.totalWeeks ?? 0, calendar?.teachingWeeks ?? 0)
  if (
    termStart === null ||
    (calendar?.semester && calendar.semester !== semester) ||
    !Number.isInteger(totalWeeks) ||
    totalWeeks < 1
  )
    return { lessons: [], incomplete: true }

  const firstWeek = Math.max(1, Math.floor((range.start - termStart) / 7) + 1)
  const lastWeek = Math.min(totalWeeks, Math.floor((range.end - termStart) / 7) + 1)
  if (firstWeek > lastWeek) return { lessons: [], incomplete: false }

  const lessons: DatedLesson[] = []
  for (const course of courses) {
    const { weekDay, startSection: start, endSection: end } = course
    if (
      !Number.isInteger(weekDay) ||
      weekDay < 1 ||
      weekDay > 7 ||
      !Number.isInteger(start) ||
      !Number.isInteger(end) ||
      start < 1 ||
      end < start
    ) {
      continue
    }
    const key = course.code?.trim() || course.scheduleId?.trim() || course.name.trim()
    if (!key) continue
    const name = course.name.trim()
    const room = course.classroom?.trim() || undefined
    for (let week = firstWeek; week <= lastWeek; week += 1) {
      if (course.weekList?.length && !course.weekList.includes(week)) continue
      const day = termStart + (week - 1) * 7 + weekDay - 1
      if (day < range.start || day > range.end) continue
      lessons.push({ date: formatDay(day), name, start, end, courseKey: key, room })
    }
  }
  return { lessons, incomplete: false }
}

function buildSchedule(
  lessons: readonly DatedLesson[],
  eveningAfter: number
): Report["schedule"] | undefined {
  const slots = new Map<string, DatedLesson>()
  const courses = new Set<string>()
  for (const lesson of lessons) {
    courses.add(lesson.courseKey)
    const key = `${lesson.date}|${lesson.start}|${lesson.end}|${lesson.courseKey}`
    if (!slots.has(key)) slots.set(key, lesson)
  }
  if (slots.size === 0) return undefined

  const days = new Map<string, { sections: number; lessons: DatedLesson[] }>()
  const mornings = new Set<string>()
  const evenings = new Set<string>()
  const rooms = new Map<string, number>()
  const months = Array.from({ length: 12 }, () => 0)
  let sections = 0

  for (const lesson of slots.values()) {
    const count = lesson.end - lesson.start + 1
    const date = lesson.date
    const day = days.get(date) ?? { sections: 0, lessons: [] }
    day.sections += count
    day.lessons.push(lesson)
    days.set(date, day)
    sections += count
    months[Number(date.slice(5, 7)) - 1]! += count
    if (lesson.start <= 1 && lesson.end >= 1) mornings.add(date)
    if (lesson.end > eveningAfter) evenings.add(date)
    if (lesson.room) rooms.set(lesson.room, (rooms.get(lesson.room) ?? 0) + count)
  }

  let busiestDate = ""
  let busiestSections = 0
  for (const date of [...days.keys()].sort()) {
    const count = days.get(date)!.sections
    if (count > busiestSections) {
      busiestDate = date
      busiestSections = count
    }
  }
  const busiestLessons = days
    .get(busiestDate)!
    .lessons.map((lesson) => ({ name: lesson.name, start: lesson.start, end: lesson.end }))
    .sort(
      (left, right) =>
        left.start - right.start || left.end - right.end || left.name.localeCompare(right.name)
    )

  let room: { name: string; sections: number } | undefined
  for (const [name, count] of rooms) {
    if (!room || count > room.sections || (count === room.sections && name < room.name)) {
      room = { name, sections: count }
    }
  }

  return {
    days: days.size,
    sections,
    courses: courses.size,
    mornings: mornings.size,
    evenings: evenings.size,
    busiest: { date: busiestDate, sections: busiestSections, lessons: busiestLessons },
    ...(room ? { room } : {}),
    months,
  }
}

function buildExams(
  examLists: readonly (readonly Exam[] | undefined)[],
  range: DateRange,
  timeZone: string
): Report["exams"] | undefined {
  const unique = new Map<string, number>()
  for (const exams of examLists) {
    for (const exam of exams ?? []) {
      let day = parseDatePrefix(exam.startAt)
      if (
        day === null &&
        exam.startTimestamp !== undefined &&
        Number.isFinite(exam.startTimestamp)
      ) {
        day = parseDay(schoolDate(new Date(exam.startTimestamp), timeZone))
      }
      if (day === null || day < range.start || day > range.end) continue
      const start = exam.startAt ?? exam.startTimestamp
      const key = `${exam.name}|${exam.examName ?? ""}|${start}|${exam.examLocation ?? ""}`
      unique.set(key, day)
    }
  }
  if (unique.size === 0) return undefined

  const days = [...unique.values()].sort((left, right) => left - right)
  let peakStart = days[0]!
  let peakCount = 0
  let right = 0
  for (let left = 0; left < days.length; left += 1) {
    if (right < left) right = left
    while (right < days.length && days[right]! <= days[left]! + 6) right += 1
    const count = right - left
    if (count > peakCount) {
      peakStart = days[left]!
      peakCount = count
    }
  }
  return { count: days.length, peak: { start: formatDay(peakStart), count: peakCount } }
}

function numericValue(numeric: number | undefined, text: string | undefined): number | undefined {
  if (numeric !== undefined) return Number.isFinite(numeric) ? numeric : undefined
  if (!text?.trim()) return undefined
  const value = Number(text)
  return Number.isFinite(value) ? value : undefined
}

function scoreOf(grade: Grade): number | undefined {
  const score = numericValue(grade.numericScore, grade.score)
  return score !== undefined && score >= 0 && score <= 100 ? score : undefined
}

function creditOf(grade: Grade): number | undefined {
  return numericValue(grade.numericCredit, grade.credit)
}

function preferGrade(candidate: GradeEntry, current: GradeEntry): boolean {
  const candidateScore = scoreOf(candidate.grade)
  const currentScore = scoreOf(current.grade)
  if (candidateScore !== undefined && currentScore === undefined) return true
  if (candidateScore === undefined && currentScore !== undefined) return false
  if (candidateScore !== currentScore) return (candidateScore ?? 0) > (currentScore ?? 0)
  return creditOf(candidate.grade) !== undefined && creditOf(current.grade) === undefined
}

function buildGrades(entries: readonly GradeEntry[]): {
  report: NonNullable<Report["grades"]> | undefined
  top: GradeEntry | undefined
} {
  const courses = new Map<string, GradeEntry>()
  // A pass/fail retake can earn credit without replacing a numeric mark.
  const earned = new Map<string, number>()
  for (const entry of entries) {
    const { grade } = entry
    if (
      !grade.isValid ||
      (grade.numericScore === undefined && !grade.score?.trim() && !grade.gradeLevel?.trim())
    )
      continue
    const key = grade.courseCode?.trim() || grade.courseName.trim()
    if (!key) continue
    const credit = creditOf(grade)
    if (grade.isPass && credit !== undefined && credit > (earned.get(key) ?? 0))
      earned.set(key, credit)
    const current = courses.get(key)
    if (!current || preferGrade(entry, current)) courses.set(key, entry)
  }
  if (courses.size === 0) return { report: undefined, top: undefined }

  let credits = 0
  for (const value of earned.values()) credits += value
  let weightedScore = 0
  let weightedCredits = 0
  let excellent = 0
  let top: GradeEntry | undefined
  for (const entry of courses.values()) {
    const credit = creditOf(entry.grade)
    const score = scoreOf(entry.grade)
    if (score === undefined) continue
    if (score >= 90) excellent += 1
    if (credit !== undefined && credit > 0) {
      weightedScore += score * credit
      weightedCredits += credit
    }
    if (!top || score > scoreOf(top.grade)!) top = entry
  }

  return {
    report: {
      courses: courses.size,
      credits,
      ...(weightedCredits > 0 ? { average: weightedScore / weightedCredits } : {}),
      ...(top ? { top: { name: top.grade.courseName, score: scoreOf(top.grade)! } } : {}),
      excellent,
    },
    top,
  }
}

/** Builds a dated, privacy-filtered annual summary with at most one refresh per source key. */
export async function loadReport(input: {
  year: number
  through: string
  timeZone: string
  query: QueryService
  signal: AbortSignal
  terms: {
    schedule: readonly string[]
    grades: readonly string[]
    eveningAfter: number
  }
  visibleGrades?: (grades: readonly Grade[]) => readonly Grade[] | null
}): Promise<Report> {
  input.signal.throwIfAborted()
  const range = resolveRange(input.year, input.through)
  const scheduleTerms = uniqueTerms(input.terms.schedule)
  const gradeTerms = uniqueTerms(input.terms.grades)
  let partial = false
  let hiddenGrades = !input.visibleGrades

  const attempt = async <T>(operation: () => Promise<QueryValue<T>>): Promise<T | undefined> => {
    try {
      const result = await operation()
      if (result.partial) partial = true
      return result.data
    } catch {
      input.signal.throwIfAborted()
      partial = true
      return undefined
    }
  }

  const scheduleLists: (Course[] | undefined)[] = []
  const calendars: (TermCalendar | undefined)[] = []
  const examLists: (Exam[] | undefined)[] = []
  for (const semester of scheduleTerms) {
    const [courses, calendar, exams] = await Promise.all([
      attempt(() =>
        readSource(
          input.query.source<Course[], "timetable">({
            feature: "schedule",
            slice: "timetable",
            params: { semester, courseCategory: "all", includeLabSchedule: true },
            fetcher: (provider) => {
              const timetable = provider.slices.timetable
              if (!timetable) throw new Error("Timetable query is unavailable")
              return timetable.getSchedule({
                semester,
                courseCategory: "all",
                includeLabSchedule: true,
              })
            },
          }),
          input.signal
        )
      ),
      attempt(() =>
        readSource(
          input.query.source<TermCalendar, "timetable">({
            feature: "term-calendar",
            slice: "timetable",
            params: { semester },
            fetcher: (provider) => {
              const timetable = provider.slices.timetable
              if (!timetable?.getTermCalendar) throw new Error("Term calendar query is unavailable")
              return timetable.getTermCalendar({ semester })
            },
          }),
          input.signal
        )
      ),
      attempt(() =>
        readSource(
          input.query.source<Exam[], "exams">({
            feature: "exams",
            slice: "exams",
            params: { semester },
            fetcher: (provider) => {
              const exams = provider.slices.exams
              if (!exams) throw new Error("Exams query is unavailable")
              return exams.getExams({ semester })
            },
          }),
          input.signal
        )
      ),
    ])
    scheduleLists.push(courses)
    calendars.push(calendar)
    examLists.push(exams)
  }

  const gradeLists: (Grade[] | undefined)[] = []
  if (input.visibleGrades) {
    for (const semester of gradeTerms) {
      gradeLists.push(
        await attempt(() =>
          readSource(
            input.query.source<Grade[], "grades">({
              feature: "grades",
              slice: "grades",
              params: { semester },
              fetcher: (provider) => {
                const grades = provider.slices.grades
                if (!grades) throw new Error("Grades query is unavailable")
                return grades.getGrades({ semester })
              },
            }),
            input.signal
          )
        )
      )
    }
  }
  input.signal.throwIfAborted()

  const lessons: DatedLesson[] = []
  for (let index = 0; index < scheduleTerms.length; index += 1) {
    const courses = scheduleLists[index]
    if (!courses) continue
    const expanded = expandTerm(courses, calendars[index], scheduleTerms[index]!, range)
    if (expanded.incomplete) partial = true
    lessons.push(...expanded.lessons)
  }
  const schedule = buildSchedule(lessons, input.terms.eveningAfter)
  const exams = buildExams(examLists, range, input.timeZone)

  let grades: Report["grades"]
  if (input.visibleGrades) {
    const originalTerms = new Map<Grade, string>()
    const candidates: Grade[] = []
    for (let index = 0; index < gradeTerms.length; index += 1) {
      const semester = gradeTerms[index]!
      for (const grade of gradeLists[index] ?? []) {
        if (grade.semester?.trim() && grade.semester.trim() !== semester) continue
        originalTerms.set(grade, semester)
        candidates.push(grade)
      }
    }
    const visible = input.visibleGrades(candidates)
    if (visible === null) {
      hiddenGrades = true
    } else {
      if (visible.length < candidates.length) hiddenGrades = true
      const entries = visible.map((grade) => ({
        grade,
        semester: grade.semester?.trim() || originalTerms.get(grade) || "",
      }))
      const summary = buildGrades(entries)
      grades = summary.report
      if (summary.top) {
        const semester = summary.top.semester
        const classId = summary.top.grade.classId?.trim()
        if (semester && classId) {
          input.signal.throwIfAborted()
          try {
            const statistics = await readSource(
              input.query.source<GradeStatistics, "grades">({
                feature: "grade-statistics",
                slice: "grades",
                params: { semester, classId },
                fetcher: (provider) => {
                  const grades = provider.slices.grades
                  if (!grades?.getGradeStatistics) {
                    throw new Error("Class statistics query is unavailable")
                  }
                  return grades.getGradeStatistics({ semester, classId })
                },
              }),
              input.signal
            )
            if (
              statistics.data.scope === "class" &&
              Number.isFinite(statistics.data.averageScore) &&
              statistics.data.averageScore > 0 &&
              grades?.top
            ) {
              grades.top.aboveMean = grades.top.score - statistics.data.averageScore
            }
          } catch {
            input.signal.throwIfAborted()
          }
        }
      }
    }
  }

  input.signal.throwIfAborted()
  return {
    ...(schedule ? { schedule } : {}),
    ...(exams ? { exams } : {}),
    ...(grades ? { grades } : {}),
    partial,
    hiddenGrades,
  }
}
