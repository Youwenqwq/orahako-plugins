import { ProviderError, ProviderErrorCode, wrapError, type CasSlice } from "@orahako/academic-sdk"
import type { CookieJar, HttpRequest, HttpResponse } from "@orahako/sdk"
import { AspCasSession, type AspSessionTransport } from "../../shared/asp-session"
import { toIsoDatetime } from "../../shared/datetime"
import { errorMessage, isPlainRecord } from "../../shared/http"
import { parseTables, type TableData } from "../../shared/table"

export const LDXT_BASE_URL = "https://ldxt.ysu.edu.cn"
export const LDXT_LOGIN_PATH = "/System/User/Login"
export const LDXT_SSO_PATH = "/About/UnifiedAuthenticationLogin"
export const LDXT_HOME_PATH = "/System/Home/Index"
export const LDXT_SUMMARY_PATH = "/XueFen/Summary"
export const LDXT_SUMMARY_QUERY_PATH = "/XueFen/SummaryQuery/Index"
export const LDXT_ENROLL_PATH = "/XueFen/Enroll/Index"

const DEFAULT_PAGE_SIZE = 200
const PAGER_RE = /共(\d+)页(\d+)条记录，当前显示：第\s*(\d+)\s*页/

export interface LaborRecord {
  readonly term: string
  readonly name: string
  readonly enrollType: string
  readonly category: string
  readonly department: string
  readonly timeStart: string
  readonly timeEnd: string
  readonly teacher: string
  readonly hours: number | null
  readonly student: string
  readonly status: string
  readonly raw: Record<string, unknown>
}

export interface LaborSummary {
  readonly studentId: string
  readonly name: string
  readonly department: string
  readonly major: string
  readonly className: string
  readonly grade: string
  readonly schooling: string
  readonly totalHours: number | null
  readonly totalCredits: number | null
  readonly raw: Record<string, unknown>
}

export interface EnrollableActivity {
  readonly name: string
  readonly category: string
  readonly timeStart: string
  readonly timeEnd: string
  readonly location: string
  readonly hours: number | null
  readonly description: string
  readonly department: string
  readonly enrollStart: string
  readonly enrollEnd: string
  readonly isEnrolled: boolean
  readonly operation: string
  readonly raw: Record<string, unknown>
}

export interface LaborRecordQueryOptions {
  readonly termCode?: string
  readonly batchId?: string
  readonly categoryCode1?: string
  readonly categoryCode2?: string
  readonly grade?: string
  readonly orgTeacher?: string
  readonly pageSize?: number
}

export class LdxtError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "LdxtError"
  }
}

export class LdxtNotLoggedInError extends LdxtError {
  constructor(message: string) {
    super(message)
    this.name = "LdxtNotLoggedInError"
  }
}

export class LdxtProtocolError extends LdxtError {
  constructor(message: string) {
    super(message)
    this.name = "LdxtProtocolError"
  }
}

export function mapLdxtError(error: unknown): ProviderError {
  if (error instanceof LdxtNotLoggedInError) {
    return new ProviderError(ProviderErrorCode.AUTH_SESSION_EXPIRED, error.message, error, 401)
  }
  if (error instanceof LdxtError) {
    return new ProviderError(ProviderErrorCode.BACKEND_PROTOCOL_ERROR, error.message, error, 500)
  }
  return wrapError(error)
}

function toFloat(value: string): number | null {
  if (!value) return null
  const parsed = Number(value)
  return Number.isNaN(parsed) ? null : parsed
}

function splitTimeRange(text: string): { start: string; end: string } {
  const separator = text.indexOf("至")
  const start = toIsoDatetime((separator === -1 ? text : text.slice(0, separator)).trim())
  const end = separator === -1 ? "" : toIsoDatetime(text.slice(separator + 1).trim())
  return { start, end }
}

function columnMap(headers: readonly string[]): Record<string, number> {
  const columns: Record<string, number> = {}
  headers.forEach((header, index) => {
    if (header) columns[header] = index
  })
  return columns
}

function cell(row: readonly string[], columns: Record<string, number>, name: string): string {
  const index = columns[name]
  return index === undefined || index >= row.length ? "" : row[index]!
}

function zipRaw(headers: readonly string[], row: readonly string[]): Record<string, unknown> {
  const raw: Record<string, unknown> = {}
  headers.forEach((header, index) => {
    if (index < row.length) raw[header] = row[index]
  })
  return raw
}

function finalPath(response: HttpResponse): string {
  try {
    return new URL(response.url).pathname.replace(/\/+$/, "")
  } catch {
    return ""
  }
}

