import { create } from "zustand"

export interface SettingValueState {
  setCid: string | null
  fields: string[] | null
  parsed: Record<string, unknown> | null
  fetchedAt: number | null
  error: string | null
  loading: boolean
}

interface SettingsStore {
  values: Record<string, SettingValueState>
  busy: boolean
  setBusy: (busy: boolean) => void
  reset: () => void
  setLoading: (cid: string, loading: boolean) => void
  invalidate: (setCid: string, args: string[]) => void
  setValue: (cid: string, setCid: string, fields: string[], parsed: Record<string, unknown>) => void
  setError: (cid: string, message: string) => void
}

function emptyValue(): SettingValueState {
  return { setCid: null, fields: null, parsed: null, fetchedAt: null, error: null, loading: false }
}

export const useSettingsStore = create<SettingsStore>((set) => ({
  values: {},
  busy: false,
  setBusy: (busy) => set({ busy }),
  reset: () => set({ values: {}, busy: false }),
  setLoading: (cid, loading) => {
    set((state) => {
      const current = state.values[cid] ?? emptyValue()
      return { values: { ...state.values, [cid]: { ...current, loading } } }
    })
  },
  invalidate: (setCid, args) => {
    set((state) => {
      if (setCid === "007") return { values: {} }
      const values = { ...state.values }
      for (const [key, value] of Object.entries(values)) {
        if (value.setCid !== setCid) continue
        if (setCid === "062" && args[0] !== "-1" && args[0] !== value.fields?.[0]) continue
        if (setCid === "864" && args[1] !== "0") continue
        delete values[key]
      }
      return { values }
    })
  },
  setValue: (cid, setCid, fields, parsed) => {
    set((state) => {
      const current = state.values[cid] ?? emptyValue()
      return {
        values: {
          ...state.values,
          [cid]: { ...current, setCid, fields, parsed, fetchedAt: Date.now(), loading: false, error: null },
        },
      }
    })
  },
  setError: (cid, message) => {
    set((state) => {
      const current = state.values[cid] ?? emptyValue()
      return { values: { ...state.values, [cid]: { ...current, loading: false, error: message } } }
    })
  },
}))
