import type { CasSlice } from "@orahako/academic-sdk"
import { headerSingle, type CookieJar, type HttpResponse } from "@orahako/sdk"
import { AspCasSession, type AspSessionTransport } from "../../shared/asp-session"
import { errorMessage, isPlainRecord } from "../../shared/http"

export const XGXT_BASE_URL = "https://xgxt.ysu.edu.cn"
export const XGXT_SERVICE_URL =
  "http://xgxt.ysu.edu.cn/xsfw/sys/zhcptybbapp/*default/index.do"

const APP_NAME = "zhcptybbapp"
const EMAP_APP_ID = "5275772372599202"
const CAS_ALLOWLIST = {
  // The legacy service URL is HTTP. The ticket handoff follows its 301 to HTTPS.
  origins: ["http://xgxt.ysu.edu.cn", XGXT_BASE_URL],
} as const

const API_PATHS = {
  cpxnxq: "modules/evaluationApplyController/getCpxnxq.do",
  cjByXn: "modules/evaluationApplyController/getEvaluationResultsByXn.do",
  yearCjStatic: "modules/evaluationApplyController/getYearCjStatic.do",
  redar: "modules/evaluationApplyController/getRedar.do",
  zbxx: "modules/zccj/tjsqhqxqzbxx.do",
  fiveYears: "modules/evaluationBjhpController/getFiveYears.do",
  mrXn: "modules/evaluationBjhpController/getMrXn.do",
  xycjbg: "modules/public/xycjbg.do",
} as const

export interface EvaluationTerm {
  readonly year: string
  readonly term: string
  readonly yearDisplay: string
  readonly termDisplay: string
  readonly wid: string
  readonly raw: Record<string, unknown>
}

export interface EvaluationIndicator {
  readonly name: string
  readonly score: string
  readonly rank: number
  readonly maxScore: string
  readonly category: string
  readonly description: string
  readonly raw: Record<string, unknown>
}

export interface EvaluationResult {
  readonly totalScore: string
  readonly classRank: number
  readonly classSize: number
  readonly gradeRank: number
  readonly gradeSize: number
  readonly year: string
  readonly term: string
  readonly yearDisplay: string
  readonly termDisplay: string
  readonly showMajorRank: boolean
  readonly indicators: EvaluationIndicator[]
  readonly raw: Record<string, unknown>
}

export interface EvaluationIndicatorDetail {
  readonly name: string
  readonly score: string
  readonly maxScore: string
  readonly rangeText: string
  readonly proportion: string
  readonly categoryDisplay: string
  readonly description: string
  readonly raw: Record<string, unknown>
}

export interface EvaluationRadarItem {
  readonly name: string
  readonly personal: string
  readonly average: string
  readonly maxScore: string
  readonly raw: Record<string, unknown>
}

export interface YearScoreStatic {
  readonly year: string
  readonly term: string
  readonly yearDisplay: string
  readonly termDisplay: string
  readonly score: string
  readonly raw: Record<string, unknown>
}

export interface AcademicReportYear {
  readonly year: string
  readonly yearDisplay: string
  readonly raw: Record<string, unknown>
}

export interface AcademicReportYears {
  readonly years: AcademicReportYear[]
  readonly defaultYear: string
  readonly raw: Record<string, unknown>
}

export interface AcademicReportEntry {
  readonly courseName: string
  readonly score: string
  readonly credit: string
  readonly courseNature: string
  readonly year: string
  readonly term: string
  readonly raw: Record<string, unknown>
}

export interface AcademicReportPage {
  readonly entries: AcademicReportEntry[]
  readonly totalSize: number
  readonly pageNumber: number
  readonly pageSize: number
  readonly raw: Record<string, unknown>
}

export interface EvaluationPageOptions {
  readonly pageSize?: number
  readonly pageNumber?: number
}

export class XgxtError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "XgxtError"
  }
}

export class XgxtNotLoggedInError extends XgxtError {
  constructor(message: string) {
    super(message)
    this.name = "XgxtNotLoggedInError"
  }
}

export class XgxtProtocolError extends XgxtError {
  constructor(message: string) {
    super(message)
    this.name = "XgxtProtocolError"
  }
}

