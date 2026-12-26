const PE_SIGNATURE = 0x00004550
const RESOURCE_ICON_GROUP = 14
const RESOURCE_ICON = 3
const MAX_RESOURCE_BYTES = 16 * 1024 * 1024
// Portable installers can be hundreds of MB. Inspect ZIP metadata first and slice only
// candidate executables instead of unpacking the archive into memory.
const ZIP_LOCAL_FILE_HEADER = 0x04034b50
const ZIP_CENTRAL_FILE_HEADER = 0x02014b50
const ZIP_END_OF_CENTRAL_DIRECTORY = 0x06054b50
const ZIP_STORED = 0
const ZIP_DEFLATED = 8
const MAX_ZIP_CENTRAL_DIRECTORY_BYTES = 16 * 1024 * 1024
const MAX_ZIP_EXE_BYTES = 512 * 1024 * 1024
const MAX_ZIP_INFLATED_EXE_BYTES = 256 * 1024 * 1024
const MAX_ZIP_EXE_CANDIDATES = 128

type ByteSource = Pick<Blob, 'size' | 'slice'>
type Section = { virtualAddress: number; virtualSize: number; rawOffset: number; rawSize: number }
type ResourceData = { rva: number; size: number }
type ZipExecutable = { name: string; method: number; compressedSize: number; size: number; localOffset: number }

function u16(view: DataView, offset: number) {
  return view.getUint16(offset, true)
}

function u32(view: DataView, offset: number) {
  return view.getUint32(offset, true)
}

function readDirectoryEntry(view: DataView, directoryOffset: number, id?: number) {
  const named = u16(view, directoryOffset + 12)
  const ids = u16(view, directoryOffset + 14)
  const count = named + ids
  for (let index = 0; index < count; index += 1) {
    const entry = directoryOffset + 16 + index * 8
    const entryId = u32(view, entry)
    if (id === undefined || (entryId & 0x80000000) === 0 && entryId === id) {
      return u32(view, entry + 4)
    }
  }
  return undefined
}

function resolveResourceData(view: DataView, rootOffset: number, type: number, id?: number): ResourceData | null {
  const typeEntry = readDirectoryEntry(view, rootOffset, type)
  if (typeEntry === undefined || (typeEntry & 0x80000000) === 0) return null
  const nameOffset = rootOffset + (typeEntry & 0x7fffffff)
  const nameEntry = readDirectoryEntry(view, nameOffset, id)
  if (nameEntry === undefined || (nameEntry & 0x80000000) === 0) return null
  const languageOffset = rootOffset + (nameEntry & 0x7fffffff)
  const languageEntry = readDirectoryEntry(view, languageOffset)
  if (languageEntry === undefined || (languageEntry & 0x80000000) !== 0) return null
  const dataEntry = rootOffset + languageEntry
  return { rva: u32(view, dataEntry), size: u32(view, dataEntry + 4) }
}

function sectionOffset(rva: number, sections: Section[]) {
  const section = sections.find(item => rva >= item.virtualAddress && rva < item.virtualAddress + Math.max(item.virtualSize, item.rawSize))
  return section ? section.rawOffset + rva - section.virtualAddress : null
}

async function readAt(file: ByteSource, offset: number, length: number) {
  return new Uint8Array(await file.slice(offset, offset + length).arrayBuffer())
}

function resourceData(view: DataView, data: ResourceData, sections: Section[], resourceSize: number) {
  if (data.size < 1 || data.size > MAX_RESOURCE_BYTES || data.rva < 1) return null
  const offset = sectionOffset(data.rva, sections)
  if (offset === null || offset < 0 || offset + data.size > view.byteLength || offset > resourceSize) return null
  return new Uint8Array(view.buffer, view.byteOffset + offset, data.size)
}

function png(bytes: Uint8Array) {
  return bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47
    && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a
}