/** Read-only LDXT protocol client with an independent, CAS-backed CookieJar. */
export class LdxtClient {
  private readonly session: AspCasSession
  private timeoutMs = 30_000

  constructor(
    private readonly transport: AspSessionTransport,
    getCas: () => CasSlice,
    private readonly baseUrl = LDXT_BASE_URL
  ) {
    this.session = new AspCasSession(transport, {
      serviceUrl: `${baseUrl}${LDXT_SSO_PATH}`,
      allowlist: { origins: [new URL(baseUrl).origin] },
      getCas,
      finalize: (jar) => this.finalize(jar),
      isSessionExpired: (error) => error instanceof LdxtNotLoggedInError,
    })
  }

  getJar(): CookieJar {
    return this.session.getJar()
  }

  setTimeoutMs(timeoutMs: number): void {
    this.timeoutMs = timeoutMs
    this.session.setTimeoutMs(timeoutMs)
  }

  reset(): void {
    this.session.reset()
  }

  private async request(jar: CookieJar | undefined, request: HttpRequest): Promise<HttpResponse> {
    if (!jar) return this.session.fetch(request)
    return this.transport.fetchWithJar(jar, {
      timeoutMs: this.timeoutMs,
      ...request,
    })
  }

  private async getPage(
    path: string,
    params?: Record<string, string | number>,
    jar?: CookieJar
  ): Promise<string> {
    const query = params
      ? `?${new URLSearchParams(Object.entries(params).map(([key, value]) => [key, String(value)]))}`
      : ""
    const url = `${this.baseUrl}${path}${query}`
    let response: HttpResponse
    try {
      response = await this.request(jar, {
        method: "GET",
        url,
        redirect: "follow",
      })
    } catch (error) {
      throw new LdxtProtocolError(`request failed for ${url}: ${errorMessage(error)}`)
    }
    if (finalPath(response) === LDXT_LOGIN_PATH) {
      throw new LdxtNotLoggedInError(`redirected to login page: ${url}`)
    }
    if (response.status >= 400) {
      throw new LdxtProtocolError(`HTTP ${response.status} from ${url}`)
    }
    return response.text()
  }

  private async finalize(jar: CookieJar): Promise<void> {
    const url = `${this.baseUrl}${LDXT_SSO_PATH}`
    let response: HttpResponse
    try {
      response = await this.request(jar, {
        method: "POST",
        url,
        redirect: "follow",
      })
    } catch (error) {
      throw new LdxtProtocolError(`request failed for ${url}: ${errorMessage(error)}`)
    }

    let parsed: unknown
    try {
      parsed = JSON.parse(await response.text())
    } catch {
      throw new LdxtProtocolError(`non-JSON response from ${url}`)
    }
    if (!isPlainRecord(parsed) || parsed["Success"] !== true) {
      const message = isPlainRecord(parsed) ? String(parsed["Message"] ?? "") : ""
      throw new LdxtNotLoggedInError(`SSO finalize rejected: ${message}`)
    }
    const data = parsed["Data"]
    const nextPath = isPlainRecord(data) ? data["Url"] : null
    await this.getPage(
      typeof nextPath === "string" && nextPath ? nextPath : LDXT_HOME_PATH,
      undefined,
      jar
    )
  }

  private async getTable(
    path: string,
    params?: Record<string, string | number>
  ): Promise<TableData> {
    const tables = parseTables(await this.getPage(path, params))
    if (tables.length === 0) {
      throw new LdxtProtocolError(`no data table found in page: ${path}`)
    }
    return tables[0]!
  }

  private async withErrorMapping<T>(operation: () => Promise<T>): Promise<T> {
    try {
      return await operation()
    } catch (error) {
      throw mapLdxtError(error)
    }
  }

