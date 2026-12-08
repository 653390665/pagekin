import { describe, expect, it } from 'vitest'
import { DocxExtractionError, extractDocxText } from '../docx-extraction-service'
import { storedZip } from './epub-test-fixture'

describe('docx text extraction service', () => {
  it('extracts headings (via styles and outlineLvl), lists, body paragraphs, entities and Markdown tables while omitting deleted runs', async () => {
    const stylesXml = `<?xml version="1.0" encoding="UTF-8"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:style w:type="paragraph" w:styleId="a3">
    <w:name w:val="heading 1"/>
  </w:style>
</w:styles>`
    const documentXml = `<?xml version="1.0" encoding="UTF-8"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    <w:p>
      <w:pPr><w:pStyle w:val="a3"/></w:pPr>
      <w:r><w:t>左道指南·世界观</w:t></w:r>
    </w:p>
    <w:p>
      <w:pPr><w:outlineLvl w:val="1"/></w:pPr>
      <w:r><w:t>核心机制 &amp; 边界</w:t></w:r>
    </w:p>
    <w:p>
      <w:r><w:t>第一段正文，</w:t></w:r>
      <w:del><w:r><w:delText>不应出现的修订删除文字</w:delText></w:r></w:del>
      <w:r><w:t>因果天平生效。</w:t></w:r>
    </w:p>
    <w:p>
      <w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr>
      <w:r><w:t>条目一：不可违背等价原则</w:t></w:r>
    </w:p>
    <w:tbl>
      <w:tr>
        <w:tc><w:p><w:r><w:t>角色</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>定位</w:t></w:r></w:p></w:tc>
      </w:tr>
      <w:tr>
        <w:tc><w:p><w:r><w:t>左妄</w:t></w:r></w:p></w:tc>
        <w:tc><w:p><w:r><w:t>事务所主任</w:t></w:r></w:p></w:tc>
      </w:tr>
    </w:tbl>
  </w:body>
</w:document>`

    const archive = storedZip({
      'word/styles.xml': stylesXml,
      'word/document.xml': documentXml,
    })

    const text = await extractDocxText(archive)
    expect(text).toBe([
      '# 左道指南·世界观',
      '',
      '## 核心机制 & 边界',
      '',
      '第一段正文，因果天平生效。',
      '',
      '- 条目一：不可违背等价原则',
      '',
      '| 角色 | 定位 |',
      '| --- | --- |',
      '| 左妄 | 事务所主任 |',
    ].join('\n'))
  })

  it('rejects non-ZIP / legacy binary files with DOCX_INVALID_ARCHIVE and enforces expansion limits', async () => {
    await expect(extractDocxText(Buffer.from('not-a-docx-binary'))).rejects.toMatchObject({
      code: 'DOCX_INVALID_ARCHIVE',
    })
    const invalidNoDoc = storedZip({ 'README.txt': 'missing document xml' })
    await expect(extractDocxText(invalidNoDoc)).rejects.toBeInstanceOf(DocxExtractionError)

    const oversized = storedZip({
      'word/document.xml': `<w:document><w:body><w:p><w:r><w:t>${'字'.repeat(1024)}</w:t></w:r></w:p></w:body></w:document>`,
    })
    await expect(extractDocxText(oversized, { maxExtractedBytes: 256 })).rejects.toMatchObject({
      code: 'DOCX_EXPANSION_LIMIT',
    })
  })
})