export class XgxtBusinessError extends XgxtError {
  constructor(
    readonly code: string | number | null,
    readonly msg: string | null,
    readonly url: string
  ) {
    super(`EMAP business error from ${url}: code=${code} msg=${msg}`)
    this.name = "XgxtBusinessError"
  }
}

export interface XgxtProtocol {
  getJar(): CookieJar
  setTimeoutMs(ms: number): void
  resetXgxt(): void
  queryEvaluationTerms(): Promise<EvaluationTerm[]>
  queryEvaluationResult(year?: string, term?: string): Promise<EvaluationResult>
  queryEvaluationIndicators(
    year?: string,
    term?: string,
    opts?: EvaluationPageOptions
  ): Promise<EvaluationIndicatorDetail[]>
  queryEvaluationRadar(year?: string, term?: string): Promise<EvaluationRadarItem[]>
  queryYearScoreStatics(): Promise<YearScoreStatic[]>
  queryAcademicReportYears(): Promise<AcademicReportYears>
  queryAcademicReport(year?: string, opts?: EvaluationPageOptions): Promise<AcademicReportPage>
}

function toStr(value: unknown): string {
  return value === null || value === undefined ? "" : String(value)
}

function toInt(value: unknown): number {
  const parsed = Number.parseInt(toStr(value).trim(), 10)
  return Number.isNaN(parsed) ? 0 : parsed
}

function parseTerm(raw: Record<string, unknown>): EvaluationTerm {
  return {
    year: toStr(raw["CPXN"]),
    term: toStr(raw["CPXQ"]),
    yearDisplay: toStr(raw["CPXN_DISPLAY"]),
    termDisplay: toStr(raw["CPXQ_DISPLAY"]),
    wid: toStr(raw["WID"]),
    raw,
  }
}

function parseIndicator(raw: Record<string, unknown>): EvaluationIndicator {
  return {
    name: toStr(raw["ZBMC"]),
    score: toStr(raw["FS"]),
    rank: toInt(raw["RK"]),
    maxScore: toStr(raw["ZDZ"]),
    category: toStr(raw["ZBLB"]),
    description: toStr(raw["ZBSM"]),
    raw,
  }
}

function parseResult(raw: Record<string, unknown>): EvaluationResult {
  const indicators = raw["ZBLIST"]
  return {
    totalScore: toStr(raw["ZCJ"]),
    classRank: toInt(raw["BJPM"]),
    classSize: toInt(raw["BJRS"]),
    gradeRank: toInt(raw["ZYNJPM"]),
    gradeSize: toInt(raw["ZYNJRS"]),
    year: toStr(raw["CPXN"]),
    term: toStr(raw["CPXQ"]),
    yearDisplay: toStr(raw["CPXN_DISPLAY"]),
    termDisplay: toStr(raw["CPXQ_DISPLAY"]),
    showMajorRank: Boolean(raw["showZypm"]),
    indicators: Array.isArray(indicators) ? indicators.filter(isPlainRecord).map(parseIndicator) : [],
    raw,
  }
}

function parseIndicatorDetail(raw: Record<string, unknown>): EvaluationIndicatorDetail {
  return {
    name: toStr(raw["ZBMC"]),
    score: toStr(raw["FS"]),
    maxScore: toStr(raw["ZDZ"]),
    rangeText: toStr(raw["FZFW"]),
    proportion: toStr(raw["BL"]),
    categoryDisplay: toStr(raw["ZBLB_DISPLAY"]),
    description: toStr(raw["ZBSM"]),
    raw,
  }
}

function parseRadarItem(raw: Record<string, unknown>): EvaluationRadarItem {
  return {
    name: toStr(raw["ZBMC"]),
    personal: toStr(raw["GR"]),
    average: toStr(raw["AVG"]),
    maxScore: toStr(raw["MAX"]),
    raw,
  }
}

function parseYearScore(raw: Record<string, unknown>): YearScoreStatic {
  return {
    year: toStr(raw["XNZ"]),
    term: toStr(raw["XQZ"]),
    yearDisplay: toStr(raw["XNXSZ"]),
    termDisplay: toStr(raw["XQXSZ"]),
    score: toStr(raw["FS"]),
    raw,
  }
}

