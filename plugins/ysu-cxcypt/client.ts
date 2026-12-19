/** 燕山大学创新创业学分认定系统只读客户端。 */
import type { CasSlice, CookieJar } from "@orahako/academic-sdk"
import { headerSingle, type HttpResponse } from "@orahako/sdk"
import { AspCasSession, type AspSessionTransport } from "../../shared/asp-session"
import { errorMessage } from "../../shared/http"
import { parseTables, type TableData } from "../../shared/table"

export const CXCYPT_BASE_URL = "https://cxcypt.ysu.edu.cn/ysu_xf"
export const CXCYPT_PT_BASE_URL = "https://cxcypt.ysu.edu.cn/ysu_pt"

const PT_CAS_LOGIN_PATH = "/UnifiedAuth/CASLogin"
const SUBSYSTEM_BRIDGE_PATH =
  "/System/Platform/AccessSubsystem/e3090712-0609-404a-ade1-6a76ad8d90b1"
const LOGIN_PATH = "/System/User/Login"
const HOME_PATH = "/System/Home/Index"
const DECLARE_PATH = "/XueFen/Declare/Index"
const SUMMARY_PATH = "/XueFen/Summary"
const SUMMARY_QUERY_PATH = "/XueFen/SummaryQuery/Index"
const COMPETITION_PATH = "/JingSai/Declare/Index"
const ACTIVITY_PATH = "/HuoDongKu/Declare/Index"

const DEFAULT_PAGE_SIZE = 200
const ALL_BATCHES_CONCURRENCY = 4

const PAGER_RE = /共(\d+)页(\d+)条记录，当前显示：第\s*(\d+)\s*页/
const BATCH_SELECT_RE = /<select[^>]*name="BatchID"[^>]*>([\s\S]*?)<\/select>/i
const OPTION_RE = /<option[^>]*value="([^"]*)"[^>]*>([\s\S]*?)<\/option>/gi

export interface CxcyptCatalogPage<T> {
  readonly items: T[]
  readonly pageIndex: number
  readonly totalPages: number
  readonly totalRecords: number
}

export interface CxcyptBatch {
  readonly batchId: string
  readonly name: string
  readonly raw: Record<string, unknown>
}

export interface CxcyptDeclaration {
  readonly itemName: string
  readonly categoryMajor: string
  readonly categoryMinor: string
  readonly awardLevel: string
  readonly score: number | null
  readonly applicant: string
  readonly batch: string
  readonly status: string
  readonly operation: string
  readonly raw: Record<string, unknown>
}

export interface CxcyptRecord {
  readonly itemName: string
  readonly year: string
  readonly categoryMajor: string
  readonly categoryMinor: string
  readonly awardLevel: string
  readonly referenceScore: number | null
  readonly actualScore: number | null
  readonly grade: string
  readonly applicant: string
  readonly className: string
  readonly department: string
  readonly batch: string
  readonly status: string
  readonly raw: Record<string, unknown>
}

export interface CxcyptSummary {
  readonly studentId: string
  readonly name: string
  readonly department: string
  readonly major: string
  readonly className: string
  readonly gradeYear: string
  readonly grade: string
  readonly totalCredits: number | null
  readonly raw: Record<string, unknown>
}

export interface CxcyptCompetition {
  readonly code: string
  readonly name: string
  readonly categoryMajor: string
  readonly categoryMinor: string
  readonly isEnabled: boolean
  readonly status: string
  readonly raw: Record<string, unknown>
}

export interface CxcyptLibraryActivity {
  readonly name: string
  readonly organizer: string
  readonly category: string
  readonly detail: string
  readonly raw: Record<string, unknown>
}

export class CxcyptError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "CxcyptError"
  }
}

export class CxcyptNotLoggedInError extends CxcyptError {
  constructor(message: string) {
    super(message)
    this.name = "CxcyptNotLoggedInError"
  }
}

export class CxcyptProtocolError extends CxcyptError {
  constructor(message: string) {
    super(message)
    this.name = "CxcyptProtocolError"
  }
}

export interface CxcyptDeclarationQueryOptions {
  readonly batchId?: string
  readonly itemName?: string
}