function dibToImageData(bytes: Uint8Array) {
  if (bytes.length < 40) return null
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const headerSize = u32(view, 0)
  const width = view.getInt32(4, true)
  const rawHeight = view.getInt32(8, true)
  const bitCount = u16(view, 14)
  const compression = u32(view, 16)
  if (headerSize < 40 || width < 1 || rawHeight === 0 || ![1, 4, 8, 24, 32].includes(bitCount) || (compression !== 0 && !(compression === 3 && bitCount === 32))) return null
  const height = Math.abs(rawHeight) / 2
  if (!Number.isInteger(height) || height < 1 || width > 4096 || height > 4096) return null
  const paletteEntries = bitCount <= 8 ? (u32(view, 32) || (1 << bitCount)) : 0
  const paletteOffset = headerSize
  const pixelOffset = paletteOffset + paletteEntries * 4
  const xorStride = Math.ceil((width * bitCount) / 32) * 4
  const maskStride = Math.ceil(width / 32) * 4
  const maskOffset = pixelOffset + xorStride * height
  if (pixelOffset + xorStride * height + maskStride * height > bytes.length) return null
  const pixels = new Uint8ClampedArray(width * height * 4)
  const alphaPresent = bitCount === 32 && Array.from({ length: width * height }, (_, i) => bytes[pixelOffset + i * 4 + 3]).some(value => value !== 0)
  for (let y = 0; y < height; y += 1) {
    const sourceY = rawHeight > 0 ? height - 1 - y : y
    const row = pixelOffset + sourceY * xorStride
    const maskRow = maskOffset + sourceY * maskStride
    for (let x = 0; x < width; x += 1) {
      const target = (y * width + x) * 4
      let red = 0
      let green = 0
      let blue = 0
      if (bitCount === 32) {
        const source = row + x * 4
        blue = bytes[source]
        green = bytes[source + 1]
        red = bytes[source + 2]
        pixels[target + 3] = alphaPresent ? bytes[source + 3] : 255
      } else if (bitCount === 24) {
        const source = row + x * 3
        blue = bytes[source]
        green = bytes[source + 1]
        red = bytes[source + 2]
        pixels[target + 3] = 255
      } else {
        const bit = bitCount === 1 ? (bytes[row + (x >> 3)] >> (7 - (x & 7))) & 1
          : bitCount === 4 ? (bytes[row + (x >> 1)] >> (x & 1 ? 0 : 4)) & 0xf
            : bytes[row + x]
        const palette = paletteOffset + bit * 4
        if (palette + 2 >= bytes.length) return null
        blue = bytes[palette]
        green = bytes[palette + 1]
        red = bytes[palette + 2]
        pixels[target + 3] = 255
      }
      if (!alphaPresent && ((bytes[maskRow + (x >> 3)] >> (7 - (x & 7))) & 1) !== 0) pixels[target + 3] = 0
      pixels[target] = red
      pixels[target + 1] = green
      pixels[target + 2] = blue
    }
  }
  return { width, height, pixels }
}

async function encodeIcon(bytes: Uint8Array): Promise<File | null> {
  if (typeof document === 'undefined') return null
  const canvas = document.createElement('canvas')
  const context = canvas.getContext('2d')
  if (!context) return null
  if (png(bytes)) {
    const copy = new Uint8Array(bytes.byteLength)
    copy.set(bytes)
    const bitmap = typeof createImageBitmap === 'function' ? await createImageBitmap(new Blob([copy.buffer as ArrayBuffer], { type: 'image/png' })) : null
    if (!bitmap) return null
    const scale = Math.min(1, 256 / Math.max(bitmap.width, bitmap.height))
    canvas.width = Math.max(1, Math.round(bitmap.width * scale))
    canvas.height = Math.max(1, Math.round(bitmap.height * scale))
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    bitmap.close()
  } else {
    const image = dibToImageData(bytes)
    if (!image) return null
    const scale = Math.min(1, 256 / Math.max(image.width, image.height))
    canvas.width = Math.max(1, Math.round(image.width * scale))
    canvas.height = Math.max(1, Math.round(image.height * scale))
    const source = document.createElement('canvas')
    source.width = image.width
    source.height = image.height
    source.getContext('2d')?.putImageData(new ImageData(image.pixels, image.width, image.height), 0, 0)
    context.drawImage(source, 0, 0, canvas.width, canvas.height)
  }
  return new Promise(resolve => canvas.toBlob(blob => resolve(blob ? new File([blob], 'software-icon.png', { type: 'image/png' }) : null), 'image/png'))
}

/** Extracts the largest embedded Windows icon without sending the executable to the server. */
export async function extractWindowsExecutableIcon(file: File): Promise<File | null> {
  if (!/\.exe$/i.test(file.name)) return null
  return extractWindowsExecutableIconFromSource(file)
}

