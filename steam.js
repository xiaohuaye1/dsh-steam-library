import {createClient, fail, hidden, SteamError} from './network.js'
import {clean, profile, profilePage, recent, publicFriends, publicAchievements} from './community.js'

const date = t => t > 0 && t < 32503680000 ? new Date(t*1000).toISOString() : null
const hours = n => Math.round(n/60*100)/100
const validApp = n => Number.isInteger(n) && n > 0 && n <= 4294967295
const now = () => new Date().toISOString()
const idBase = 76561197960265728n
export function checkID(s) {
  if (typeof s !== 'string' || !/^\d{17}$/.test(s) || BigInt(s) <= idBase || BigInt(s) > idBase + 4294967295n)
    fail('STEAM_ID','请提供 17 位个人 SteamID64 字符串，或先在插件设置中保存默认 ID。')
  return s
}

function page(list, {offset=0,limit=15}) {
  const next = offset+limit
  return {matched:list.length, offset, next_offset:next < list.length ? next : null, items:list.slice(offset,next)}
}

function library(data, args) {
  const {game_count:count, games} = data.response || {}
  if (count !== 0 && !Array.isArray(games)) hidden()
  const all = (games || []).map(g => ({
    appid:g.appid, name:clean(g.name), minutes:g.playtime_forever ?? null,
    hours:g.playtime_forever == null ? null : hours(g.playtime_forever),
    minutes_2weeks:g.playtime_2weeks ?? null, last_played:date(g.rtime_last_played)
  }))
  const match = args.query?.toLowerCase().trim()
  const selected = all.filter(g => !match || g.name.toLowerCase().includes(match) || String(g.appid) === match)
  const sort = args.sort || 'hours'
  if (sort === 'name') selected.sort((a,b)=>a.name.localeCompare(b.name,'zh-CN'))
  else if (sort === 'recent') selected.sort((a,b)=>(b.last_played || '').localeCompare(a.last_played || ''))
  else {
    const field = sort === 'two_weeks' ? 'minutes_2weeks' : 'minutes'
    selected.sort((a,b)=>(b[field] ?? -1)-(a[field] ?? -1))
  }
  const reported = all.filter(g=>g.minutes != null)
  return {source:'Steam GetOwnedGames', library_size:count ?? all.length,
    reported_hours:reported.length ? hours(reported.reduce((n,g)=>n+g.minutes,0)) : null,
    hours_coverage:reported.length, note:'仅统计 Steam 返回的可见时长。隐藏时长可能显示为 0，缺失值为 null。',
    ...page(selected,args)}
}

function achievements(raw,args,source) {
  if (!Array.isArray(raw)) hidden()
  const items = raw.map(a => ({
    code:clean(a.apiname), name:clean(a.name || a.apiname), description:clean(a.description,260),
    unlocked:a.achieved === 1, unlocked_at:a.achieved === 1 ? date(a.unlocktime) : null,
  }))
  const unlocked = items.filter(x=>x.unlocked).length
  const selected = items.filter(x=>args.filter === 'locked' ? !x.unlocked : args.filter === 'unlocked' ? x.unlocked : true)
  selected.sort((a,b)=>(b.unlocked_at || '').localeCompare(a.unlocked_at || ''))
  return {source, appid:args.appid, total:items.length, unlocked,
    completion_percent:items.length ? Math.round(10000*unlocked/items.length)/100 : null, ...page(selected,args)}
}

async function friends(client, steamid, args, withKey) {
  if (!withKey) return {source:'Steam 社区好友页可见条目', ...page(publicFriends(await client.page(steamid,'friends/')),args)}
  const list = (await client.api('/ISteamUser/GetFriendList/v1/',{steamid,relationship:'friend'})).friendslist?.friends
  if (!Array.isArray(list)) hidden()
  const result = page(list.map(x=>({steamid:x.steamid, since:date(x.friend_since)})),args)
  if (result.items.length) {
    try {
      const steamids = result.items.map(x=>x.steamid).join(',')
      const players = (await client.api('/ISteamUser/GetPlayerSummaries/v2/',{steamids})).response.players
      for (const row of result.items) {
        const info = players.find(p=>p.steamid===row.steamid)
        row.nickname = clean(info?.personaname) || null
        row.playing = clean(info?.gameextrainfo) || null
      }
    } catch { result.warning = '好友资料临时不可用，已保留好友 ID。' }
  }
  return {source:'Steam GetFriendList', ...result}
}

function storeItem(appid, item) {
  const offer = item?.best_purchase_option
  const free = item?.is_free === true
  return {appid, name:clean(item?.name) || null, url:'https://store.steampowered.com/app/'+appid+'/',
    current:free ? '免费游玩' : clean(offer?.formatted_final_price) || null,
    original:free ? null : clean(offer?.formatted_original_price || offer?.formatted_final_price) || null,
    discount_percent:!free && offer?.formatted_final_price ? offer.discount_pct ?? 0 : null,
    sale_ends:date(offer?.active_discounts?.[0]?.discount_end_date)}
}
async function prices(client, appids, country) {
  const input_json = JSON.stringify({ids:appids.map(appid=>({appid})),
    context:{language:'schinese',country_code:country}, data_request:{include_all_purchase_options:true}})
  const data = await client.api('/IStoreBrowseService/GetItems/v1/',{input_json},false)
  const entries = data.response?.store_items
  if (!Array.isArray(entries)) fail('NO_STORE','商店未返回可用条目，请检查地区和 AppID。')
  return appids.map(id=>storeItem(id, entries.find(x=>Number(x.appid ?? x.id) === id)))
}