function parseReportYear(raw: Record<string, unknown>): AcademicReportYear {
  return { year: toStr(raw["XNZ"]), yearDisplay: toStr(raw["XNXSZ"]), raw }
}

function parseReportEntry(raw: Record<string, unknown>): AcademicReportEntry {
  return {
    courseName: toStr(raw["KCMC"]),
    score: toStr(raw["ZCJ"]),
    credit: toStr(raw["XF"]),
    courseNature: toStr(raw["KCXZDM"]),
    year: toStr(raw["XN"]),
    term: toStr(raw["XQ"]),
    raw,
  }
}

export class XgxtClient implements XgxtProtocol {
  private readonly session: AspCasSession
  private inflightTerms: Promise<EvaluationTerm[]> | null = null

  constructor(
    transport: AspSessionTransport,
    getCas: () => CasSlice,
    private readonly baseUrl = XGXT_BASE_URL
  ) {
    this.session = new AspCasSession(transport, {
      serviceUrl: XGXT_SERVICE_URL,
      allowlist: CAS_ALLOWLIST,
      getCas,
      finalize: async () => {
        await this.ensureAppRole()
      },
      isSessionExpired: (error) => error instanceof XgxtNotLoggedInError,
      beforeReauth: async (jar) => {
        const cookies = await jar.getAllCookies()
        for (const cookie of cookies) {
          if (cookie.domain?.includes("xgxt.ysu.edu.cn")) {
            await jar.removeCookie(cookie.domain, cookie.path ?? "/", cookie.name)
          }
        }
      },
    })
  }

  getJar(): CookieJar {
    return this.session.getJar()
  }

  setTimeoutMs(ms: number): void {
    this.session.setTimeoutMs(ms)
  }

  resetXgxt(): void {
    this.session.reset()
    this.inflightTerms = null
  }

  private buildApiUrl(path: string): string {
    return `${this.baseUrl}/xsfw/sys/zhcptybbapp/${path}`
  }

  private async rawPost(
    url: string,
    options: { params?: Record<string, string>; data?: Record<string, string> } = {}
  ): Promise<unknown> {
    const query = options.params ? `?${new URLSearchParams(options.params).toString()}` : ""
    let response: HttpResponse
    try {
      response = await this.session.fetch({
        method: "POST",
        url: `${url}${query}`,
        body: new URLSearchParams(options.data ?? {}),
        headers: {
          "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
          "X-Requested-With": "XMLHttpRequest",
          Accept: "application/json, text/javascript, */*; q=0.01",
        },
        redirect: "follow",
      })
    } catch (error) {
      throw new XgxtProtocolError(`request failed for ${url}: ${errorMessage(error)}`)
    }

    const text = await response.text()
    if (response.status === 401 || response.status === 403) {
      throw new XgxtNotLoggedInError(`HTTP ${response.status} from ${url}`)
    }
    if (response.status >= 400) {
      throw new XgxtProtocolError(`HTTP ${response.status} from ${url}`)
    }
    const contentType = headerSingle(response.headers, "content-type") ?? ""
    if (contentType.includes("text/html") && text.includes("authserver/login")) {
      throw new XgxtNotLoggedInError("session expired, redirected to CAS login page")
    }
    try {
      return JSON.parse(text) as unknown
    } catch {
      throw new XgxtProtocolError(`non-JSON response from ${url}: ${text.slice(0, 200)}`)
    }
  }

  private async fetchActiveRoleId(): Promise<string | null> {
    const result = await this.rawPost(
      `${this.baseUrl}/xsfw/sys/swpubapp/indexmenu/getAppConfig.do`,
      { params: { appId: EMAP_APP_ID, appName: APP_NAME } }
    )
    if (!isPlainRecord(result)) return null
    const header = result["HEADER"]
    const menu = isPlainRecord(header) ? header["dropMenu"] : null
    if (!Array.isArray(menu) || menu.length === 0) return null
    const active = menu.find((item) => isPlainRecord(item) && Boolean(item["active"])) ?? menu[0]
    const roleId = isPlainRecord(active) ? active["id"] : null
    if (!roleId) {
      throw new XgxtProtocolError(`getAppConfig 角色项缺少 id: ${JSON.stringify(active)}`)
    }
    return String(roleId)
  }

