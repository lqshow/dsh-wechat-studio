import React from 'react'
import { Landscape } from './landscape.jsx'
import { Orbit } from './orbit.jsx'

// 篇名只作刊头题签，模块标题由页面本身提供。
const sections = {
  备稿: '采撷篇', 稿面: '笔墨篇', 图库: '图鉴篇', 排期: '刊行篇', 复盘: '观澜篇', 技能: '器用篇',
}
const repeat = (n, draw) => Array.from({ length: n }, (_, i) => draw(i))
const ink = 'currentColor'
const paper = 'var(--bg)'
const tint = 'var(--accent)'

function Leaf({ x, y, angle, size }) {
  return <g transform={`translate(${x} ${y}) rotate(${angle}) scale(${size})`}>
    <path fill={paper} d="M0 0Q-13-16 0-39Q13-17 0 0Z"/>
    <path d="M0 0V-36"/>
    {repeat(9, i => <path key={i} transform={`translate(0 ${-5-i*3})`} strokeWidth=".65"
      d={`M0 0l${-5*Math.sin((i+1)*.31)} -6M0 1l${5*Math.sin((i+1)*.31)} -6`}/>)}
  </g>
}

function Etching({ title, hatch }) {
  switch (title) {
    case '备稿':
      return <g>
        <path d="M43 84Q65 57 94 23M60 63Q51 52 50 33M75 45Q92 48 109 39M48 77Q90 68 105 57"/>
        {[[52,46,-33,.95],[60,62,-72,1.07],[70,53,-6,1.13],[86,33,36,.91],
          [83,45,107,.74],[100,43,57,1.03],[75,69,102,1.16],[98,61,61,.72]].map(([x,y,angle,size]) =>
          <Leaf key={x} {...{x,y,angle,size}}/>)}
      </g>
    case '稿面':
      return <g>
        <path fill={ink} d="M9 74L24 36H133L151 74L85 82H72Z"/>
        {repeat(4, i => <path key={i} transform={`translate(0 ${-i*2.3})`} fill={paper}
          d="M14 71L27 39Q56 34 79 48Q97 35 132 39L146 71Q106 67 79 80Q48 67 14 71Z"/>)}
        <path d="M79 42V73M24 61L33 36M138 61L126 35"/>
        {repeat(7, i => <path key={i} transform={`translate(0 ${i*3.35})`} strokeWidth=".73"
          d={`M${39-i} 36Q56 35 72 42M86 42Q101 35 ${118+i} 36`}/>)}
        <path fill={tint} stroke="none" d="M45 63L54 64L50 83L46 78L40 81Z"/>
        <g transform="translate(94 56) rotate(39)">
          <path fill={ink} d="M-5-18L-4-65Q0-70 4-65L5-18Z"/>
          <path stroke={paper} d="M-2-22V-62M-4-26H4M-4-29H4"/>
          <path fill={paper} d="M-5-18H5L6-12L0 0L-6-12Z"/>
          <path d="M0 0V-11"/><circle cy="-11" r="1.35" fill={ink}/>
        </g>
      </g>
    case '图库':
      return <g>
        <path fill={paper} d="M27 30H58L66 18H99L107 30H135V78H27Z"/>
        <path d="M28 40H134M28 71H134M33 30V24H51V30M112 30V21H128V30M71 23H94" />
        <path fill={hatch} d="M28 42H134V69H28Z"/>
        {repeat(5,i => <circle key={i} cx="82" cy="54" r={[30,27,23,20,15][i]} fill={i===4?ink:paper}/>)}
        {repeat(36,i => <path key={i} transform={`rotate(${10*i} 82 54)`} d="M82 28v2"/>)}
        <path stroke={paper} d="M72 54A10 10 0 0 1 82 44M90 57L86 62"/>
        <circle cx="77" cy="49" r="2" fill={paper}/><circle cx="43" cy="48" r="5" fill={tint} stroke={paper}/>
      </g>
    case '排期':
      return <g>
        <path fill={hatch} d="M49 24H123L141 77H65Z"/>
        <path fill={paper} d="M43 23H123L110 80H26Z"/>
        <path d="M39 36H120M30 76H110M28 81H112L124 29"/>
        {repeat(6,i => <path key={i} transform={`translate(${52+i*12} 0)`} d="M0 29C-8 26 2 8 4 22" strokeWidth="2"/>)}
        {repeat(28,i => {
          const y=Math.floor(i/7), x=i%7
          return <path key={i} transform={`translate(${45+x*10-y*2} ${42+y*8})`} fill={i===11?tint:hatch}
            stroke={i===11?tint:ink} strokeWidth=".6" d="M0 0h5l-1 4h-5Z"/>
        })}
        <circle cx="85" cy="52" r="5.25" stroke={tint}/>
      </g>
    case '复盘':
      return <g>
        <path fill={paper} d="M22 40L101 26L114 67L36 82Z"/>
        {repeat(7,i => <path key={i} transform={`translate(0 ${i*4})`} d="M36 44l58-10" strokeWidth=".75"/>)}
        <path d="M99 59L133 81" strokeWidth="10"/><path d="M99 57L133 79" stroke={paper}/>
        <circle cx="80" cy="43" r="30" fill={hatch}/><circle cx="80" cy="43" r="26" fill={paper}/>
        {repeat(5,i => <path key={i} transform={`translate(${64+i*8} 59)`} d={`M0 0v-${[9,17,13,23,30][i]}`}
          stroke={i===4?tint:ink} strokeWidth="4"/>)}
        <path d="M60 43L71 34L80 38L94 24" stroke={tint} strokeWidth="1.8"/>
      </g>
    case '技能':
      return <g>
        {repeat(4,i => <g key={i} transform={`translate(${[26,35,23,39][i]} ${76-i*15})`}>
          <path fill={paper} d="M95 0H6A7 7 0 0 1 6-14H95Q90-7 95 0Z"/>
          <path d="M92-11H45M92-8H46M92-5H45M93-3H44" strokeWidth=".7"/>
          <path d="M43 0H6A7 7 0 0 1 6-14H43Z" fill={i===2?tint:hatch}/>
          <path d="M6-12V-2M10-12V-2M36-12V-2" stroke={paper} strokeWidth="1.8"/>
        </g>)}
        <path d="M97 65V84L102 79L107 84V65Z" fill={tint} stroke="none"/>
      </g>
  }
}

