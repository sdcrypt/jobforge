'use client'

import { useState, useEffect, useRef, FormEvent } from 'react'
import Link from 'next/link'
import { api, SearchConfig } from '@/lib/api'
import { usePipelineRun } from '@/hooks/usePipelineRun'
import PipelineStatus from '@/components/agents/PipelineStatus'
import StopRunButton from '@/components/agents/StopRunButton'

const PORTALS: { id: string; label: string; note: string }[] = [
  { id: 'linkedin',       label: '🔗 LinkedIn',         note: 'Public guest search — may rate-limit requests' },
  { id: 'weworkremotely', label: '🏠 We Work Remotely',  note: 'RSS feed — senior remote roles' },
  { id: 'hackernews',     label: '🟠 HackerNews Hiring', note: 'Monthly thread — startup & founding roles' },
]
const SUPPORTED_PORTAL_IDS = new Set(PORTALS.map((p) => p.id))

const BLANK: Partial<SearchConfig> = {
  name: '',
  active: true,
  keywords: [],
  locations: [],
  portals: ['linkedin', 'weworkremotely', 'hackernews'],
  remote_only: false,
  posted_within_days: 7,
  run_every_hours: 12,
  max_results_per_search: 15,
  linkedin_pages: 1,
  auto_research_top_n: 5,
}

