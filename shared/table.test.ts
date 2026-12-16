import { describe, expect, it } from "vitest"
import { parseTables } from "./table"

describe("parseTables", () => {
  it("decodes cells, entities and badge labels", () => {
    const html = `
      <table><tr><th>活动名称</th><th>备注</th></tr>
      <tr><td>劳动&nbsp;实践<span class="m-badge">必修</span></td><td>A &amp; B &#x21;</td></tr></table>`
    expect(parseTables(html)).toEqual([{
      headers: ["活动名称", "备注"],
      rows: [["劳动 实践", "A & B !"]],
      badges: [[["必修"], []]],
    }])
  })

  it("ignores nested tables and script text", () => {
    const html = `<table><tr><th>名称</th></tr><tr><td>外层<table><tr><td>内层</td></tr></table><script>"<td>伪单元格</td>"</script></td></tr></table>`
    expect(parseTables(html)).toEqual([{ headers: ["名称"], rows: [["外层"]], badges: [[[]]] }])
  })
})
