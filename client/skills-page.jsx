import React from 'react'
import { CustomCoverStyleCard } from './custom-cover-style.jsx'
import { CustomInlineStyleCard } from './custom-inline-style.jsx'
import { builtinSummary, SKILL_INFO, skillsOverview } from './skills-model.js'
import { copyText, loadCoverStyles, loadInlineStyles, loadSkills, loadStyleProfile, useStudio } from './state.js'
import { WritingStyleCard } from './writing-style.jsx'

export function SkillsView() {
  const skills = useStudio(s => s.skills)
  const style = useStudio(s => s.style)
  const coverStyles = useStudio(s => s.coverStyles)
  const inlineStyles = useStudio(s => s.inlineStyles)
  React.useEffect(() => {
    void loadSkills()
    void loadStyleProfile()
    void loadCoverStyles()
    void loadInlineStyles()
  }, [])
  const overview = style ? skillsOverview({ style, coverStyles, inlineStyles }) : null
  return (
    <main className="ws-page">
      <div className="ws-sk">
        <header className="ws-sk-top">
          <span className="ws-sk-wordmark">技能</span>
        </header>
        <section className="ws-sk-summary" aria-label="概况">
          {overview
            ? <h1 className="ws-sk-headline">{overview.lead}<br /><span>{overview.rest}</span></h1>
            : <span className="ws-shimmer">正在读取…</span>}
        </section>
        <section className="ws-sk-section" aria-label="你的风格">
          <div className="ws-sk-head">
            <h2>你的风格</h2>
            <span className="ws-sk-head-hint">写稿、做图时自动带上</span>
          </div>
          <WritingStyleCard />
          <CustomCoverStyleCard />
          <CustomInlineStyleCard />
        </section>
        <BuiltinSkills skills={skills} />
      </div>
    </main>
  )
}

function BuiltinSkills({ skills }) {
  const [open, setOpen] = React.useState(false)
  const listId = React.useId()
  const ready = !!(skills && !skills.error)
  const summary = ready ? builtinSummary(skills.skills) : null
  const expanded = ready && open
  return (
    <section className="ws-sk-builtin" aria-label="内置技能">
      <button
        type="button"
        className="ws-sk-fold"
        aria-expanded={expanded}
        aria-controls={expanded ? listId : undefined}
        disabled={!ready}
        onClick={() => setOpen(v => !v)}
      >
        <svg className="ws-sk-caret" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m9 6 6 6-6 6" /></svg>
        {!skills ? <span>内置技能 · 正在读取…</span>
          : skills.error ? <span className="is-bad">内置技能 · 读取失败：{skills.error}</span>
            : <span><b>{summary.total} 项内置技能</b> · {summary.text}{summary.missing ? <span className="is-bad">{summary.text ? '，' : ''}{summary.missing} 项缺失</span> : null}</span>}
      </button>
      {expanded ? (
        <div id={listId}>
          <ul className="ws-sk-list">
            {skills.skills.map(item => (
              <li className="ws-sk-skill" key={item.name}>
                <span className="ws-sk-skill-name">{SKILL_INFO[item.name]?.name ?? item.name}</span>
                <span className="ws-sk-skill-use">{SKILL_INFO[item.name]?.use}</span>
                {item.source === 'user' ? <span className="ws-sk-skill-user">你的版本</span>
                  : item.source === 'missing' ? <span className="ws-sk-skill-missing">缺失</span>
                    : <code className="ws-sk-skill-path">{item.displayPath ?? `${item.name}.md`}</code>}
              </li>
            ))}
          </ul>
          <p className="ws-sk-foot">
            <span>想换成你自己的版本：把同名文件放进</span>
            <code>{skills.dir}</code>
            <button type="button" className="ws-sk-text-btn" onClick={() => void copyText(skills.dir, '已复制路径')}>复制路径</button>
          </p>
        </div>
      ) : null}
    </section>
  )
}
