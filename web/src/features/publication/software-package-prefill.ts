import type { PublicationDraft } from './publication-api'

const formats = [
  ['.tar.gz', 'tar_gz'], ['.tar.xz', 'tar_xz'], ['.tgz', 'tar_gz'],
  ['.zip', 'zip'], ['.msi', 'msi'], ['.exe', 'exe'], ['.deb', 'deb'], ['.rpm', 'rpm'], ['.dmg', 'dmg'],
] as const
const platforms = [
  ['windows', /(?:^|[._ -])(?:windows|win(?:32|64)?)(?=$|[._ -])/i],
  ['linux', /(?:^|[._ -])linux(?=$|[._ -])/i],
  ['macos', /(?:^|[._ -])(?:macos|mac|osx|darwin)(?=$|[._ -])/i],
] as const
const architectures = [
  ['x86_64', /(?:^|[._ -])(?:x86[_-]64|amd64|x64)(?=$|[._ -])/i],
  ['arm64', /(?:^|[._ -])(?:aarch64|arm64)(?=$|[._ -])/i],
  ['x86', /(?:^|[._ -])(?:x86(?![_-]64)|i[3-6]86|ia32)(?=$|[._ -])/i],
  ['noarch', /(?:^|[._ -])(?:noarch|all)(?=$|[._ -])/i],
] as const

export function softwarePackagePrefill(fileName: string, detectedFormat?: string): PublicationDraft {
  const extension = formats.find(([suffix]) => fileName.toLowerCase().endsWith(suffix))
  const format = detectedFormat || extension?.[1]
  const stem = extension ? fileName.slice(0, -extension[0].length) : fileName
  const versionMatch = /(?:^|[._ -])v?(\d+\.\d+(?:\.\d+)*(?:-(?:alpha|beta|rc)(?:[.\d]*))?)(?=$|[._ -])/i.exec(stem)
  const appName = (versionMatch ? stem.slice(0, versionMatch.index) : stem)
    .replace(/[-_. ]+$/, '').slice(0, 200)
  const slug = appName.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 100).replace(/^-|-$/g, '')
  const operatingSystems = platforms.filter(([, pattern]) => pattern.test(stem))
  const targetOs = format === 'msi' || format === 'exe' ? 'windows'
    : format === 'deb' || format === 'rpm' ? 'linux'
    : format === 'dmg' ? 'macos'
    : operatingSystems.length === 1 ? operatingSystems[0][0] : undefined
  const targets = architectures.filter(([, pattern]) => pattern.test(stem))

  return {
    ...(appName && slug ? { name: appName, slug } : {}),
    ...(versionMatch ? { version: versionMatch[1] } : {}),
    ...(format ? { format } : {}),
    ...(targetOs ? { targetOs } : {}),
    ...(targets.length === 1 ? { targetArch: targets[0][0] } : {}),
  }
}
