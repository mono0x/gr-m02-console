import { useState } from "react"
import { toast } from "sonner"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { buildPairSentence } from "@/pair/encode"
import { DATUM_OPTIONS, DGPS_MODE_OPTIONS, NMEA_TYPE_LABEL, PAIR_CATALOG } from "@/pair/catalog"
import { sendPairCommand } from "@/pair/runtime"
import { formatPairError, PairError, type PairCommandSpec } from "@/pair/types"
import { useConnectionStore } from "@/store/connection-store"
import { useSettingsStore } from "@/store/settings-store"
import { CommandArgsForm, validArgs } from "../console/CommandArgsForm"

const NMEA_TYPES = Object.keys(NMEA_TYPE_LABEL)

interface EditTarget {
  setSpec: PairCommandSpec
  row: RowDef
}

export function SettingsView() {
  const isConnected = useConnectionStore((s) => s.state === "connected")
  return <Settings key={String(isConnected)} isConnected={isConnected} />
}

function Settings({ isConnected }: { isConnected: boolean }) {
  const values = useSettingsStore((s) => s.values)
  const [editTarget, setEditTarget] = useState<EditTarget | null>(null)
  const [editValues, setEditValues] = useState<string[]>([])
  const [saving, setSaving] = useState(false)

  const busy = useSettingsStore((s) => s.busy)
  const setBusy = useSettingsStore((s) => s.setBusy)

  async function runBatch(action: () => Promise<void>) {
    if (!isConnected || useSettingsStore.getState().busy) return
    setBusy(true)
    try {
      await action()
    } finally {
      setBusy(false)
    }
  }

  async function refreshAll() {
    for (const row of SETTINGS_ROWS) {
      if (!(await fetchValue(row))) break
    }
  }

  async function fetchValue({ getCid: cid, getArgs: args, setCid }: RowDef) {
    if (useConnectionStore.getState().state !== "connected") return false
    const spec = PAIR_CATALOG[cid]
    const key = settingKey(cid, args)
    const store = useSettingsStore.getState()
    store.setLoading(key, true)
    try {
      const response = await sendPairCommand({ cid, args })
      const fields = response.followUp?.fields ?? []
      const parsed = spec.parseFollowUp ? spec.parseFollowUp(fields) : { fields }
      store.setValue(key, setCid, fields, parsed)
    } catch (err) {
      if (err instanceof PairError && err.kind === "cancelled") return false
      store.setError(key, formatPairError(err))
      if (err instanceof PairError && (err.kind === "not-connected" || err.kind === "timeout")) return false
    }
    return true
  }

  function openEditFor(row: RowDef, fields: string[] | null) {
    if (!fields) return
    const setSpec = PAIR_CATALOG[row.setCid]
    setEditTarget({ setSpec, row })
    const args = row.toEditArgs ? row.toEditArgs(fields) : fields
    setEditValues(args.slice(0, setSpec.args.length))
  }

  async function submitEdit() {
    if (!editTarget || !isConnected) return
    setSaving(true)
    try {
      await sendPairCommand({ cid: editTarget.setSpec.cid, args: editValues })
      toast.success(`PAIR${editTarget.setSpec.cid} 設定しました`)
      if (editTarget.setSpec.successWarning) {
        toast.warning(editTarget.setSpec.successWarning.title, {
          description: editTarget.setSpec.successWarning.description,
        })
      }
      await fetchValue(editTarget.row)
      setEditTarget(null)
    } catch (err) {
      toast.error("設定に失敗しました", { description: formatPairError(err) })
    } finally {
      setSaving(false)
    }
  }

  async function restartGnss() {
    try {
      await sendPairCommand({ cid: "002" })
    } catch (err) {
      toast.error("GNSS 再開に失敗しました", { description: formatPairError(err) })
    }
  }

  async function saveNvram() {
    if (!isConnected) return
    const ok = window.confirm(
      "PAIR003 で GNSS を停止 → PAIR513 で NVRAM へ保存 → PAIR002 で再開 します。続けますか?",
    )
    if (!ok) return

    try {
      await sendPairCommand({ cid: "003" })
    } catch (err) {
      toast.error("GNSS 停止に失敗しました", { description: formatPairError(err) })
      if (err instanceof PairError && err.kind === "timeout") await restartGnss()
      return
    }

    let saveError: unknown
    try {
      await sendPairCommand({ cid: "513" })
    } catch (err) {
      saveError = err
    }

    await restartGnss()

    if (saveError !== undefined) {
      toast.error("NVRAM 保存に失敗しました", { description: formatPairError(saveError) })
    } else {
      toast.success("NVRAM へ保存しました")
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2">
        <Button onClick={() => void runBatch(refreshAll)} disabled={!isConnected || busy}>
          すべて取得
        </Button>
        <Button variant="secondary" onClick={() => void runBatch(saveNvram)} disabled={!isConnected || busy}>
          NVRAM へ保存 (PAIR513)
        </Button>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>主要設定</CardTitle>
        </CardHeader>
        <CardContent className="space-y-1">
          {SETTINGS_ROWS.map((row) => {
            const key = settingKey(row.getCid, row.getArgs)
            const value = values[key]
            return (
              <SettingRow
                key={key}
                label={row.label}
                describe={row.describe}
                value={value}
                onRefresh={() => void fetchValue(row)}
                onEdit={() => openEditFor(row, value?.fields ?? null)}
                disabled={!isConnected || busy || (value?.loading ?? false)}
              />
            )
          })}
        </CardContent>
      </Card>

      <Dialog
        open={isConnected && !!editTarget}
        onOpenChange={(open) => !saving && !open && setEditTarget(null)}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              PAIR{editTarget?.setSpec.cid} {editTarget?.setSpec.name}
            </DialogTitle>
          </DialogHeader>
          {editTarget && (
            <div className="space-y-3">
              <p className="text-sm text-muted-foreground">{editTarget.setSpec.description}</p>
              <CommandArgsForm
                spec={editTarget.setSpec}
                values={editValues}
                onChange={setEditValues}
                fixedArgs={editTarget.row.getArgs.length}
                disabled={saving}
              />
              <div className="grid gap-1.5">
                <span className="text-sm text-muted-foreground">送信プレビュー</span>
                <code className="rounded-md border bg-muted px-3 py-2 font-mono text-sm">
                  {buildPairSentence(editTarget.setSpec.cid, editValues)}
                </code>
              </div>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditTarget(null)} disabled={saving}>
              キャンセル
            </Button>
            <Button
              onClick={() => void submitEdit()}
              disabled={saving || !isConnected || !editTarget || !validArgs(editTarget.setSpec, editValues)}
            >
              送信
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

function settingKey(cid: string, args: string[]): string {
  return args.length === 0 ? cid : `${cid}:${args.join(",")}`
}

interface RowDef {
  label: string
  describe: (value: Record<string, unknown> | null) => string
  getCid: string
  getArgs: string[]
  setCid: string
  toEditArgs?: (fields: string[]) => string[]
}

const SETTINGS_ROWS: RowDef[] = [
  {
    label: "Fix Rate",
    getCid: "051",
    getArgs: [],
    setCid: "050",
    describe: (v) => describeNumeric(v?.["rateMs"], (n) => `${n} ms`),
  },
  {
    label: "SNR Threshold",
    getCid: "059",
    getArgs: [],
    setCid: "058",
    describe: (v) => describeNumeric(v?.["minSnr"], (n) => `min ${n}`),
  },
  {
    label: "DR Limit",
    getCid: "061",
    getArgs: [],
    setCid: "060",
    describe: (v) => describeNumeric(v?.["drLimit"], (n) => String(n)),
  },
  {
    label: "GNSS Search Mode",
    getCid: "067",
    getArgs: [],
    setCid: "066",
    describe: (v) => describeFlags(v, ["GPS", "GLONASS", "Galileo", "BeiDou", "QZSS", "NavIC"]),
  },
  {
    label: "HDOP Threshold",
    getCid: "069",
    getArgs: [],
    setCid: "068",
    describe: (v) => describeNumeric(v?.["hdop"], (n) => String(n)),
  },
  {
    label: "Static Threshold",
    getCid: "071",
    getArgs: [],
    setCid: "070",
    describe: (v) => describeNumeric(v?.["speedMs"], (n) => `${n} m/s`),
    toEditArgs: ([speed]) => [speed ? String(Math.round(Number(speed) * 10)) : ""],
  },
  {
    label: "Elevation Mask",
    getCid: "073",
    getArgs: [],
    setCid: "072",
    describe: (v) => describeNumeric(v?.["degrees"], (n) => `${n}°`),
  },
  {
    label: "Datum",
    getCid: "077",
    getArgs: [],
    setCid: "076",
    describe: (v) => describeOption(DATUM_OPTIONS, v?.["datum"]),
  },
  {
    label: "Static Mode",
    getCid: "093",
    getArgs: [],
    setCid: "092",
    describe: describeEnabled,
  },
  {
    label: "DGPS Source",
    getCid: "401",
    getArgs: [],
    setCid: "400",
    describe: (v) => describeOption(DGPS_MODE_OPTIONS, v?.["mode"]),
  },
  {
    label: "SBAS",
    getCid: "411",
    getArgs: [],
    setCid: "410",
    describe: describeEnabled,
  },
  {
    label: "QZSS SLAS",
    getCid: "421",
    getArgs: [],
    setCid: "420",
    describe: describeEnabled,
  },
  ...NMEA_TYPES.map((t): RowDef => ({
    label: `NMEA Output Rate · ${NMEA_TYPE_LABEL[t] ?? t}`,
    getCid: "063",
    getArgs: [t],
    setCid: "062",
    describe: (v) => describeNumeric(v?.["rate"], (n) => `${n} fix(es)`),
  })),
  {
    label: "Baud Rate (UART0)",
    getCid: "865",
    getArgs: ["0", "0"],
    setCid: "864",
    describe: (v) => describeNumeric(v?.["baudRate"], (n) => `${n} bps`),
    toEditArgs: (f) => ["0", "0", ...f],
  },
]

function describeNumeric(value: unknown, format: (n: number) => string): string {
  return typeof value === "number" ? format(value) : "—"
}

function describeFlags(v: Record<string, unknown> | null, keys: string[]): string {
  if (!v) return "—"
  return keys.map((k) => `${k}:${v[k] === "1" || v[k] === 1 ? "✓" : "—"}`).join(" ")
}

function describeEnabled(v: Record<string, unknown> | null): string {
  if (v?.["enabled"] === undefined) return "—"
  return v["enabled"] ? "Enabled" : "Disabled"
}

function describeOption(options: { value: string; label: string }[], value: unknown): string {
  const found = options.find((o) => o.value === value)
  if (found) return found.label
  return typeof value === "string" ? value : "—"
}

interface SettingRowProps {
  label: string
  describe: (value: Record<string, unknown> | null) => string
  value?: import("@/store/settings-store").SettingValueState
  onRefresh: () => void
  onEdit: () => void
  disabled: boolean
}

function SettingRow({ label, describe, value, onRefresh, onEdit, disabled }: SettingRowProps) {
  const text = value ? describe(value.parsed) : "—"
  const fetchedAt = value?.fetchedAt ? new Date(value.fetchedAt).toLocaleTimeString() : "—"
  return (
    <div className="flex items-center justify-between gap-3 border-b py-2 last:border-b-0">
      <div className="min-w-0">
        <div className="text-sm font-medium">{label}</div>
        <div className="font-mono text-sm text-muted-foreground">{text}</div>
      </div>
      <div className="flex items-center gap-2">
        {value?.loading && <Badge variant="outline">取得中…</Badge>}
        {value?.error && <Badge variant="destructive">{value.error}</Badge>}
        <span className="text-xs text-muted-foreground">{fetchedAt}</span>
        <Button variant="outline" size="sm" onClick={onRefresh} disabled={disabled}>
          取得
        </Button>
        <Button size="sm" onClick={onEdit} disabled={disabled || !value?.fields || !!value.error}>
          変更
        </Button>
      </div>
    </div>
  )
}
