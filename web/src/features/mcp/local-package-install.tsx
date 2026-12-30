import { useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { Download, Copy } from 'lucide-react'
import { withBasePath } from '@/shared/lib/base-path'
import { copyToClipboard } from '@/shared/lib/clipboard'
import { Button } from '@/shared/ui/button'
import type { LocalPackage } from './mcp-management-api'

type Props = { manifest: LocalPackage; namespace: string; slug: string; revision: number }

export function LocalPackageInstall({ manifest, namespace, slug, revision }: Props) {
  const { t } = useTranslation()
  const [agent, setAgent] = useState('codex')
  const site = new URL(withBasePath('/'), window.location.origin).href.replace(/\/$/, '')
  const coordinate = `mcp:@${namespace}/${slug}@${revision}`
  const safeCommand = /^mcp:@[a-z0-9-]+\/[a-z0-9._-]+@[1-9][0-9]*$/.test(coordinate)
    && /^https?:\/\/[a-zA-Z0-9.[\]:/_-]+$/.test(site)
  const bridge = `xthub mcp bridge @${namespace}/${slug}@${revision} -a ${agent} --registry ${site} --yes`
  const command = `xthub install ${coordinate} -a ${agent} --registry ${site} --yes`
  const install = useMutation({
    mutationFn: async () => {
      const response = await fetch('http://localhost:47836/mcp/install', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ site, coordinate, agent }), credentials: 'omit', redirect: 'error',
        signal: AbortSignal.timeout(300000),
      })
      if (response.status !== 204) throw new Error('Install failed')
    },
    retry: false,
  })
  return <section className="space-y-4 rounded-lg border bg-card p-5">
    <h2 className="text-xl font-semibold">{t('mcpDetail.localInstall')}</h2>
    <div className="space-y-1">
      <p>{manifest.kind} · <code>{manifest.entrypoint}</code></p>
      {!!manifest.supportedPlatforms?.length && <p>{manifest.supportedPlatforms.join(', ')}</p>}
      <details>
        <summary className="cursor-pointer text-muted-foreground">{t('mcpDetail.files')}</summary>
        {manifest.files?.map(file => <div className="mt-2" key={file.fileName}>
          <p>{file.fileName}</p><code className="break-all text-xs">SHA-256 {file.sha256}</code>
        </div>)}
      </details>
    </div>
    <div className="flex flex-wrap gap-3">
      <select className="h-10 rounded-md border bg-background px-3" aria-label={t('mcpDetail.host')}
        value={agent} disabled={install.isPending} onChange={event => {
          setAgent(event.target.value)
          install.reset()
        }}>
        <option value="codex">Codex</option><option value="claude-code">Claude Code</option>
        <option value="generic">.mcp.json</option>
      </select>
      <Button disabled={install.isPending || install.isSuccess || !safeCommand} onClick={() => install.mutate()}>
        <Download className="mr-2 h-4 w-4" />{t('mcpDetail.install')}
      </Button>
    </div>
    {install.isPending && <p role="status">{t('mcpDetail.confirm')}</p>}
    {install.isSuccess && <p role="status">{t('mcpDetail.installed')}</p>}
    {manifest.kind === 'NODE_ZIP' && /(?:^|\/)ocr-mcp\.[cm]?js$/.test(manifest.entrypoint ?? '') &&
      <p className="text-muted-foreground">{t('mcpDetail.ocrSetup')}</p>}
    {install.isError && <p role="alert" className="text-destructive">{t('mcpDetail.bridgeFailed')}</p>}
    {!install.isSuccess && (safeCommand ? <>
      <p className="text-muted-foreground">{t('mcpDetail.bridge')}</p>
      <InstallCommand key={bridge} text={bridge} label={t('mcpDetail.copyBridge')} />
      <p>{t('mcpDetail.direct')}</p>

      <InstallCommand key={command} text={command} label={t('mcpDetail.copyCommand')} />
    </> : <p role="alert">{t('mcpDetail.manualConfiguration')}</p>)}
  </section>
}

function InstallCommand({ text, label }: { text: string; label: string }) {
  const { t } = useTranslation()
  const [copyState, setCopyState] = useState('')
  return <div className="flex items-center gap-3 rounded-md bg-muted p-3">
    <code className="min-w-0 flex-1 break-all">{text}</code>
    {copyState && <span role="status">{t(`mcpDetail.${copyState}`)}</span>}
    <Button variant="outline" size="sm" aria-label={label} onClick={() => {
      void copyToClipboard(text).then(() => setCopyState('copied'), () => setCopyState('copyError'))
    }}><Copy className="h-4 w-4" /></Button>
  </div>
}