  private async activateRole(roleId: string): Promise<void> {
    const setResult = await this.rawPost(
      `${this.baseUrl}/xsfw/sys/swpubapp/userinfo/setXgCommonAppRole.do`,
      { data: { requestParamStr: JSON.stringify({ ROLEID: roleId }) } }
    )
    const returnCode = isPlainRecord(setResult) ? setResult["returnCode"] : null
    if (returnCode !== "#E000000000000") {
      throw new XgxtProtocolError(`setXgCommonAppRole 响应异常: ${JSON.stringify(setResult)}`)
    }

    const changeResult = await this.rawPost(
      `${this.baseUrl}/xsfw/sys/funauthapp/api/changeAppRole/${APP_NAME}/${roleId}.do`
    )
    const success = isPlainRecord(changeResult) ? changeResult["success"] : null
    if (success !== true) {
      throw new XgxtProtocolError(`changeAppRole 响应异常: ${JSON.stringify(changeResult)}`)
    }
  }

  private async ensureAppRole(): Promise<void> {
    const roleId = await this.fetchActiveRoleId()
    if (roleId !== null) await this.activateRole(roleId)
  }

  private async post(
    path: string,
    data: Record<string, string>
  ): Promise<Record<string, unknown>> {
    const url = this.buildApiUrl(path)
    const parsed = await this.rawPost(url, { data })
    if (!isPlainRecord(parsed)) {
      throw new XgxtProtocolError(`invalid JSON envelope from ${url}`)
    }
    const code = parsed["code"]
    if (code !== "0" && code !== 0) {
      throw new XgxtBusinessError(
        typeof code === "string" || typeof code === "number" ? code : null,
        typeof parsed["msg"] === "string" ? parsed["msg"] : null,
        url
      )
    }
    return parsed
  }

  private async postController(path: string, payload: Record<string, unknown>): Promise<unknown> {
    const result = await this.post(path, { data: JSON.stringify(payload) })
    if (!("data" in result)) {
      throw new XgxtProtocolError(`missing 'data' field in response from ${this.buildApiUrl(path)}`)
    }
    return result["data"]
  }

  private async postRows(
    path: string,
    form: Record<string, string>,
    key: string
  ): Promise<{ rows: Record<string, unknown>[]; node: Record<string, unknown> }> {
    const result = await this.post(path, form)
    const url = this.buildApiUrl(path)
    const datas = result["datas"]
    if (!isPlainRecord(datas)) {
      throw new XgxtProtocolError(`missing 'datas' field in response from ${url}`)
    }
    const nodeRaw = datas[key]
    let rowsRaw: unknown
    let node: Record<string, unknown>
    if (Array.isArray(nodeRaw)) {
      rowsRaw = nodeRaw
      node = {}
    } else if (isPlainRecord(nodeRaw)) {
      node = nodeRaw
      rowsRaw = node["rows"] ?? []
    } else {
      rowsRaw = []
      node = {}
    }
    if (!Array.isArray(rowsRaw)) {
      throw new XgxtProtocolError(`'rows' is not a list in response from ${url}`)
    }
    return { rows: rowsRaw.filter(isPlainRecord), node }
  }

  private runWithReauth<T>(operation: () => Promise<T>): Promise<T> {
    return this.session.runWithReauth(operation)
  }

  async queryEvaluationTerms(): Promise<EvaluationTerm[]> {
    if (this.inflightTerms) return this.inflightTerms
    const request = this.runWithReauth(async () => {
      const data = await this.postController(API_PATHS.cpxnxq, {})
      const rows = isPlainRecord(data) ? data["XNXX"] : null
      if (!Array.isArray(rows)) {
        throw new XgxtProtocolError("getCpxnxq 响应缺少 XNXX 列表")
      }
      return rows.filter(isPlainRecord).map(parseTerm)
    }).finally(() => {
      if (this.inflightTerms === request) this.inflightTerms = null
    })
    this.inflightTerms = request
    return request
  }