  private queryLaborRecordPage(
    options: LaborRecordQueryOptions,
    pageIndex: number
  ): Promise<{
    records: LaborRecord[]
    pageIndex: number
    totalPages: number
    totalRecords: number
  }> {
    return this.withErrorMapping(() =>
      this.session.runWithReauth(async () => {
        const html = await this.getPage(LDXT_SUMMARY_PATH, {
          AscSortKey: "",
          DescSortKey: "",
          TermCode: options.termCode ?? "",
          BatchID: options.batchId ?? "",
          CategoryCode1: options.categoryCode1 ?? "",
          CategoryCode2: options.categoryCode2 ?? "",
          Grade: options.grade ?? "",
          OrgTeacher: options.orgTeacher ?? "",
          PageSize: options.pageSize ?? DEFAULT_PAGE_SIZE,
          ...(pageIndex > 1 ? { PageIndex: pageIndex } : {}),
        })
        const tables = parseTables(html)
        const table = tables[0]
        if (!table) throw new LdxtProtocolError(`no data table found in page: ${LDXT_SUMMARY_PATH}`)
        const pager = PAGER_RE.exec(html)
        const columns = columnMap(table.headers)
        const nameIndex = columns["活动名称"]
        const records = table.rows.map((row, rowIndex) => {
          const time = splitTimeRange(cell(row, columns, "活动时间"))
          const badges = table.badges[rowIndex] ?? []
          return {
            term: cell(row, columns, "学期"),
            name: cell(row, columns, "活动名称"),
            enrollType:
              nameIndex !== undefined && nameIndex < badges.length
                ? badges[nameIndex]!.join("")
                : "",
            category: cell(row, columns, "活动大类"),
            department: cell(row, columns, "所属学院"),
            timeStart: time.start,
            timeEnd: time.end,
            teacher: cell(row, columns, "组织老师"),
            hours: toFloat(cell(row, columns, "劳动时长")),
            student: cell(row, columns, "学生"),
            status: cell(row, columns, "状态"),
            raw: zipRaw(table.headers, row),
          }
        })
        return {
          records,
          pageIndex: pager ? parseInt(pager[3]!, 10) : 1,
          totalPages: pager ? parseInt(pager[1]!, 10) : 1,
          totalRecords: pager ? parseInt(pager[2]!, 10) : records.length,
        }
      })
    )
  }

  async queryLaborRecords(options: LaborRecordQueryOptions = {}): Promise<LaborRecord[]> {
    return (await this.queryLaborRecordPage(options, 1)).records
  }

  async queryAllLaborRecords(options: LaborRecordQueryOptions = {}): Promise<LaborRecord[]> {
    return this.withErrorMapping(async () => {
      const first = await this.queryLaborRecordPage(options, 1)
      const pages = [first.records]
      for (let pageIndex = 2; pageIndex <= first.totalPages; pageIndex += 1) {
        const page = await this.queryLaborRecordPage(options, pageIndex)
        if (page.pageIndex !== pageIndex) {
          throw new LdxtProtocolError(
            `labor record pagination did not advance to page ${pageIndex}`
          )
        }
        pages.push(page.records)
      }
      const records = pages.flat()
      if (records.length !== first.totalRecords) {
        throw new LdxtProtocolError(
          `labor record pagination returned ${records.length} of ${first.totalRecords} records`
        )
      }
      return records
    })
  }

  queryLaborSummary(): Promise<LaborSummary> {
    return this.withErrorMapping(() =>
      this.session.runWithReauth(async () => {
        const table = await this.getTable(LDXT_SUMMARY_QUERY_PATH)
        const columns = columnMap(table.headers)
        const row = table.rows[0]
        if (!row) throw new LdxtProtocolError("no summary row found in page")
        return {
          studentId: cell(row, columns, "学生学号"),
          name: cell(row, columns, "学生姓名"),
          department: cell(row, columns, "学院"),
          major: cell(row, columns, "专业"),
          className: cell(row, columns, "班级"),
          grade: cell(row, columns, "年级"),
          schooling: cell(row, columns, "学制"),
          totalHours: toFloat(cell(row, columns, "劳动时长")),
          totalCredits: toFloat(cell(row, columns, "总学分")),
          raw: zipRaw(table.headers, row),
        }
      })
    )
  }

  queryEnrollableActivities(): Promise<EnrollableActivity[]> {
    return this.withErrorMapping(() =>
      this.session.runWithReauth(async () => {
        const table = await this.getTable(LDXT_ENROLL_PATH)
        const columns = columnMap(table.headers)
        return table.rows.map((row) => {
          const time = splitTimeRange(cell(row, columns, "活动时间"))
          const enrollment = splitTimeRange(cell(row, columns, "报名时间"))
          return {
            name: cell(row, columns, "活动名称"),
            category: cell(row, columns, "活动大类"),
            timeStart: time.start,
            timeEnd: time.end,
            location: cell(row, columns, "活动地点"),
            hours: toFloat(cell(row, columns, "劳动时长")),
            description: cell(row, columns, "活动说明"),
            department: cell(row, columns, "所属学院"),
            enrollStart: enrollment.start,
            enrollEnd: enrollment.end,
            isEnrolled: cell(row, columns, "是否报名") === "是",
            operation: cell(row, columns, "操作"),
            raw: zipRaw(table.headers, row),
          }
        })
      })
    )
  }
}

export function createLDXT(
  transport: AspSessionTransport,
  getCas: () => CasSlice,
  baseUrl = LDXT_BASE_URL
): LdxtClient {
  return new LdxtClient(transport, getCas, baseUrl)
}
