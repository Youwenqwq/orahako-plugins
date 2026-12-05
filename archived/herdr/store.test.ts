import { describe, expect, it, vi } from "vitest"
import { collectLayoutPaneIds, createHerdrController, herdrSettingsStore } from "./store"

describe("herdr store and Space controller", () => {
  it("clamps fontSize and readLines and deduplicates command history", () => {
    const store = herdrSettingsStore.create()
    store.actions.saveConfig({ bridgeUrl: "http://127.0.0.1:4789/", token: "abc", readLines: 5000 })
    store.actions.setFontSize(30)
    store.actions.toggleAutoFitText()
    store.actions.pushCommandHistory("git status")
    store.actions.pushCommandHistory("pnpm test")
    store.actions.pushCommandHistory("git status")

    const state = store.source.getSnapshot()
    expect(state.bridgeUrl).toBe("http://127.0.0.1:4789")
    expect(state.readLines).toBe(1000)
    expect(state.fontSize).toBe(18)
    expect(state.autoFitText).toBe(false)
    expect(state.commandHistory).toEqual(["git status", "pnpm test"])
    store.dispose()
  })

  it("collects all pane IDs recursively from a split layout tree", () => {
    const ids = collectLayoutPaneIds({
      type: "split",
      direction: "right",
      ratio: 0.5,
      first: {
        type: "split",
        direction: "down",
        ratio: 0.4,
        first: { type: "pane", pane_id: "w1:p1" },
        second: { type: "pane", pane_id: "w1:p2" },
      },
      second: { type: "pane", pane_id: "w1:p3" },
    })
    expect(ids).toEqual(["w1:p1", "w1:p2", "w1:p3"])
  })

  it("loads Space layout, routes agent vs shell input, zooms panes, and updates split ratios", async () => {
    const rpcCalls: { method: string; params: Record<string, unknown> }[] = []
    const mockFetch = vi.fn<typeof fetch>().mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input.toString()
      if (url.includes("/events") || url.includes("/stream")) {
        return new Response("", { status: 200 })
      }
      const body = JSON.parse(String(init?.body ?? "{}")) as {
        method: string
        params: Record<string, unknown>
      }
      rpcCalls.push(body)

      if (body.method === "session.snapshot") {
        return new Response(
          JSON.stringify({
            id: "1",
            result: {
              type: "session_snapshot",
              snapshot: {
                version: "0.9.5",
                protocol: 22,
                focused_workspace_id: "w1",
                focused_tab_id: "w1:t1",
                focused_pane_id: "w1:p1",
                workspaces: [
                  {
                    workspace_id: "w1",
                    label: "work",
                    focused: true,
                    active_tab_id: "w1:t1",
                    pane_count: 2,
                  },
                ],
                tabs: [
                  {
                    tab_id: "w1:t1",
                    workspace_id: "w1",
                    label: "Main",
                    focused: true,
                    pane_count: 2,
                  },
                ],
                panes: [
                  {
                    pane_id: "w1:p1",
                    workspace_id: "w1",
                    tab_id: "w1:t1",
                    agent: "agy",
                    agent_status: "idle",
                    focused: true,
                  },
                  {
                    pane_id: "w1:p2",
                    workspace_id: "w1",
                    tab_id: "w1:t1",
                    agent: null,
                    agent_status: "unknown",
                    focused: false,
                  },
                ],
              },
            },
          }),
          { status: 200 }
        )
      }

      if (body.method === "layout.export") {
        return new Response(
          JSON.stringify({
            id: "2",
            result: {
              type: "layout_export",
              layout: {
                workspace_id: "w1",
                tab_id: "w1:t1",
                zoomed: false,
                focused_pane_id: "w1:p1",
                root: {
                  type: "split",
                  direction: "right",
                  ratio: 0.5,
                  first: { type: "pane", pane_id: "w1:p1" },
                  second: { type: "pane", pane_id: "w1:p2" },
                },
              },
            },
          }),
          { status: 200 }
        )
      }

      if (body.method === "pane.read") {
        return new Response(
          JSON.stringify({
            id: "3",
            result: {
              type: "pane_read",
              read: {
                pane_id: String(body.params.pane_id),
                workspace_id: "w1",
                tab_id: "w1:t1",
                source: "visible",
                format: "ansi",
                text: `output for ${String(body.params.pane_id)}`,
                revision: 1,
                truncated: false,
              },
            },
          }),
          { status: 200 }
        )
      }

      return new Response(JSON.stringify({ id: "ok", result: {} }), { status: 200 })
    })

    const settingsStore = herdrSettingsStore.create()
    settingsStore.actions.saveConfig({ bridgeUrl: "http://127.0.0.1:4789", token: "tok" })

    const controller = createHerdrController({ settingsStore, fetchImpl: mockFetch })
    await controller.refresh()

    const snap = controller.state.getSnapshot()
    expect(snap.activeWorkspaceId).toBe("w1")
    expect(snap.activeTabId).toBe("w1:t1")
    expect(snap.activeLayout?.root.type).toBe("split")
    expect(snap.selectedPaneId).toBe("w1:p1")

    await controller.sendInput("w1:p1", "run tests")
    await controller.sendInput("w1:p2", "ls -la")

    expect(rpcCalls.some((c) => c.method === "agent.prompt" && c.params.target === "w1:p1")).toBe(
      true
    )
    expect(rpcCalls.some((c) => c.method === "pane.send_text" && c.params.pane_id === "w1:p2")).toBe(
      true
    )
    expect(
      rpcCalls.some(
        (c) =>
          c.method === "pane.send_keys" &&
          c.params.pane_id === "w1:p2" &&
          Array.isArray(c.params.keys) &&
          c.params.keys[0] === "Enter"
      )
    ).toBe(true)

    controller.toggleZoom("w1:p2")
    expect(controller.state.getSnapshot().zoomedPaneId).toBe("w1:p2")
    controller.toggleZoom("w1:p2")
    expect(controller.state.getSnapshot().zoomedPaneId).toBe(null)

    await controller.setSplitRatio([], 0.65)
    const updatedRoot = controller.state.getSnapshot().activeLayout?.root
    expect(updatedRoot?.type === "split" ? updatedRoot.ratio : 0).toBeCloseTo(0.65, 2)
    expect(rpcCalls.some((c) => c.method === "layout.set_split_ratio")).toBe(true)

    controller.dispose()
    settingsStore.dispose()
  })

  it("emits agent transition events on completion and blocked states without firing on initial baseline", async () => {
    let agentStatus: "working" | "idle" | "blocked" = "working"
    let completionSeq = 1
    const transitions: { kind: string; paneId: string }[] = []

    const mockFetch = vi.fn<typeof fetch>().mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input.toString()
      if (url.includes("/events") || url.includes("/stream")) return new Response("", { status: 200 })
      const body = JSON.parse(String(init?.body ?? "{}")) as { method: string }
      if (body.method === "session.snapshot") {
        return new Response(
          JSON.stringify({
            id: "1",
            result: {
              type: "session_snapshot",
              snapshot: {
                version: "0.9.5",
                protocol: 22,
                focused_workspace_id: "w1",
                focused_tab_id: "w1:t1",
                focused_pane_id: "w1:p1",
                workspaces: [{ workspace_id: "w1", label: "work", focused: true, active_tab_id: "w1:t1" }],
                tabs: [{ tab_id: "w1:t1", workspace_id: "w1", label: "Main", focused: true }],
                panes: [
                  {
                    pane_id: "w1:p1",
                    workspace_id: "w1",
                    tab_id: "w1:t1",
                    agent: "agy",
                    agent_status: agentStatus,
                    completion_seq: completionSeq,
                    focused: true,
                  },
                ],
              },
            },
          }),
          { status: 200 }
        )
      }
      if (body.method === "layout.export") {
        return new Response(
          JSON.stringify({
            id: "2",
            result: {
              type: "layout_export",
              layout: {
                workspace_id: "w1",
                tab_id: "w1:t1",
                zoomed: false,
                root: { type: "pane", pane_id: "w1:p1" },
              },
            },
          }),
          { status: 200 }
        )
      }
      return new Response(JSON.stringify({ id: "3", result: { type: "pane_read", read: { pane_id: "w1:p1", workspace_id: "w1", tab_id: "w1:t1", source: "visible", format: "ansi", text: "", revision: 1, truncated: false } } }), { status: 200 })
    })

    const settingsStore = herdrSettingsStore.create()
    settingsStore.actions.saveConfig({ bridgeUrl: "http://127.0.0.1:4789", token: "tok" })

    const controller = createHerdrController({
      settingsStore,
      fetchImpl: mockFetch,
      onAgentTransition: (ev) => transitions.push({ kind: ev.kind, paneId: ev.pane.pane_id }),
    })

    // 1. Baseline load should not fire notifications
    await controller.refresh()
    expect(transitions).toEqual([])

    // 2. working -> idle with incremented completion_seq triggers completed
    agentStatus = "idle"
    completionSeq = 2
    await controller.refresh()
    expect(transitions).toEqual([{ kind: "completed", paneId: "w1:p1" }])

    // 3. idle -> blocked triggers blocked
    agentStatus = "blocked"
    await controller.refresh()
    expect(transitions).toEqual([
      { kind: "completed", paneId: "w1:p1" },
      { kind: "blocked", paneId: "w1:p1" },
    ])

    controller.dispose()
    settingsStore.dispose()
  })
})
