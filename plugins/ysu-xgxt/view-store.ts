import { defineStore, type StoreInstance } from "@orahako/sdk"

interface XgxtViewState {
  readonly tab: string
  readonly filterDrawerOpen: boolean
}

export const xgxtViewStore = defineStore({
  init: (): XgxtViewState => ({ tab: "result", filterDrawerOpen: false }),
  actions: {
    setTab(ctx, tab: string) {
      ctx.set((state) => ({ ...state, tab }))
    },
    setFilterDrawerOpen(ctx, filterDrawerOpen: boolean) {
      ctx.set((state) => ({ ...state, filterDrawerOpen }))
    },
    reset(ctx) {
      ctx.reset()
    },
  },
})

export type XgxtViewStoreInstance = StoreInstance<
  XgxtViewState,
  typeof xgxtViewStore.spec.actions
>