export interface CxcyptRecordQueryOptions extends CxcyptDeclarationQueryOptions {
  readonly year?: string
  readonly pageSize?: number
}

export interface CxcyptCompetitionQueryOptions {
  readonly itemCode?: string
  readonly itemName?: string
  readonly isEnable?: string
  readonly pageIndex?: number
}

export interface CxcyptLibraryActivityQueryOptions {
  readonly name?: string
  readonly pageIndex?: number
}

export interface CxcyptClient {
  getJar(): CookieJar
  setTimeoutMs(ms: number): void
  reset(): void
  queryBatches(): Promise<CxcyptBatch[]>
  queryDeclarations(opts?: CxcyptDeclarationQueryOptions): Promise<CxcyptDeclaration[]>
  queryRecords(opts?: CxcyptRecordQueryOptions): Promise<CxcyptRecord[]>
  queryAllRecords(year?: string): Promise<CxcyptRecord[]>
  querySummary(): Promise<CxcyptSummary>
  queryCompetitions(
    opts?: CxcyptCompetitionQueryOptions
  ): Promise<CxcyptCatalogPage<CxcyptCompetition>>
  queryLibraryActivities(
    opts?: CxcyptLibraryActivityQueryOptions
  ): Promise<CxcyptCatalogPage<CxcyptLibraryActivity>>
}

export interface CxcyptClientOptions {
  readonly session: AspSessionTransport
  readonly getCas: () => CasSlice
}

function toFloat(value: string): number | null {
  if (!value) return null
  const parsed = Number(value)
  return Number.isNaN(parsed) ? null : parsed
}

function colMap(headers: readonly string[]): Record<string, number> {
  const map: Record<string, number> = {}
  headers.forEach((header, index) => {
    if (header) map[header] = index
  })
  return map
}

function cell(row: readonly string[], cols: Record<string, number>, name: string): string {
  const index = cols[name]
  if (index === undefined || index >= row.length) return ""
  return row[index]!
}

function zipRaw(headers: readonly string[], row: readonly string[]): Record<string, unknown> {
  const raw: Record<string, unknown> = {}
  headers.forEach((header, index) => {
    if (index < row.length) raw[header] = row[index]
  })
  return raw
}

function parsePager(html: string): {
  totalPages: number
  totalRecords: number
  current: number
} {
  const match = PAGER_RE.exec(html)
  if (!match) return { totalPages: 1, totalRecords: 0, current: 1 }
  return {
    totalPages: parseInt(match[1]!, 10),
    totalRecords: parseInt(match[2]!, 10),
    current: parseInt(match[3]!, 10),
  }
}