  private async resolveTerm(year?: string, term?: string): Promise<{ cpxn: string; cpxq: string }> {
    if (year !== undefined && term !== undefined) return { cpxn: year, cpxq: term }
    const terms = await this.queryEvaluationTerms()
    for (const item of terms) {
      if ((year === undefined || item.year === year) && (term === undefined || item.term === term)) {
        return { cpxn: item.year, cpxq: item.term }
      }
    }
    throw new XgxtProtocolError(
      `未找到匹配的测评学年学期: year=${year ?? ""} term=${term ?? ""}`
    )
  }

  queryEvaluationResult(year?: string, term?: string): Promise<EvaluationResult> {
    return this.runWithReauth(async () => {
      const { cpxn, cpxq } = await this.resolveTerm(year, term)
      const data = await this.postController(API_PATHS.cjByXn, { CPXN: cpxn, CPXQ: cpxq })
      if (!isPlainRecord(data)) {
        throw new XgxtProtocolError("getEvaluationResultsByXn 响应 data 不是对象")
      }
      return parseResult(data)
    })
  }

  queryEvaluationIndicators(
    year?: string,
    term?: string,
    opts: EvaluationPageOptions = {}
  ): Promise<EvaluationIndicatorDetail[]> {
    return this.runWithReauth(async () => {
      const { cpxn, cpxq } = await this.resolveTerm(year, term)
      const { rows } = await this.postRows(
        API_PATHS.zbxx,
        {
          XN: cpxn,
          XQ: cpxq,
          pageSize: String(opts.pageSize ?? 100),
          pageNumber: String(opts.pageNumber ?? 1),
        },
        "tjsqhqxqzbxx"
      )
      return rows.map(parseIndicatorDetail)
    })
  }

  queryEvaluationRadar(year?: string, term?: string): Promise<EvaluationRadarItem[]> {
    return this.runWithReauth(async () => {
      const { cpxn, cpxq } = await this.resolveTerm(year, term)
      const data = await this.postController(API_PATHS.redar, { CPXN: cpxn, CPXQ: cpxq })
      if (!Array.isArray(data)) throw new XgxtProtocolError("getRedar 响应 data 不是数组")
      return data.filter(isPlainRecord).map(parseRadarItem)
    })
  }

  queryYearScoreStatics(): Promise<YearScoreStatic[]> {
    return this.runWithReauth(async () => {
      const data = await this.postController(API_PATHS.yearCjStatic, {})
      if (!Array.isArray(data)) throw new XgxtProtocolError("getYearCjStatic 响应 data 不是数组")
      return data.filter(isPlainRecord).map(parseYearScore)
    })
  }

  queryAcademicReportYears(): Promise<AcademicReportYears> {
    return this.runWithReauth(async () => {
      const [yearsRaw, defaultRaw] = await Promise.all([
        this.postController(API_PATHS.fiveYears, {}),
        this.postController(API_PATHS.mrXn, {}),
      ])
      return {
        years: Array.isArray(yearsRaw) ? yearsRaw.filter(isPlainRecord).map(parseReportYear) : [],
        defaultYear: isPlainRecord(defaultRaw) ? toStr(defaultRaw["DQXN"]) : "",
        raw: { fiveYears: yearsRaw, mrXn: defaultRaw },
      }
    })
  }

  queryAcademicReport(year?: string, opts: EvaluationPageOptions = {}): Promise<AcademicReportPage> {
    return this.runWithReauth(async () => {
      let resolvedYear = year
      if (resolvedYear === undefined) {
        const defaultRaw = await this.postController(API_PATHS.mrXn, {})
        resolvedYear = isPlainRecord(defaultRaw) ? toStr(defaultRaw["DQXN"]) : ""
        if (!resolvedYear) throw new XgxtProtocolError("getMrXn 响应缺少 DQXN 字段")
      }
      const { rows, node } = await this.postRows(
        API_PATHS.xycjbg,
        {
          XN: resolvedYear,
          pageSize: String(opts.pageSize ?? 100),
          pageNumber: String(opts.pageNumber ?? 1),
        },
        "xycjbg"
      )
      return {
        entries: rows.map(parseReportEntry),
        totalSize: toInt(node["totalSize"]),
        pageNumber: toInt(node["pageNumber"]) || (opts.pageNumber ?? 1),
        pageSize: toInt(node["pageSize"]) || (opts.pageSize ?? 100),
        raw: node,
      }
    })
  }
}