async function query(client,type,a,settings) {
  const country = (a.country || settings.country || 'CN').toUpperCase()
  if (!/^[A-Z]{2}$/.test(country)) fail('COUNTRY','地区须为两位字母，例如 CN、US、JP。')
  if (type==='store') {
    let ids = a.appids
    if (!ids) {
      if (!a.query?.trim()) fail('INPUT','请提供游戏名或 AppID 列表。')
      const search = await client.search({term:a.query.trim(),cc:country,l:'schinese'})
      if (!Array.isArray(search.items)) fail('BAD_SEARCH','Steam 商店搜索暂不可用。')
      ids = search.items.filter(x=>x.type==='app').slice(0,8).map(x=>x.id)
      if (!ids.length) return {country,items:[],note:'商店未匹配到游戏，可改用英文名或 AppID。'}
    }
    if (!ids.length || ids.length>20 || !ids.every(validApp)) fail('APP_ID','一次可查 1–20 个正整数 AppID。')
    return {source:'Steam 商店',country,items:await prices(client,[...new Set(ids)],country),
      note:'按地区显示商店报价，null 表示无可用报价。搜索结果可能包含 DLC 或同名游戏，请核对 AppID。'}
  }
  const id = checkID(a.steamid ?? settings.steamid)
  if (type==='profile') {
    if (settings.key) {
      const summaries = await client.api('/ISteamUser/GetPlayerSummaries/v2/',{steamids:id})
      const user = summaries.response?.players?.find(p=>p.steamid===id)
      if (!user) hidden()
      const info = {source:'Steam GetPlayerSummaries',steamid:id,nickname:clean(user.personaname),
        profile_url:'https://steamcommunity.com/profiles/'+id,playing:clean(user.gameextrainfo)||null,
        visibility:user.communityvisibilitystate===3?'public':'limited'}
      try {
        const result = await client.api('/IPlayerService/GetRecentlyPlayedGames/v1/',{steamid:id,count:10})
        const games = result.response?.games
        if (Array.isArray(games)) return {...info,coverage:'近两周，最多 10 款',games:games.map(g=>({
          appid:g.appid,name:clean(g.name),minutes_2weeks:g.playtime_2weeks??null,
          minutes:g.playtime_forever??null
        }))}
        if (result.response?.total_count===0) return {...info,coverage:'近两周',games:[]}
      } catch { /* Profile remains useful if recent activity is unavailable. */ }
      return {...info,note:'Steam 未提供近期游戏，不能推断没有游玩。'}
    }
    const html = await client.page(id)
    const info = profilePage(html,id) || profile(await client.page(id,'',{xml:1}),id)
    try { return {...info,...recent(html)} }
    catch { return {...info,note:'未读到主页最近游戏，不能推断没有游玩。'} }
  }
  if (type==='library') {
    if (!settings.key) {
      if (a.query || a.sort) fail('KEY_REQUIRED','全库搜索和时长排行需在本地设置 Steam Web API Key。无 Key 可查公开主页最近游戏。')
      return {source:'Steam 社区主页', full_library:false, ...recent(await client.page(id))}
    }
    return library(await client.api('/IPlayerService/GetOwnedGames/v1/',{
      steamid:id,include_appinfo:1,include_played_free_games:1}),a)
  }
  if (type==='achievements') {
    if (!validApp(a.appid)) fail('APP_ID','请提供游戏的数字 AppID。')
    if (!settings.key) return achievements(publicAchievements(
      await client.page(id,'achievements/'+a.appid,{l:'schinese'}),id,a.appid),a,'Steam 社区公开成就页')
    const stats = (await client.api('/ISteamUserStats/GetPlayerAchievements/v1/',{
      steamid:id,appid:a.appid,l:'schinese'})).playerstats
    if (!stats?.success) hidden()
    return achievements(stats.achievements,a,'Steam GetPlayerAchievements')
  }
  if (type==='friends') return friends(client,id,a,!!settings.key)
  if (type==='wishlist') {
    const {data,result} = await client.wishlist(id)
    const items = data.response?.items
    if (!Array.isArray(items) && !(result==='1' && data.response && Object.keys(data.response).length===0)) hidden()
    const out = page((items || []).map(i=>({appid:i.appid, priority:i.priority ?? null, added:date(i.date_added)})),a)
    if (out.items.length) {
      try {
        const offers = await prices(client,out.items.map(x=>x.appid),country)
        out.items = out.items.map((x,i)=>({...x,...offers[i]}))
      } catch { out.warning = '商店数据不可用，仅返回愿望单条目。' }
    }
    return {source:'Steam IWishlistService',country,...out}
  }
  fail('INPUT','未知的查询类型。')
}

export async function run(type, args, settings = {}, signal, transport) {
  let client
  try {
    client = transport || createClient({...settings,signal})
    return {ok:true, ...await query(client,type,args,settings), checked_at:now()}
  } catch(e) {
    return e instanceof SteamError ? {ok:false,code:e.code,message:e.message} :
      {ok:false,code:'FORMAT',message:'Steam 数据格式异常，暂时无法解析。'}
  } finally { client?.close?.() }
}