async function extractWindowsExecutableIconFromSource(file: ByteSource): Promise<File | null> {
  const headerBytes = await readAt(file, 0, Math.min(file.size, 128 * 1024))
  if (headerBytes.length < 64) return null
  const dos = new DataView(headerBytes.buffer, headerBytes.byteOffset, headerBytes.byteLength)
  if (u16(dos, 0) !== 0x5a4d) return null
  const peOffset = u32(dos, 0x3c)
  const coffBytes = await readAt(file, peOffset, 24)
  if (coffBytes.length < 24 || u32(new DataView(coffBytes.buffer, coffBytes.byteOffset, 4), 0) !== PE_SIGNATURE) return null
  const coff = new DataView(coffBytes.buffer, coffBytes.byteOffset, coffBytes.byteLength)
  const sectionsCount = u16(coff, 6)
  const optionalSize = u16(coff, 20)
  const optionalOffset = peOffset + 24
  const sectionTable = optionalOffset + optionalSize
  const metadataLength = sectionTable + sectionsCount * 40
  const metadata = metadataLength <= headerBytes.length ? headerBytes : await readAt(file, 0, metadataLength)
  const view = new DataView(metadata.buffer, metadata.byteOffset, metadata.byteLength)
  const magic = u16(view, optionalOffset)
  if (magic !== 0x10b && magic !== 0x20b) return null
  const directoryOffset = optionalOffset + (magic === 0x10b ? 96 : 112) + 16
  if (directoryOffset + 8 > metadata.length) return null
  const resourceRva = u32(view, directoryOffset)
  const resourceSize = u32(view, directoryOffset + 4)
  if (!resourceRva || !resourceSize || resourceSize > MAX_RESOURCE_BYTES) return null
  const sections: Section[] = []
  for (let index = 0; index < sectionsCount; index += 1) {
    const offset = sectionTable + index * 40
    sections.push({ virtualSize: u32(view, offset + 8), virtualAddress: u32(view, offset + 12), rawSize: u32(view, offset + 16), rawOffset: u32(view, offset + 20) })
  }
  const resourceOffset = sectionOffset(resourceRva, sections)
  if (resourceOffset === null || resourceOffset + resourceSize > file.size) return null
  const resourceBytes = await readAt(file, resourceOffset, resourceSize)
  const resource = new DataView(resourceBytes.buffer, resourceBytes.byteOffset, resourceBytes.byteLength)
  const group = resolveResourceData(resource, 0, RESOURCE_ICON_GROUP)
  if (!group) return null
  const groupBytes = resourceData(resource, group, sections.map(section => ({ ...section, rawOffset: section.rawOffset - resourceOffset })), resourceSize)
  if (!groupBytes || groupBytes.length < 6) return null
  const groupView = new DataView(groupBytes.buffer, groupBytes.byteOffset, groupBytes.byteLength)
  const count = u16(groupView, 4)
  let best: { id: number; area: number; bitCount: number } | undefined
  for (let index = 0; index < count; index += 1) {
    const offset = 6 + index * 14
    if (offset + 14 > groupBytes.length) break
    const width = groupBytes[offset] || 256
    const height = groupBytes[offset + 1] || 256
    const candidate = { id: u16(groupView, offset + 12), area: width * height, bitCount: u16(groupView, offset + 6) }
    if (!best || candidate.area > best.area || candidate.area === best.area && candidate.bitCount > best.bitCount) best = candidate
  }
  if (!best) return null
  const icon = resolveResourceData(resource, 0, RESOURCE_ICON, best.id)
  if (!icon) return null
  const iconBytes = resourceData(resource, icon, sections.map(section => ({ ...section, rawOffset: section.rawOffset - resourceOffset })), resourceSize)
  return iconBytes ? encodeIcon(iconBytes) : null
}

// Prefer the application binary over uninstallers/updaters, then archive-name matches
// and the largest executable. If a candidate has no icon, keep trying the rest.
function zipExecutableScore(entry: ZipExecutable, archiveName: string) {
  const name = entry.name.toLowerCase()
  const baseName = name.split('/').pop() ?? name
  const archiveBase = archiveName.toLowerCase().replace(/\.zip$/, '')
  const executableBase = baseName.replace(/\.exe$/, '')
  const helper = /(?:^|[-_.])(unins|uninstall|setup|install|installer|update|updater|crashpad|elevate|helper|rtk)(?:[-_.]|$)/i.test(baseName)
  const matchesArchive = !!archiveBase && (executableBase.includes(archiveBase) || archiveBase.includes(executableBase))
  return { helper, matchesArchive, depth: name.split('/').length - 1 }
}

