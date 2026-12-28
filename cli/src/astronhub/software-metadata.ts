import type { components } from '../../../web/src/api/generated/schema'
import { nativeSchema } from './native-package'
import type { Installer } from './installer'

type Package = components['schemas']['SoftwarePackageResponse']
type Mode = 'download-only' | 'interactive' | 'unattended'

// Older sites have no EXE declaration. Never infer an installer family from
// the file name, free-form applicability notes or an Electron update channel.
export function softwareMetadata(pkg: Package & { installer?: unknown; productKey?: unknown; supportedModes?: unknown }) {
  let installer: Installer | null = null
  let productKey: string | null = null
  switch (pkg.format?.toUpperCase()) {
    case 'MSI': installer = 'msi'; break
    case 'ZIP': case 'TAR_GZ': case 'TAR_XZ': installer = 'archive'; break
    case 'DMG': installer = 'dmg'; break
    case 'DEB': installer = 'deb'; break
    case 'RPM': installer = 'rpm'; break
    case 'EXE': {
      const family = typeof pkg.installer === 'string' ? pkg.installer.toLowerCase() : null
      if (family === 'portable' && pkg.productKey == null) installer = 'portable'
      else {
        const identity = nativeSchema.safeParse({
          format: 'EXE', id: pkg.productKey, installer: family, version: pkg.originalFullVersion
        })
        if (identity.success && identity.data.format === 'EXE') {
          installer = identity.data.installer
          productKey = identity.data.id
        }
      }
    }
  }
  const supportedModes: Mode[] = ['download-only']
  const allowed = (mode: Mode) => pkg.supportedModes == null ||
    (Array.isArray(pkg.supportedModes) && pkg.supportedModes.includes(mode))
  if (installer && allowed('unattended')) supportedModes.push('unattended')
  if ((installer === 'msi' || installer === 'inno' || installer === 'nsis') && allowed('interactive')) {
    supportedModes.push('interactive')
  }
  return { installer, productKey, supportedModes }
}
