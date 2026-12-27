export type ResumeDocumentParagraph = {
  text: string
  kind: 'name' | 'heading' | 'body' | 'blank'
}

const SECTION_HEADING = /^(?:个人信息|基本信息|联系方式|个人简介|个人优势|个人总结|求职意向|求职目标|教育经历|教育背景|工作经历|工作经验|实习经历|项目经历|项目经验|项目介绍|专业技能|技术技能|技术能力|技能清单|技能特长|专业能力|相关技能|荣誉奖项|获奖经历|证书|资格证书|自我评价|其他信息|summary|profile|contact|education|experience|work experience|employment|projects|skills|technical skills|certifications|awards|publications|languages|interests)[:：]?$/i

/** Use the same text for persistence, preview and PDF output; never trim individual lines. */
export function normalizeResumeDocumentText(rawText: string): string {
  const normalized = rawText.replace(/\r\n?|\u2028|\u2029/g, '\n')
  return Array.from(normalized).filter(character => {
    const code = character.codePointAt(0)!
    return code === 0x9 || code === 0xa || (code >= 0x20 && code <= 0xd7ff)
      || (code >= 0xe000 && code <= 0xfffd) || (code >= 0x10000 && code <= 0x10ffff)
  }).join('')
}

function isName(text: string): boolean {
  if (/^(?:姓名\s*[:：]\s*)[\p{L}·・ .'-]{2,40}$/u.test(text)) return true
  if (/(?:简历|求职|开发|工程|设计|经理|技术|工作|应聘|毕业|实习|resume|curriculum|developer|engineer|designer|manager)/i.test(text)) return false
  return /^[\p{Script=Han}]{2,4}(?:[·・][\p{Script=Han}]{1,4})?$/u.test(text)
    || /^[A-Z][a-z]+(?:[-'][A-Z]?[a-z]+)?(?: [A-Z][a-z]+(?:[-'][A-Z]?[a-z]+)?){1,2}$/.test(text)
}

export function resumeDocumentParagraphs(rawText: string): ResumeDocumentParagraph[] {
  return normalizeResumeDocumentText(rawText).split('\n').map((text, index) => {
    const label = text.trim()
    if (!label) return { text, kind: 'blank' }
    if (SECTION_HEADING.test(label) || /^#{1,3}\s+\S.{0,29}$/.test(label)) return { text, kind: 'heading' }
    if (index === 0 && isName(label)) return { text, kind: 'name' }
    return { text, kind: 'body' }
  })
}
