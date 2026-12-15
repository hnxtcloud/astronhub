import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, relative } from 'node:path'
import { CliError } from '../shared/errors'
import { EXIT } from '../shared/constants'

const paths: Record<string, { skills: string; instructions: string }> = {
  codex: { skills: '.agents/skills', instructions: 'AGENTS.md' },
  'claude-code': { skills: '.claude/skills', instructions: 'CLAUDE.md' },
  generic: { skills: '.agents/skills', instructions: 'AGENTS.md' }
}

function instructionsBlock(id: string, heading: string, pointer: string, cliName: string): string {
  return `<!-- ${id} -->\n## ${heading}\n\nWhen installing project dependencies or finding, installing, removing or updating Agent Skills,\nread \`${pointer}\` and use ${cliName}.\n<!-- /${id} -->\n`
}

export async function initializeAgent(agent = 'generic', cwd = process.cwd()) {
  const target = paths[agent]
  if (!target) throw new CliError('init supports codex, claude-code and generic', EXIT.usage)
  let skill: string
  try { skill = await readFile(new URL('../skills/xthub/SKILL.md', import.meta.url), 'utf8') } catch {
    skill = await readFile(new URL('../../astronhub/skills/xthub/SKILL.md', import.meta.url), 'utf8')
  }
  const skillDir = join(cwd, target.skills, 'xthub')
  const skillPath = join(skillDir, 'SKILL.md')
  let currentSkill: string | undefined
  try { currentSkill = await readFile(skillPath, 'utf8') } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  }
  if (currentSkill !== undefined && currentSkill !== skill) {
    throw new CliError('An existing xthub skill differs; preserve or move it before init', EXIT.filesystem)
  }
  const instructionsPath = join(cwd, target.instructions)
  let current = ''
  try { current = await readFile(instructionsPath, 'utf8') } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  }
  const block = instructionsBlock('xthub-cli', 'xthub', `${target.skills}/xthub/SKILL.md`, 'xthub-cli')
  const hasBlock = current.includes('<!-- xthub-cli -->')
  if (hasBlock && !current.includes(block) && !current.includes(block.replaceAll('\n', '\r\n'))) {
    throw new CliError('Existing xthub instructions differ; update the managed block manually', EXIT.filesystem)
  }
  let updated = current
  if (current.includes('<!-- astronhub-cli -->')) {
    const legacy = instructionsBlock('astronhub-cli', 'AstronHub', `${target.skills}/astronhub/SKILL.md`, 'AstronHub CLI')
    const legacyBlock = current.includes(legacy) ? legacy : legacy.replaceAll('\n', '\r\n')
    if (!current.includes(legacyBlock)) {
      throw new CliError('Existing AstronHub instructions differ; update the managed block manually', EXIT.filesystem)
    }
    const replacement = legacyBlock === legacy ? block : block.replaceAll('\n', '\r\n')
    updated = current.replace(legacyBlock, () => hasBlock ? '' : replacement)
  } else if (!hasBlock) {
    updated = `${current}${current && !current.endsWith('\n') ? '\n' : ''}\n${block}`
  }
  await mkdir(skillDir, { recursive: true })
  if (currentSkill === undefined) await writeFile(skillPath, skill, { flag: 'wx' })
  if (updated !== current) await writeFile(instructionsPath, updated)
  return { ok: true, agent, files: [relative(cwd, skillPath), target.instructions], reloadAgent: true }
}