async function readZipExecutables(file: File): Promise<ZipExecutable[]> {
  if (file.size < 22) return []
  const tailLength = Math.min(file.size, 22 + 0xffff)
  const tail = await readAt(file, file.size - tailLength, tailLength)
  const tailView = new DataView(tail.buffer, tail.byteOffset, tail.byteLength)
  let end = -1
  for (let offset = tail.length - 22; offset >= 0; offset -= 1) {
    if (u32(tailView, offset) === ZIP_END_OF_CENTRAL_DIRECTORY
      && offset + 22 + u16(tailView, offset + 20) === tail.length) {
      end = offset
      break
    }
  }
  if (end < 0) return []
  const disk = u16(tailView, end + 4)
  const centralDisk = u16(tailView, end + 6)
  const entriesOnDisk = u16(tailView, end + 8)
  const entryCount = u16(tailView, end + 10)
  const centralSize = u32(tailView, end + 12)
  const centralOffset = u32(tailView, end + 16)
  if (disk !== 0 || centralDisk !== 0 || entriesOnDisk !== entryCount
    || entryCount === 0xffff || centralSize === 0xffffffff || centralOffset === 0xffffffff
    || entryCount === 0 || entryCount > 100000 || centralSize > MAX_ZIP_CENTRAL_DIRECTORY_BYTES
    || centralOffset + centralSize > file.size) return []

  const central = await readAt(file, centralOffset, centralSize)
  const view = new DataView(central.buffer, central.byteOffset, central.byteLength)
  const decoder = new TextDecoder()
  const entries: ZipExecutable[] = []
  let cursor = 0
  for (let index = 0; index < entryCount; index += 1) {
    if (cursor + 46 > central.length || u32(view, cursor) !== ZIP_CENTRAL_FILE_HEADER) break
    const flags = u16(view, cursor + 8)
    const method = u16(view, cursor + 10)
    const compressedSize = u32(view, cursor + 20)
    const size = u32(view, cursor + 24)
    const nameLength = u16(view, cursor + 28)
    const extraLength = u16(view, cursor + 30)
    const commentLength = u16(view, cursor + 32)
    const entryDisk = u16(view, cursor + 34)
    const localOffset = u32(view, cursor + 42)
    const next = cursor + 46 + nameLength + extraLength + commentLength
    if (next > central.length) break
    const name = decoder.decode(central.subarray(cursor + 46, cursor + 46 + nameLength))
    if (entryDisk === 0 && (flags & 0x01) === 0 && /\.exe$/i.test(name)
      && (method === ZIP_STORED || method === ZIP_DEFLATED)
      && size > 0 && size <= MAX_ZIP_EXE_BYTES && compressedSize > 0) {
      entries.push({ name, method, compressedSize, size, localOffset })
      if (entries.length >= MAX_ZIP_EXE_CANDIDATES) break
    }
    cursor = next
  }

  const scored = entries.map(entry => ({ entry, score: zipExecutableScore(entry, file.name) }))
  scored.sort((left, right) => {
    if (left.score.helper !== right.score.helper) return left.score.helper ? 1 : -1
    if (left.score.matchesArchive !== right.score.matchesArchive) return left.score.matchesArchive ? -1 : 1
    if (left.entry.size !== right.entry.size) return right.entry.size - left.entry.size
    return left.score.depth - right.score.depth
  })
  return scored.map(row => row.entry)
}

async function openZipExecutable(file: File, entry: ZipExecutable): Promise<ByteSource | null> {
  const header = await readAt(file, entry.localOffset, 30)
  if (header.length < 30) return null
  const view = new DataView(header.buffer, header.byteOffset, header.byteLength)
  if (u32(view, 0) !== ZIP_LOCAL_FILE_HEADER) return null
  const nameLength = u16(view, 26)
  const extraLength = u16(view, 28)
  const dataOffset = entry.localOffset + 30 + nameLength + extraLength
  if (dataOffset + entry.compressedSize > file.size) return null
  if (entry.method === ZIP_STORED) {
    if (entry.compressedSize !== entry.size) return null
    return {
      size: entry.size,
      slice: (start = 0, end = entry.size) => file.slice(dataOffset + start, dataOffset + end),
    }
  }
  if (entry.method === ZIP_DEFLATED) {
    if (entry.size > MAX_ZIP_INFLATED_EXE_BYTES || typeof DecompressionStream === 'undefined') return null
    const stream = file.slice(dataOffset, dataOffset + entry.compressedSize).stream()
      .pipeThrough(new DecompressionStream('deflate-raw'))
    const inflated = await new Response(stream).blob()
    return inflated.size === entry.size ? inflated : null
  }
  return null
}

async function extractWindowsZipIcon(file: File): Promise<File | null> {
  for (const entry of await readZipExecutables(file)) {
    const source = await openZipExecutable(file, entry)
    if (!source) continue
    const icon = await extractWindowsExecutableIconFromSource(source)
    if (icon) return icon
  }
  return null
}

/** Extracts an icon from a Windows EXE or from the main EXE inside a ZIP portable package. */
export async function extractWindowsSoftwareIcon(file: File): Promise<File | null> {
  if (/\.exe$/i.test(file.name)) return extractWindowsExecutableIcon(file)
  if (/\.zip$/i.test(file.name)) return extractWindowsZipIcon(file)
  return null
}