export default function SearchPage() {
  const [form, setForm] = useState(BLANK)
  const [configs, setConfigs] = useState<SearchConfig[]>([])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [running, setRunning] = useState(false)
  const firstPortal = useRef<HTMLButtonElement>(null)
  const [portalError, setPortalError] = useState(false)
  const { activeRun, refreshRuns } = usePipelineRun()
  const pipelineBusy = running || Boolean(activeRun)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)

  // Raw string state for comma-separated fields
  const [keywordsRaw, setKeywordsRaw] = useState('')
  const [locationsRaw, setLocationsRaw] = useState('')

  useEffect(() => {
    api.searchConfig.list()
      .then(({ configs: saved }) => {
        setConfigs(saved)
        if (saved.length) selectConfig(saved[0])
      })
      .catch((cause: unknown) => setMsg({ ok: false, text: cause instanceof Error ? cause.message : 'Could not load configurations.' }))
      .finally(() => setLoading(false))
  }, [])

  function selectConfig(config?: SearchConfig) {
    setPortalError(false)
    setForm(config ? { ...config, portals: config.portals.filter(portal => SUPPORTED_PORTAL_IDS.has(portal)) } : { ...BLANK })
    setKeywordsRaw(config?.keywords.join(', ') ?? '')
    setLocationsRaw(config?.locations.join(', ') ?? '')
    setMsg(null)
  }

  async function persistConfig() {
    const saved = await api.searchConfig.save(buildPayload())
    const result = await api.searchConfig.list()
    setConfigs(result.configs)
    const config = result.configs.find(entry => entry.id === saved.id)
    if (config) setForm(config)
    return saved.id
  }

  function parseList(raw: string) {
    return raw.split(',').map((s) => s.trim()).filter(Boolean)
  }

  function buildPayload() {
    return {
      ...form,
      keywords: parseList(keywordsRaw),
      locations: parseList(locationsRaw),
      portals: (form.portals ?? []).filter((portal) => SUPPORTED_PORTAL_IDS.has(portal)),
    }
  }

  function validatePortals() {
    if (form.portals?.length) return true
    setMsg(null)
    setPortalError(true)
    firstPortal.current?.focus({ preventScroll: true })
    firstPortal.current?.scrollIntoView({ block: 'center' })
    return false
  }

  async function handleSave(e: FormEvent) {
    e.preventDefault()
    if (!validatePortals()) return
    setSaving(true)
    setMsg(null)
    try {
      await persistConfig()
      setMsg({ ok: true, text: 'Search config saved ✓' })
    } catch (err: unknown) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : 'Save failed' })
    } finally {
      setSaving(false)
    }
  }

  async function handleRunPipeline() {
    if (!validatePortals()) return
    setRunning(true)
    setMsg(null)
    try {
      const configId = await persistConfig()
      const res = await api.pipeline.run(configId)
      await refreshRuns()
      setMsg({ ok: true, text: res.message })
    } catch (err: unknown) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : 'Pipeline failed' })
    } finally {
      setRunning(false)
    }
  }

  function togglePortal(portalId: string) {
    setPortalError(false)
    setMsg(null)
    setForm((f) => {
      const current = f.portals ?? []
      const next = current.includes(portalId)
        ? current.filter((p) => p !== portalId)
        : [...current, portalId]
      return { ...f, portals: next }
    })
  }

  if (loading) {
    return (
      <div className="max-w-xl mx-auto animate-pulse space-y-4 pt-10">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="h-10 bg-slate-100 rounded-lg" />
        ))}
      </div>
    )
  }

  return (
    <div className="max-w-xl mx-auto">
      <PipelineStatus />
      <h1 className="text-2xl font-bold text-slate-900 mb-1">Search Config</h1>
      <p className="text-slate-500 text-sm mb-6">
        Configure what the Search Agent looks for. Save, then run the pipeline.
      </p>

      <form onSubmit={handleSave} className="space-y-6">

        <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-5">
          <h2 className="font-semibold text-slate-700">Named search configurations</h2>
          <label className="block text-sm">Choose configuration<select className="input mt-1" value={form.id ?? ''} disabled={saving || running} onChange={event => selectConfig(configs.find(config => String(config.id) === event.target.value))}><option value="">New configuration</option>{configs.map(config => <option key={config.id} value={config.id}>{config.name}{!config.active ? ' · scheduling paused' : ''}</option>)}</select></label>
          <label className="block text-sm">Configuration name<input className="input mt-1" required maxLength={100} value={form.name ?? ''} placeholder="Backend roles — Germany" onChange={event => setForm(previous => ({ ...previous, name: event.target.value }))} /></label>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.active ?? true} onChange={event => setForm(previous => ({ ...previous, active: event.target.checked }))} /> Enable scheduled runs for this configuration</label>
          <p className="text-xs text-slate-500">Each configuration keeps its own keywords, markets, schedule, and last run. Saving edits updates the selected configuration without replacing the others. Run Now uses this configuration, even if scheduling is paused. Discovery runs are serialized, not overlapped.</p>
        </section>

        {/* Keywords */}
        <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-4">
          <h2 className="font-semibold text-slate-700">Search Terms</h2>
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">
              Keywords <span className="text-slate-400">(comma separated)</span>
            </label>
            <input
              className="input"
              placeholder="Senior Software Engineer, Backend Engineer, Tech Lead"
              value={keywordsRaw}
              onChange={(e) => setKeywordsRaw(e.target.value)}
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">
              Locations <span className="text-slate-400">(comma separated)</span>
            </label>
            <input
              className="input"
              placeholder="London, Remote, Singapore"
              value={locationsRaw}
              onChange={(e) => setLocationsRaw(e.target.value)}
            />
          </div>
        </div>

        {/* Portals */}
        <div role="group" aria-labelledby="portal-heading"
          className={`bg-white rounded-xl border p-5 space-y-3 ${portalError ? 'border-rose-300 ring-2 ring-rose-50' : 'border-slate-200'}`}>
          <h2 id="portal-heading" className="font-semibold text-slate-700">Job Portals</h2>
          <div className="grid grid-cols-2 gap-2">
            {PORTALS.map(({ id, label, note }, index) => {
              const active = form.portals?.includes(id)
              return (
                <button
                  key={id}
                  ref={index === 0 ? firstPortal : undefined}
                  aria-pressed={Boolean(active)}
                  aria-describedby={portalError ? 'portal-error' : undefined}
                  type="button"
                  onClick={() => togglePortal(id)}
                  className={`text-left px-3 py-2.5 rounded-lg border transition-colors ${
                    active
                      ? 'bg-brand-600 border-brand-600 text-white'
                      : 'border-slate-200 text-slate-700 hover:border-slate-400 bg-white'
                  }`}
                >
                  <div className="text-sm font-medium">{label}</div>
                  {note && (
                    <div className={`text-xs mt-0.5 ${active ? 'text-blue-200' : 'text-slate-400'}`}>
                      {note}
                    </div>
                  )}
                </button>
              )
            })}
          </div>
          {portalError ? (
            <p id="portal-error" role="alert" className="flex items-center gap-2 rounded-lg bg-rose-50 px-3 py-2 text-sm font-medium text-rose-800">
              <span aria-hidden="true" className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full border border-rose-400 text-xs">!</span>
              Select at least one job portal to continue.
            </p>
          ) : !form.portals?.length && <p className="text-sm text-slate-600">Choose where to search for jobs.</p>}
        </div>

        {/* Options */}
        <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-4">
          <h2 className="font-semibold text-slate-700">Options</h2>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">
                Posted within (days)
              </label>
              <input
                type="number"
                className="input"
                min={1}
                max={30}
                value={form.posted_within_days ?? 7}
                onChange={(e) => setForm((f) => ({ ...f, posted_within_days: Number(e.target.value) }))}
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">
                Auto-run every (hours)
              </label>
              <input
                type="number"
                className="input"
                min={0}
                max={8760}
                value={form.run_every_hours ?? 12}
                onChange={(e) => setForm((f) => ({ ...f, run_every_hours: Number(e.target.value) }))}
              />
              <p className="mt-1 text-xs text-slate-500">Use 0 for manual runs only. Scheduled work is checked every minute.</p>
            </div>
          </div>
          <label className="flex items-center gap-2 text-sm text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={form.remote_only ?? false}
              onChange={(e) => setForm((f) => ({ ...f, remote_only: e.target.checked }))}
              className="rounded"
            />
            Remote jobs only
          </label>
        </div>

        {/* Search Depth */}
        <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-4">
          <div>
            <h2 className="font-semibold text-slate-700">Search Depth</h2>
            <p className="text-xs text-slate-400 mt-0.5">
              More results = more jobs found, but slower pipeline runs and slightly higher block risk on LinkedIn.
            </p>
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">
                Results per search
                <span className="text-slate-400 font-normal"> (per keyword × location × portal)</span>
              </label>
              <input
                type="number"
                className="input"
                min={5}
                max={100}
                step={5}
                value={form.max_results_per_search ?? 15}
                onChange={(e) => setForm((f) => ({ ...f, max_results_per_search: Number(e.target.value) }))}
              />
              <p className="text-xs text-slate-400 mt-1">Default 15 · safe up to ~50</p>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">
                LinkedIn pages
                <span className="text-slate-400 font-normal"> (each page ≈ 25 more jobs)</span>
              </label>
              <input
                type="number"
                className="input"
                min={1}
                max={4}
                value={form.linkedin_pages ?? 1}
                onChange={(e) => setForm((f) => ({ ...f, linkedin_pages: Number(e.target.value) }))}
              />
              <p className="text-xs text-slate-400 mt-1">Default 1 · max 4 before LinkedIn may block</p>
            </div>
          </div>
          {/* Depth summary */}
          {(() => {
            const results = form.max_results_per_search ?? 15
            const pages = form.linkedin_pages ?? 1
            const liMax = pages * 25
            return (
              <p className="text-xs text-slate-500 bg-slate-50 rounded-lg px-3 py-2">
                LinkedIn: up to <strong>{liMax}</strong> results per keyword+location
                ({pages} page{pages !== 1 ? 's' : ''} × 25) ·
                Other portals: up to <strong>{results}</strong> results each
              </p>
            )
          })()}

          {/* Auto-research */}
          <div className="border-t border-slate-100 pt-4 space-y-2">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-xs font-medium text-slate-700">Auto-research after pipeline</p>
                <p className="text-xs text-slate-400 mt-0.5">
                  AI analyses top N jobs automatically — results appear progressively in the background.
                  Set to 0 to disable.
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0 ml-4">
                <input
                  type="number"
                  className="input w-20 text-center"
                  min={0}
                  max={50}
                  value={form.auto_research_top_n ?? 5}
                  onChange={(e) => setForm((f) => ({ ...f, auto_research_top_n: Number(e.target.value) }))}
                />
                <span className="text-xs text-slate-500">jobs</span>
              </div>
            </div>
            {(form.auto_research_top_n ?? 5) > 0 && (
              <p className="text-xs text-slate-400 bg-brand-50 text-brand-700 rounded-lg px-3 py-2">
                ✓ After each pipeline run, top <strong>{form.auto_research_top_n ?? 5}</strong> jobs
                (by fit score) will be auto-researched in the background (~
                {Math.ceil((form.auto_research_top_n ?? 5) / 2) * 15}s after pipeline finishes).
              </p>
            )}
            {(form.auto_research_top_n ?? 5) === 0 && (
              <p className="text-xs text-slate-400">
                Auto-research disabled — use the 🔍 Research button on individual job cards.
              </p>
            )}
          </div>
        </div>

        {/* Last run info */}
        {(form as SearchConfig).last_run_at && (
          <p className="text-xs text-slate-500">
            Last pipeline run: {new Date((form as SearchConfig).last_run_at!).toLocaleString()}
            {' · '}{(form as SearchConfig).last_run_found} jobs found
          </p>
        )}

        {/* Message */}
        {msg && (
          <div className={`px-4 py-2 rounded-lg text-sm ${msg.ok
            ? 'bg-green-50 border border-green-200 text-green-700'
            : 'bg-red-50 border border-red-200 text-red-700'}`}>
            {msg.text}
          </div>
        )}

        {/* Buttons */}
        <div className="flex gap-3">
          <button
            type="submit"
            disabled={saving}
            className="flex-1 py-2.5 bg-white border border-slate-300 text-slate-700 rounded-lg font-medium hover:border-slate-400 disabled:opacity-60 transition-colors"
          >
            {saving ? 'Saving…' : '💾 Save Config'}
          </button>
          <button
            type="button"
            onClick={handleRunPipeline}
            disabled={pipelineBusy}
            className="flex-1 py-2.5 bg-brand-600 text-white rounded-lg font-medium hover:bg-brand-700 disabled:opacity-60 transition-colors flex items-center justify-center gap-2"
          >
            {pipelineBusy ? (
              <><span className="animate-spin">⚙️</span> {activeRun?.status === 'queued' ? 'Queued…' : activeRun?.status === 'retrying' ? 'Retry scheduled…' : running ? 'Queueing…' : 'Running…'}</>
            ) : (
              '🚀 Save & Run This Config'
            )}
          </button>
        </div>
        {activeRun && <StopRunButton run={activeRun} />}
        {activeRun && <p role="status" className="text-sm text-slate-600">
          {activeRun.status === 'queued' ? 'Waiting for a worker to start this run.' : `Current stage: ${activeRun.stage}.`}
          {' '}<Link href={`/runs?run=${activeRun.id}`} className="text-brand-700 underline">View run progress</Link>
        </p>}
      </form>
    </div>
  )
}