const PrintPlate = React.memo(function PrintPlate({ title }) {
  const id = 'hatch' + React.useId().replace(/:/g, '')
  if (!sections[title]) return null
  return <>
    <svg className="ws-print-plate" viewBox="0 0 160 92" fill="none" stroke="currentColor"
      strokeWidth="1.3" strokeLinejoin="round" strokeLinecap="round" aria-hidden="true" focusable="false">
      <defs>
        <pattern id={id} width="3" height="3" patternUnits="userSpaceOnUse" patternTransform="rotate(32)">
          <rect width="3" height="3" fill={paper} stroke="none"/><path d="M1 0v3" strokeWidth="1"/>
        </pattern>
      </defs>
      <circle cx="105" cy="38" r="32" stroke="none" fill={tint} opacity=".16"/>
      <path d="M14 80H145M31 84H81M87 84H119" opacity=".5" strokeWidth=".7"/>
      <Etching title={title} hatch={`url(#${id})`}/>
    </svg>
    <span className="ws-print-folio" aria-hidden="true">{sections[title]}</span>
  </>
})

// 简约使用同一组折叠、旋转与留白关系，在小尺寸下也能区分模块。
const FoldMark = React.memo(function FoldMark({ title }) {
  if (!sections[title]) return null
  return <svg className="ws-fold-mark" viewBox="0 0 64 64" fill="currentColor" aria-hidden="true" focusable="false">
    {title === '备稿' && repeat(5,i => <path key={i} opacity={.22+i*.19}
      transform={`rotate(${i*18} 12 52)`} d="M10 51V8Q27 8 27 25Q27 42 10 51Z"/>)}
    {title === '稿面' && repeat(3,i => <path key={i} transform={`translate(${i*7} ${i*6})`}
      opacity={.24+i*.38} d="M6 4H40V25H23V42H6ZM26 28H39L26 41Z" fillRule="evenodd"/>)}
    {title === '图库' && repeat(6,i => <path key={i} transform={`rotate(${60*i} 32 32)`}
      opacity={.28+i*.14} d="M7 19A28 28 0 0 1 31 4L43 24H21Z"/>)}
    {title === '排期' && repeat(7,i => <rect key={i} x={6+i*7.7} y={i===3?7:15}
      width="5.6" height={i===3?50:34} rx="2.8" opacity={1-Math.abs(i-3)*.24}/>)}
    {title === '复盘' && repeat(4,i => <path key={i} opacity={.28+i*.24}
      transform={`translate(${i*13} ${-i*10})`} d={`M7 ${54+i*10}V41L18 34V${54+i*10}Z`}/>)}
    {title === '技能' && repeat(8,i => <rect key={i} transform={`rotate(${i*45} 32 32)`}
      x="27" y="4" width="10" height="24" rx="5" opacity={.26+i*.1}/>)}
  </svg>
})

export const mastheadArt = Object.freeze({
  editorial: PrintPlate, classic: FoldMark, landscape: Landscape, orbit: Orbit,
})
