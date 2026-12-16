import { Download, Terminal } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { CopyButton } from '@/shared/components/copy-button'
import { withBasePath } from '@/shared/lib/base-path'
import { Button, buttonVariants } from '@/shared/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/shared/ui/dialog'

const archivePath = withBasePath(__ASTRONHUB_CLI_ARCHIVE_PATH__)

function InstallCommand({ command, label }: { command: string; label: string }) {
  return (
    <div className="flex min-w-0 items-start gap-3 rounded-md border border-border bg-muted/40 p-3">
      <code className="min-w-0 flex-1 select-all break-words py-1.5 font-mono text-xs leading-5">{command}</code>
      <CopyButton text={command} ariaLabel={label} className="shrink-0" />
    </div>
  )
}

function InstallInstructions() {
  const { t } = useTranslation()
  const filename = archivePath.slice(archivePath.lastIndexOf('/') + 1)
  const origin = window.location.origin
  const siteUrl = `${origin}${withBasePath('/')}`

  return (
    <>
      <ol className="min-w-0 space-y-4">
        <li className="space-y-2">
          <p className="text-sm font-medium">{t('landing.astronhubCli.installStep')}</p>
          <InstallCommand
            command={`npm install --global "${origin}${archivePath}"`}
            label={t('landing.astronhubCli.copyInstall')}
          />
        </li>
        <li className="space-y-2">
          <p className="text-sm font-medium">{t('landing.astronhubCli.configureStep')}</p>
          <InstallCommand
            command={`xthub config set skillRegistry "${siteUrl}"`}
            label={t('landing.astronhubCli.copyConfigure')}
          />
        </li>
      </ol>
      <div className="min-w-0 space-y-2">
        <p className="text-sm font-medium">{t('landing.astronhubCli.selfUpdate')}</p>
        <InstallCommand command="xthub self-update" label={t('landing.astronhubCli.copyUpdate')} />
      </div>
      <div className="min-w-0 space-y-2 border-t border-border pt-4">
        <a className={buttonVariants({ variant: 'outline' })} href={archivePath} download>
          <Download className="h-4 w-4" aria-hidden="true" />
          {t('landing.astronhubCli.download')}
        </a>
        <p className="text-sm text-muted-foreground">{t('landing.astronhubCli.localInstall')}</p>
        <code className="break-all text-xs">{`npm install --global ./${filename}`}</code>
      </div>
    </>
  )
}

export function AstronhubCliInstallDialog() {
  const { t } = useTranslation()
  return (
    <Dialog>
      <div className="inline-flex max-w-full flex-wrap rounded-md border border-border bg-background">
        <a
          className={buttonVariants({ variant: 'ghost', className: 'h-auto rounded-r-none px-3 py-2.5' })}
          href={archivePath}
          download
        >
          <Download className="h-4 w-4" aria-hidden="true" />
          {t('landing.astronhubCli.trigger')}
        </a>
        <DialogTrigger asChild>
          <Button variant="ghost" className="h-auto rounded-l-none border-l border-border px-3 py-2.5">
            <Terminal className="h-4 w-4" aria-hidden="true" />
            {t('landing.astronhubCli.instructions')}
          </Button>
        </DialogTrigger>
      </div>
      <DialogContent className="sm:w-[36rem]">
        <DialogHeader className="pr-6">
          <DialogTitle>{t('landing.astronhubCli.title')}</DialogTitle>
          <DialogDescription>{t('landing.astronhubCli.requirements')}</DialogDescription>
        </DialogHeader>
        <InstallInstructions />
      </DialogContent>
    </Dialog>
  )
}
