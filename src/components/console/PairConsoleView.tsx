import { useMemo, useState } from "react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { buildPairSentence } from "@/pair/encode"
import { PAIR_CATALOG, PAIR_COMMANDS } from "@/pair/catalog"
import { sendPairCommand } from "@/pair/runtime"
import { formatPairError } from "@/pair/types"
import { useSettingsStore } from "@/store/settings-store"
import { useConnectionStore } from "@/store/connection-store"
import { CommandArgsForm, defaultArgValues, validArgs } from "./CommandArgsForm"
import { CommandPicker } from "./CommandPicker"
import { HistoryList } from "./HistoryList"
import { RawInput } from "./RawInput"

export function PairConsoleView() {
  const busy = useSettingsStore((s) => s.busy)
  const canSend = useConnectionStore((s) => s.state === "connected") && !busy
  const initialCid = PAIR_COMMANDS[0]?.cid ?? "005"
  const [cid, setCid] = useState<string>(initialCid)
  const [values, setValues] = useState<string[]>(() =>
    PAIR_CATALOG[initialCid] ? defaultArgValues(PAIR_CATALOG[initialCid]) : [],
  )
  const [rawInput, setRawInput] = useState<string>("")

  const spec = PAIR_CATALOG[cid]
  const preview = useMemo(() => (spec ? buildPairSentence(spec.cid, values) : ""), [spec, values])

  function selectCommand(next: string) {
    setCid(next)
    const nextSpec = PAIR_CATALOG[next]
    setValues(nextSpec ? defaultArgValues(nextSpec) : [])
  }

  async function send(command: string, args: string[]) {
    const entry = PAIR_CATALOG[command]
    if (
      entry?.destructive &&
      !window.confirm(`${command} ${entry.name} は副作用のあるコマンドです。実行しますか?`)
    )
      return
    try {
      const response = await sendPairCommand({ cid: command, args })
      useSettingsStore.getState().invalidate(command, args)
      toast.success(`PAIR${command} 成功 (${response.durationMs} ms)`)
      if (entry?.successWarning) {
        toast.warning(entry.successWarning.title, { description: entry.successWarning.description })
      }
    } catch (err) {
      toast.error(`PAIR${command} 失敗`, { description: formatPairError(err) })
    }
  }

  function runRawSend(sentence: string) {
    const [command, ...args] = sentence.slice("$PAIR".length, -3).split(",")
    void send(command, args)
  }

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <Card>
        <CardHeader>
          <CardTitle>PAIR コマンド</CardTitle>
        </CardHeader>
        <CardContent>
          <Tabs defaultValue="form">
            <TabsList>
              <TabsTrigger value="form">フォーム</TabsTrigger>
              <TabsTrigger value="raw">Raw</TabsTrigger>
            </TabsList>
            <TabsContent value="form" className="space-y-4 pt-3">
              <CommandPicker value={cid} onChange={selectCommand} />
              {spec ? (
                <>
                  <p className="text-sm text-muted-foreground">{spec.description}</p>
                  <CommandArgsForm spec={spec} values={values} onChange={setValues} disabled={!canSend} />
                  <div className="grid gap-1.5">
                    <span className="text-sm text-muted-foreground">送信プレビュー</span>
                    <code className="rounded-md border bg-muted px-3 py-2 font-mono text-sm">{preview}</code>
                  </div>
                  <Button
                    onClick={() => void send(spec.cid, values)}
                    disabled={!canSend || !validArgs(spec, values)}
                    className="w-fit"
                  >
                    送信
                  </Button>
                </>
              ) : (
                <p className="text-sm text-muted-foreground">コマンドを選択してください</p>
              )}
            </TabsContent>
            <TabsContent value="raw" className="pt-3">
              <RawInput value={rawInput} onChange={setRawInput} onSend={runRawSend} disabled={!canSend} />
            </TabsContent>
          </Tabs>
        </CardContent>
      </Card>
      <HistoryList />
    </div>
  )
}
