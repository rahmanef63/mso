import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isLinuxInstallerName, linuxInstallersIn, main } from './check-desktop-bundle.mjs'

const script = fileURLToPath(new URL('./check-desktop-bundle.mjs', import.meta.url))

async function withScratch(fn) {
  const root = await mkdtemp(join(tmpdir(), 'mso-desktop-bundle-'))
  try {
    return await fn(root)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}

function runCli(args) {
  return new Promise((resolve) => {
    execFile(process.execPath, [script, ...args], { encoding: 'utf8' }, (error, stdout, stderr) => {
      resolve({ code: error ? (typeof error.code === 'number' ? error.code : 1) : 0, stdout, stderr })
    })
  })
}

describe('linux desktop installer names', () => {
  it('accepts only a .deb or .AppImage file name', () => {
    assert.equal(isLinuxInstallerName('mso_0.1.0_amd64.deb'), true)
    assert.equal(isLinuxInstallerName('mso_0.1.0_amd64.AppImage'), true)
    assert.equal(isLinuxInstallerName('mso-desktop-tauri.deb'), true)
    assert.equal(isLinuxInstallerName('mso-desktop-tauri'), false)
    assert.equal(isLinuxInstallerName('mso-desktop-tauri.debug'), false)
    assert.equal(isLinuxInstallerName('.deb'), false)
    assert.equal(isLinuxInstallerName('.AppImage'), false)
    assert.equal(isLinuxInstallerName('notes.DEB'), false)
    assert.equal(isLinuxInstallerName('notes.appimage'), false)
    assert.equal(isLinuxInstallerName('mso.deb.txt'), false)
  })
})

describe('check-desktop-bundle', () => {
  it('accepts a .deb or .AppImage in a temp directory', async () => {
    await withScratch(async (root) => {
      await writeFile(join(root, 'mso_0.1.0_amd64.deb'), 'fake-deb', { mode: 0o600 })
      await writeFile(join(root, 'mso-desktop-tauri'), 'debug-binary', { mode: 0o700 })
      assert.deepEqual(await linuxInstallersIn(root), ['mso_0.1.0_amd64.deb'])
      const debCli = await runCli([root])
      assert.equal(debCli.code, 0)
      assert.match(debCli.stdout, /Linux installer artifact: mso_0\.1\.0_amd64\.deb/)
      assert.equal(debCli.stderr, '')

      const appRoot = await mkdtemp(join(tmpdir(), 'mso-desktop-bundle-'))
      try {
        await writeFile(join(appRoot, 'MSO_0.1.0_amd64.AppImage'), 'fake-appimage', { mode: 0o700 })
        assert.deepEqual(await linuxInstallersIn(appRoot), ['MSO_0.1.0_amd64.AppImage'])
        const appCli = await runCli([appRoot])
        assert.equal(appCli.code, 0)
        assert.match(appCli.stdout, /MSO_0\.1\.0_amd64\.AppImage/)
      } finally {
        await rm(appRoot, { recursive: true, force: true })
      }
    })
  })

  it('rejects an unsuffixed mso-desktop-tauri debug binary', async () => {
    await withScratch(async (root) => {
      const debugDir = join(root, 'debug')
      await mkdir(debugDir, { mode: 0o700 })
      await writeFile(join(debugDir, 'mso-desktop-tauri'), 'debug-binary', { mode: 0o700 })
      await writeFile(join(debugDir, 'notes.txt'), 'not a bundle', { mode: 0o600 })
      await assert.rejects(
        linuxInstallersIn(debugDir),
        /Rejected mso-desktop-tauri\. A debug binary is not a Linux installer bundle\./,
      )
      const cli = await runCli([debugDir])
      assert.equal(cli.code, 1)
      assert.match(cli.stderr, /mso-desktop-tauri/)
      assert.doesNotMatch(`${cli.stdout}${cli.stderr}`, /\u2014/)
      await assert.rejects(
        linuxInstallersIn(root),
        /Rejected mso-desktop-tauri\. A debug binary is not a Linux installer bundle\./,
      )
    })
  })

  it('accepts a Tauri bundle tree one directory down', async () => {
    await withScratch(async (root) => {
      const debDir = join(root, 'deb')
      const appDir = join(root, 'appimage')
      await mkdir(debDir, { mode: 0o700 })
      await mkdir(appDir, { mode: 0o700 })
      await mkdir(join(appDir, 'MSO.AppDir'), { mode: 0o700 })
      await writeFile(join(debDir, 'MSO_0.1.0_amd64.deb'), 'fake-deb', { mode: 0o600 })
      await writeFile(join(appDir, 'MSO_0.1.0_amd64.AppImage'), 'fake-appimage', { mode: 0o700 })
      await writeFile(join(appDir, 'MSO.AppDir', 'mso-desktop-tauri'), 'unpacked', { mode: 0o700 })
      assert.deepEqual(await linuxInstallersIn(root), [
        'MSO_0.1.0_amd64.AppImage',
        'MSO_0.1.0_amd64.deb',
      ])
    })
  })

  it('rejects empty names, symlinks, and directories that only look like installers', async () => {
    await withScratch(async (root) => {
      await assert.rejects(linuxInstallersIn(root), /No Linux installer artifact found/)
      await mkdir(join(root, 'fake.deb'), { mode: 0o700 })
      await symlink(join(root, 'fake.deb'), join(root, 'linked.AppImage'))
      await writeFile(join(root, 'plain.txt'), 'not-an-installer', { mode: 0o600 })
      await assert.rejects(linuxInstallersIn(root), /No Linux installer artifact found/)
      await assert.rejects(linuxInstallersIn(join(root, 'fake.deb')), /No Linux installer artifact found/)
      await assert.rejects(linuxInstallersIn(join(root, 'missing')), /missing or not readable/)
      await assert.rejects(linuxInstallersIn(join(root, 'plain.txt')), /not a directory/)
      const linkDir = join(root, 'linked-dir')
      await symlink(root, linkDir)
      await assert.rejects(linuxInstallersIn(linkDir), /not a directory/)
    })
  })

  it('requires exactly one directory argument', async () => {
    await assert.rejects(main([]), /Usage: node scripts\/check-desktop-bundle\.mjs <directory>/)
    await assert.rejects(main(['one', 'two']), /Usage: node scripts\/check-desktop-bundle\.mjs <directory>/)
    await assert.rejects(main(['   ']), /requires one directory/)
    const cli = await runCli([])
    assert.equal(cli.code, 1)
    assert.match(cli.stderr, /Usage: node scripts\/check-desktop-bundle\.mjs <directory>/)
    assert.doesNotMatch(cli.stderr, /\u2014/)
  })
})