export function createCxcyptClient(options: CxcyptClientOptions): CxcyptClient {
  const transport = options.session
  let timeoutMs = 30_000
  let cachedBatches: CxcyptBatch[] | null = null
  let inflightBatches: Promise<CxcyptBatch[]> | null = null
  let batchGeneration = 0

  const session = new AspCasSession(transport, {
    serviceUrl: `${CXCYPT_PT_BASE_URL}${PT_CAS_LOGIN_PATH}`,
    allowlist: {
      origins: ["https://cxcypt.ysu.edu.cn"],
      pathPrefixes: ["/ysu_pt/"],
    },
    getCas: options.getCas,
    isSessionExpired: (error) => error instanceof CxcyptNotLoggedInError,
    finalize: async (jar) => {
      const ptHomeUrl = `${CXCYPT_PT_BASE_URL}${HOME_PATH}`
      const referer = { Referer: ptHomeUrl }
      const bridgeUrl = `${CXCYPT_PT_BASE_URL}${SUBSYSTEM_BRIDGE_PATH}`
      let response: HttpResponse
      try {
        response = await transport.fetchWithJar(jar, {
          method: "GET",
          url: bridgeUrl,
          headers: referer,
          redirect: "manual",
          timeoutMs,
        })
      } catch (error) {
        throw new CxcyptProtocolError(`request failed for ${bridgeUrl}: ${errorMessage(error)}`)
      }
      const ticketUrl = headerSingle(response.headers, "location") ?? ""
      if (
        (response.status !== 301 && response.status !== 302) ||
        !ticketUrl.includes("authserver/access")
      ) {
        throw new CxcyptNotLoggedInError(
          `subsystem bridge did not issue access ticket: ${response.status} -> ${ticketUrl}`
        )
      }

      try {
        response = await transport.fetchWithJar(jar, {
          method: "GET",
          url: ticketUrl,
          headers: referer,
          redirect: "manual",
          timeoutMs,
        })
      } catch (error) {
        throw new CxcyptProtocolError(`access ticket consumption failed: ${errorMessage(error)}`)
      }
      if (response.status !== 301 && response.status !== 302) {
        throw new CxcyptNotLoggedInError(`access ticket rejected: HTTP ${response.status}`)
      }
      const landing = headerSingle(response.headers, "location") ?? ""
      if (landing) await getPageAbsolute(new URL(landing, ticketUrl).href, jar)
      await getPageAbsolute(`${CXCYPT_BASE_URL}${HOME_PATH}`, jar)
    },
  })

  function getJar(): CookieJar {
    return session.getJar()
  }

  function setTimeoutMs(ms: number): void {
    timeoutMs = ms
    session.setTimeoutMs(ms)
  }

  function reset(): void {
    batchGeneration += 1
    cachedBatches = null
    inflightBatches = null
    session.reset()
  }

  async function getPageAbsolute(url: string, jar?: CookieJar): Promise<string> {
    let response: HttpResponse
    try {
      response = jar
        ? await transport.fetchWithJar(jar, {
            method: "GET",
            url,
            redirect: "follow",
            timeoutMs,
          })
        : await session.fetch({ method: "GET", url, redirect: "follow" })
    } catch (error) {
      throw new CxcyptProtocolError(`request failed for ${url}: ${errorMessage(error)}`)
    }
    if (response.status >= 400) {
      throw new CxcyptProtocolError(`HTTP ${response.status} from ${url}`)
    }
    return response.text()
  }

  async function getPage(path: string, params?: Record<string, string | number>): Promise<string> {
    const query = params
      ? `?${new URLSearchParams(Object.entries(params).map(([key, value]) => [key, String(value)])).toString()}`
      : ""
    const url = `${CXCYPT_BASE_URL}${path}${query}`
    let response: HttpResponse
    try {
      response = await session.fetch({
        method: "GET",
        url,
        redirect: "follow",
      })
    } catch (error) {
      throw new CxcyptProtocolError(`request failed for ${url}: ${errorMessage(error)}`)
    }
    let finalPath = ""
    try {
      finalPath = new URL(response.url).pathname.replace(/\/+$/, "")
    } catch {
      // An invalid response URL is treated as a non-login destination.
    }
    if (finalPath === LOGIN_PATH || finalPath.endsWith(LOGIN_PATH)) {
      throw new CxcyptNotLoggedInError(`redirected to login page: ${url}`)
    }
    if (response.status >= 400) {
      throw new CxcyptProtocolError(`HTTP ${response.status} from ${url}`)
    }
    return response.text()
  }

  async function getTable(
    path: string,
    params?: Record<string, string | number>
  ): Promise<{ table: TableData; html: string }> {
    const html = await getPage(path, params)
    const tables = parseTables(html)
    if (tables.length === 0) {
      throw new CxcyptProtocolError(`no data table found in page: ${path}`)
    }
    return { table: tables[0]!, html }
  }

  async function queryBatches(): Promise<CxcyptBatch[]> {
    if (cachedBatches) return cachedBatches
    if (inflightBatches) return inflightBatches

    const generation = batchGeneration
    const task = session.runWithReauth(async () => {
      const html = await getPage(DECLARE_PATH)
      const match = BATCH_SELECT_RE.exec(html)
      if (!match) throw new CxcyptProtocolError("BatchID select not found on declare page")
      const batches: CxcyptBatch[] = []
      OPTION_RE.lastIndex = 0
      let option: RegExpExecArray | null
      while ((option = OPTION_RE.exec(match[1]!)) !== null) {
        const value = option[1]!
        const name = option[2]!.replace(/\s+/g, " ").trim()
        if (value && name && !name.includes("请选择")) {
          batches.push({ batchId: value, name, raw: { value, text: name } })
        }
      }
      if (generation === batchGeneration) cachedBatches = batches
      return batches
    })
    inflightBatches = task
    try {
      return await task
    } finally {
      if (inflightBatches === task) inflightBatches = null
    }
  }

  async function queryDeclarations(
    opts?: CxcyptDeclarationQueryOptions
  ): Promise<CxcyptDeclaration[]> {
    return session.runWithReauth(async () => {
      const { table } = await getTable(DECLARE_PATH, {
        BatchID: opts?.batchId ?? "",
        ItemName: opts?.itemName ?? "",
      })
      const cols = colMap(table.headers)
      return table.rows.map((row) => ({
        itemName: cell(row, cols, "项目名称"),
        categoryMajor: cell(row, cols, "认定大类"),
        categoryMinor: cell(row, cols, "认定小类"),
        awardLevel: cell(row, cols, "获奖等级或排名"),
        score: toFloat(cell(row, cols, "分值")),
        applicant: cell(row, cols, "学分申请人"),
        batch: cell(row, cols, "所属批次"),
        status: cell(row, cols, "状态"),
        operation: cell(row, cols, "操作"),
        raw: zipRaw(table.headers, row),
      }))
    })
  }

  async function queryRecordPage(
    opts: CxcyptRecordQueryOptions | undefined,
    pageIndex: number
  ): Promise<{
    records: CxcyptRecord[]
    pageIndex: number
    totalPages: number
    totalRecords: number
  }> {
    return session.runWithReauth(async () => {
      const { table, html } = await getTable(SUMMARY_PATH, {
        AscSortKey: "",
        DescSortKey: "",
        BatchID: opts?.batchId ?? "",
        ManagerID: "",
        CategoryCode1: "",
        CategoryCode2: "",
        CategoryCode3: "",
        ItemName: opts?.itemName ?? "",
        Grade: "",
        GetCGYear: opts?.year ?? "",
        IsGuiDang: "",
        PageSize: opts?.pageSize ?? DEFAULT_PAGE_SIZE,
        ...(pageIndex > 1 ? { PageIndex: pageIndex } : {}),
      })
      const pager = PAGER_RE.exec(html)
      const cols = colMap(table.headers)
      const records = table.rows.map((row) => ({
        itemName: cell(row, cols, "项目名称"),
        year: cell(row, cols, "取得成果年份"),
        categoryMajor: cell(row, cols, "认定大类"),
        categoryMinor: cell(row, cols, "认定小类"),
        awardLevel: cell(row, cols, "获奖等级或排名"),
        referenceScore: toFloat(cell(row, cols, "参照分值")),
        actualScore: toFloat(cell(row, cols, "实际分值")),
        grade: cell(row, cols, "成绩"),
        applicant: cell(row, cols, "学分申请人"),
        className: cell(row, cols, "所属班级"),
        department: cell(row, cols, "所属学院"),
        batch: cell(row, cols, "所属批次"),
        status: cell(row, cols, "状态"),
        raw: zipRaw(table.headers, row),
      }))
      return {
        records,
        pageIndex: pager ? parseInt(pager[3]!, 10) : 1,
        totalPages: pager ? parseInt(pager[1]!, 10) : 1,
        totalRecords: pager ? parseInt(pager[2]!, 10) : records.length,
      }
    })
  }

  async function queryRecords(opts?: CxcyptRecordQueryOptions): Promise<CxcyptRecord[]> {
    return (await queryRecordPage(opts, 1)).records
  }

  async function queryCompleteRecords(opts: CxcyptRecordQueryOptions): Promise<CxcyptRecord[]> {
    const first = await queryRecordPage(opts, 1)
    const pages = [first.records]
    for (let pageIndex = 2; pageIndex <= first.totalPages; pageIndex += 1) {
      const page = await queryRecordPage(opts, pageIndex)
      if (page.pageIndex !== pageIndex) {
        throw new CxcyptProtocolError(`record pagination did not advance to page ${pageIndex}`)
      }
      pages.push(page.records)
    }
    const records = pages.flat()
    if (records.length !== first.totalRecords) {
      throw new CxcyptProtocolError(
        `record pagination returned ${records.length} of ${first.totalRecords} records`
      )
    }
    return records
  }

  async function queryAllRecords(year?: string): Promise<CxcyptRecord[]> {
    const batches = await queryBatches()
    const pages = new Array<CxcyptRecord[]>(batches.length)
    let nextIndex = 0

    const worker = async (): Promise<void> => {
      while (nextIndex < batches.length) {
        const index = nextIndex++
        pages[index] = await queryCompleteRecords({
          batchId: batches[index]!.batchId,
          year,
        })
      }
    }
    const workerCount = Math.min(ALL_BATCHES_CONCURRENCY, batches.length)
    await Promise.all(Array.from({ length: workerCount }, () => worker()))
    return pages.flat()
  }

  async function querySummary(): Promise<CxcyptSummary> {
    return session.runWithReauth(async () => {
      const { table } = await getTable(SUMMARY_QUERY_PATH)
      const cols = colMap(table.headers)
      const row = table.rows[0]
      if (!row) throw new CxcyptProtocolError("no summary row found in page")
      return {
        studentId: cell(row, cols, "账号"),
        name: cell(row, cols, "用户名"),
        department: cell(row, cols, "学院"),
        major: cell(row, cols, "专业"),
        className: cell(row, cols, "班级"),
        gradeYear: cell(row, cols, "年级"),
        grade: cell(row, cols, "成绩"),
        totalCredits: toFloat(cell(row, cols, "总学分")),
        raw: zipRaw(table.headers, row),
      }
    })
  }

  async function queryCompetitions(
    opts?: CxcyptCompetitionQueryOptions
  ): Promise<CxcyptCatalogPage<CxcyptCompetition>> {
    return session.runWithReauth(async () => {
      const { table, html } = await getTable(COMPETITION_PATH, {
        ItemCode: opts?.itemCode ?? "",
        ItemName: opts?.itemName ?? "",
        IsEnable: opts?.isEnable ?? "",
        pageIndex: opts?.pageIndex ?? 1,
      })
      const pager = parsePager(html)
      const cols = colMap(table.headers)
      return {
        items: table.rows.map((row) => ({
          code: cell(row, cols, "竞赛编码"),
          name: cell(row, cols, "竞赛名称"),
          categoryMajor: cell(row, cols, "认定大类"),
          categoryMinor: cell(row, cols, "认定小类"),
          isEnabled: cell(row, cols, "是否启用") === "是",
          status: cell(row, cols, "状态"),
          raw: zipRaw(table.headers, row),
        })),
        pageIndex: pager.current,
        totalPages: pager.totalPages,
        totalRecords: pager.totalRecords,
      }
    })
  }

  async function queryLibraryActivities(
    opts?: CxcyptLibraryActivityQueryOptions
  ): Promise<CxcyptCatalogPage<CxcyptLibraryActivity>> {
    return session.runWithReauth(async () => {
      const { table, html } = await getTable(ACTIVITY_PATH, {
        HuoDongName: opts?.name ?? "",
        pageIndex: opts?.pageIndex ?? 1,
      })
      const pager = parsePager(html)
      const cols = colMap(table.headers)
      return {
        items: table.rows.map((row) => ({
          name: cell(row, cols, "活动名称"),
          organizer: cell(row, cols, "举办单位"),
          category: cell(row, cols, "活动类别"),
          detail: cell(row, cols, "详情"),
          raw: zipRaw(table.headers, row),
        })),
        pageIndex: pager.current,
        totalPages: pager.totalPages,
        totalRecords: pager.totalRecords,
      }
    })
  }

  return {
    getJar,
    setTimeoutMs,
    reset,
    queryBatches,
    queryDeclarations,
    queryRecords,
    queryAllRecords,
    querySummary,
    queryCompetitions,
    queryLibraryActivities,
  }
}
