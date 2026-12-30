import {fail, hidden} from './network.js'

export function clean(value, size = 150) {
  return String(value ?? '').replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, ' ').trim().slice(0,size)
}
function decode(s = '') {
  const codes = {amp:'&', quot:'"', apos:"'", lt:'<', gt:'>', nbsp:' '}
  return clean(s.replace(/<[^>]*>/g, '').replace(/&(amp|quot|apos|lt|gt|nbsp|#\d+|#x[\da-f]+);/gi, (_,code) => {
    if (code[0] !== '#') return codes[code.toLowerCase()]
    const n = Number(code.slice(1).replace(/^x/i,'0x'))
    return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : ''
  }))
}
export function profilePage(html,steamid) {
  const data = html.match(/\bg_rgProfileData\s*=\s*(\{[^\n]*?\})\s*;/)?.[1]
  let user
  try { user = JSON.parse(data) } catch { return null }
  if (user?.steamid !== steamid || !user.personaname) return null
  return {steamid,nickname:clean(user.personaname),profile_url:'https://steamcommunity.com/profiles/'+steamid,
    visibility:html.includes('profile_private_info') ? 'private' : null}
}

export function profile(xml, steamid) {
  const tag = t => {
    const v = xml.match(new RegExp('<'+t+'>([\\s\\S]*?)</'+t+'>'))?.[1]?.trim() || ''
    return v.startsWith('<![CDATA[') ? clean(v.slice(9,-3)) : decode(v)
  }
  if (tag('steamID64') !== steamid) fail('NO_PROFILE', '未找到对应的 Steam 公开资料。')
  return {steamid, nickname:tag('steamID'), visibility:tag('privacyState'), status:tag('onlineState') || null,
    profile_url:'https://steamcommunity.com/profiles/'+steamid}
}

export function recent(html) {
  const games = []
  for (const part of html.split('class="recent_game"').slice(1,4)) {
    const info = part.split('class="game_info_stats"')[0]
    const id = info.match(/\/app\/(\d+)/)?.[1]
    const title = info.match(/class="game_name"[^>]*>\s*<a[^>]*>(.*?)<\/a>/s)?.[1]
    if (!id || !title) continue
    const hours = info.match(/([\d,.]+)\s+hrs? on record/i)?.[1]
    games.push({appid:Number(id), name:decode(title), displayed_total_hours:hours ? Number(hours.replaceAll(',','')) : null,
      last_played_label:decode(info.match(/last played on ([^<]+)/i)?.[1]) || null})
  }
  if (!games.length) hidden()
  return {coverage:'仅公开主页展示的最近游戏。时长为页面显示的累计小时数，可能已取整。', games}
}

export function publicFriends(html) {
  const people = new Map()
  for (const block of html.split(/<div\b[^>]*class="[^"]*\bfriend_block_v2\b[^"]*"/i).slice(1)) {
    const id = block.match(/^[^>]*data-steamid="(\d{17})"/)?.[1]
    if (!id) continue
    const name = block.match(/class="friend_block_content"[^>]*>([\s\S]*?)<br\s*\/?>/i)?.[1]
    people.set(id, {steamid:id, nickname:decode(name) || null})
  }
  if (!people.size) hidden()
  return [...people.values()]
}

export function publicAchievements(html, id, appid) {
  const raw = html.match(/<script[^>]*type="application\/json"[^>]*>(.*?)<\/script>/s)?.[1]
  if (!raw) hidden()
  let queries
  try { queries = JSON.parse(JSON.parse(raw).renderContext.queryData).queries }
  catch { fail('PAGE_CHANGED','Steam 社区成就页面格式有变，请尝试配置 Steam Web API Key。') }
  const query = name => queries.find(q => q.queryKey?.[0] === 'achievements' &&
    Number(q.queryKey[1]) === appid && q.queryKey[2] === name)?.state?.data
  const user = query('user_achievements')
  const schema = query('schema_v2')
  if (user?.steamid !== id || !user.achievements || !schema?.groups?.length ||
      (!user.schema_hash && !Object.keys(user.achievements).length)) hidden()
  const list = schema.groups.filter(g => !g.archived && !g.developeronly && g.ispublic !== false)
    .flatMap(g => g.achievements || []).filter(a => !a.archived)
  if (!list.length) hidden()
  return list.map(a => {
    const item = user.achievements[a.internal_key]
    const won = item?.unlocked === true
    return {apiname:a.api_name, name:a.hidden && !won ? '隐藏成就' : a.name,
      description:a.hidden && !won ? '' : a.description, achieved:won ? 1 : 0, unlocktime:item?.unlock_time}
  })
}
