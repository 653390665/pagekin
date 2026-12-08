import { Buffer } from 'node:buffer'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'

type IpcHandler = (...args: unknown[]) => Promise<unknown>

const mocks = vi.hoisted(() => ({
  handlers: new Map<string, IpcHandler>(),
  showOpenDialog: vi.fn(),
}))

vi.mock('../../i18n', () => ({
  mainText: (_locale: unknown, zhCNText: string) => zhCNText,
}))
vi.mock('../../utils/remembered-dialog', () => ({
  showOpenDialogInLastDirectory: mocks.showOpenDialog,
}))
vi.mock('electron', () => ({
  app: { getLocale: () => 'zh-CN' },
  dialog: { showOpenDialog: mocks.showOpenDialog },
  ipcMain: {
    handle: vi.fn((channel: string, handler: IpcHandler) => {
      mocks.handlers.set(channel, handler)
    }),
  },
}))

import { registerImportController } from '../import-controller'
import { ExternalFileGrantService } from '../../services/external-file-grant-service'
import { ImportInspectionStore } from '../../services/import-inspection-store'
import type { WindowsSafeFileSystem } from '../../security/windows-safe-file-system'
import { storedZip } from '../../services/__tests__/epub-test-fixture'

function handler(channel: string): IpcHandler {
  const registered = mocks.handlers.get(channel)
  if (!registered) throw new Error(`Missing IPC handler: ${channel}`)
  return registered
}

const senderEvent = { sender: { id: 31, once: vi.fn() } }
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pagekin-phase0-import-'))

describe('Phase 0 import chapter split and numbering fixes (F6, F7, F8)', () => {
  let grants: ExternalFileGrantService
  let inspections: ImportInspectionStore

  beforeEach(() => {
    mocks.handlers.clear()
    mocks.showOpenDialog.mockReset()
    grants = new ExternalFileGrantService({ newGrantId: () => 'g-1' })
    inspections = new ImportInspectionStore()
  })

  afterAll(() => {
    fs.rmSync(tempDir, { recursive: true, force: true })
  })

  it('ignores metadata/preface lines before first heading and parses Chinese numerals including 一零一 & 百', async () => {
    const filePath = path.join(tempDir, 'test.txt')
    fs.writeFileSync(filePath, 'placeholder', 'utf8')
    mocks.showOpenDialog.mockResolvedValue({ canceled: false, filePaths: [filePath] })

    const novel = [
      '书名：《星海奇航》',
      '作者：测试作者',
      '',
      '第一章 启程',
      '第一段正文内容',
      '',
      '第百零一章 归航',
      '第一百零一段正文',
      '',
      '第二零八章 星门',
      '第二百零八段正文',
      '',
      '第十回 重逢',
      '第十回正文内容',
    ].join('\n')

    const fileSystem = {
      readText: vi.fn(async () => novel),
      readBytes: vi.fn(),
    } as unknown as WindowsSafeFileSystem

    registerImportController(
      fileSystem,
      p => ({ canonicalLocation: p }),
      {},
      grants,
      inspections,
      Buffer.alloc(32, 7),
    )

    const result = await handler('dialog:select-novel-files')(
      senderEvent,
      'author-manuscript',
    ) as { success: boolean; inspection?: { preview: Array<{ number: number; title: string }> } }

    expect(result.success).toBe(true)
    expect(result.inspection?.preview.map(item => [item.number, item.title])).toEqual([
      [1, '启程'],
      [101, '归航'],
      [208, '星门'],
      [10, '重逢'],
    ])
  })

  it('assigns non-colliding chapter numbers when EPUB mixes unheaded and headed entries', async () => {
    const filePath = path.join(tempDir, 'mixed.epub')
    fs.writeFileSync(filePath, 'placeholder', 'utf8')
    mocks.showOpenDialog.mockResolvedValue({ canceled: false, filePaths: [filePath] })

    const epubBuffer = storedZip({
      mimetype: 'application/epub+zip',
      'META-INF/container.xml': '<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>',
      'OEBPS/content.opf': '<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="2.0"><manifest><item id="c1" href="c1.xhtml" media-type="application/xhtml+xml"/><item id="c2" href="c2.xhtml" media-type="application/xhtml+xml"/><item id="c3" href="c3.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="c1"/><itemref idref="c2"/><itemref idref="c3"/></spine></package>',
      'OEBPS/c1.xhtml': '<html><body><p>楔子介绍，没有章节号标题行。</p></body></html>',
      'OEBPS/c2.xhtml': '<html><body><p>第1章 真实首章</p><p>第一章正文内容</p></body></html>',
      'OEBPS/c3.xhtml': '<html><body><p>第二部分无编号标题的正文</p></body></html>',
    })

    const fileSystem = {
      readBytes: vi.fn(async () => epubBuffer),
      readText: vi.fn(),
    } as unknown as WindowsSafeFileSystem

    registerImportController(
      fileSystem,
      p => ({ canonicalLocation: p }),
      {},
      grants,
      inspections,
      Buffer.alloc(32, 7),
    )

    const result = await handler('dialog:select-novel-files')(
      senderEvent,
      'author-manuscript',
    ) as { success: boolean; error?: string; inspection?: { preview: Array<{ number: number; title: string }> } }

    expect(result.success).toBe(true)
    const numbers = result.inspection?.preview.map(item => item.number) ?? []
    expect(new Set(numbers).size).toBe(3)
    expect(numbers).toEqual([1, 2, 3])
  })
})
