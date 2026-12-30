import {test} from 'node:test'
import assert from 'node:assert/strict'
import {Readable} from 'node:stream'
import {EventEmitter} from 'node:events'
import {apply,Config} from '../index.js'
import {settings} from '../settings.js'
import {run,checkID} from '../steam.js'
import {createClient} from '../network.js'
import {profile,publicFriends,publicAchievements,recent} from '../community.js'

const steamid='76561198000000001'
const key='a'.repeat(32)
const tools={}
test('desktop configuration keeps 17 digits and supports live changes',async()=>{
  const config=Config({steamid})
  assert.equal(config.steamid.get(),steamid)
  assert.throws(()=>Config({steamid:'123'}))
  assert.throws(()=>Config({steamid:Number(steamid)}))
  let current=steamid
  const live={steamid:{get:()=>current}}
  assert.equal((await settings('wishlist',live)).steamid,steamid)
  current='76561198000000002'
  assert.equal((await settings('wishlist',live)).steamid,current)
})
apply({tools:{register:t=>tools[t.name]=t}})
test('six tools, no key in input schema',async()=>{
  assert.equal(Object.keys(tools).length,6)
  for(const t of Object.values(tools)) {
    assert.equal(t.parameters.additionalProperties,false)
    assert.equal((await t.execute({key})).code,'INPUT')
    assert.equal(t.output.render({},{ok:true})[0].type,'text')
  }
  assert.equal((await tools.steam_library.execute({limit:21})).code,'INPUT')
  assert.equal((await tools.steam_achievements.execute({steamid})).code,'INPUT')
  assert.equal((await tools.steam_store.execute({query:'x',appids:[1]})).code,'INPUT')
})
test('ID precision and invalid input',()=>{
  assert.equal(checkID(steamid),steamid)
  for(const i of [Number(steamid),'01234567890123456','../','76561197960265728']) assert.throws(()=>checkID(i))
})
test('profile with Web API distinguishes recent minutes and lifetime minutes',async()=>{
  const api=async path=>path.includes('GetPlayerSummaries')
    ? {response:{players:[{steamid,personaname:'Test',communityvisibilitystate:3}]}}
    : {response:{games:[{appid:620,name:'Portal 2',playtime_2weeks:30,playtime_forever:300}]}}
  const x=await run('profile',{steamid},{key},null,{api})
  assert.equal(x.nickname,'Test')
  assert.equal(x.games[0].minutes_2weeks,30)
  assert.equal(x.games[0].minutes,300)
})
test('HTML profile can be read without XML',async()=>{
  const html='var g_rgProfileData = '+JSON.stringify({steamid,personaname:'Test'})+';'
  const x=await run('profile',{steamid},{},null,{page:async()=>html})
  assert.equal(x.nickname,'Test')
  assert.equal(x.games,undefined)
})
test('library sorting, filtering, hidden time, pagination',async()=>{
  const api=async()=>({response:{game_count:3,games:[
    {appid:1,name:'A',playtime_forever:30,playtime_2weeks:25},
    {appid:2,name:'B',playtime_forever:60},{appid:3,name:'C'}]}})
  const a=await run('library',{limit:1},{key,steamid},null,{api})
  assert.equal(a.items[0].appid,2)
  assert.equal(a.next_offset,1)
  assert.equal(a.reported_hours,1.5)
  assert.equal(a.hours_coverage,2)
  const b=await run('library',{query:'c'},{key,steamid},null,{api})
  assert.equal(b.items[0].hours,null)
  assert.equal((await run('library',{sort:'two_weeks'},{key,steamid},null,{api})).items[0].appid,1)
})
test('private versus empty library and missing key',async()=>{
  for(const [response,ok] of [[{},false],[{game_count:0},true]]) {
    const x=await run('library',{steamid},{key},null,{api:async()=>({response})})
    assert.equal(x.ok,ok)
  }
  assert.equal((await run('library',{steamid,sort:'hours'})).code,'KEY_REQUIRED')
})
test('community data and rounded playtime',()=>{
  const xml='<steamID64>'+steamid+'</steamID64><steamID><![CDATA[Nick]]></steamID>'
  assert.equal(profile(xml,steamid).nickname,'Nick')
  assert.equal(recent('<div class="recent_game"><a href="/app/730">1,204 hrs on record<div class="game_name"><a>CS2</a>').games[0].displayed_total_hours,1204)
  assert.equal(publicFriends('<div class="friend_block_v2 x" data-steamid="'+steamid+'"><div class="friend_block_content">A&amp;B<br>').at(0).nickname,'A&B')
})
test('anonymous achievements via Steam public schema and hidden progress',()=>{
  const make=(name,data)=>({queryKey:['achievements',730,name],state:{data}})
  const user={steamid,achievements:{12:{unlocked:true,unlock_time:1700000000}}}
  const queries=[make('user_achievements',user),make('schema_v2',{groups:[{achievements:[{internal_key:12,name:'X'}]}]})]
  const html=()=>'<script type="application/json">'+JSON.stringify({renderContext:{queryData:JSON.stringify({queries})}})+'</script>'
  assert.equal(publicAchievements(html(),steamid,730)[0].achieved,1)
  user.achievements={}
  assert.throws(()=>publicAchievements(html(),steamid,730))
})
test('official achievements count before filtering',async()=>{
  const api=async()=>({playerstats:{success:true,achievements:[{apiname:'A',achieved:1},{apiname:'B',achieved:0}]}})
  const x=await run('achievements',{steamid,appid:730,filter:'locked'},{key},null,{api})
  assert.equal(x.completion_percent,50)
  assert.equal(x.items[0].name,'B')
})
test('friends retain IDs when nickname request fails',async()=>{
  const api=async path=>path.includes('FriendList')?{friendslist:{friends:[{steamid}]}}:{}
  const x=await run('friends',{steamid},{key},null,{api})
  assert.equal(x.items[0].steamid,steamid)
  assert.ok(x.warning)
})
test('wishlist enriches by ID even if prices reversed and distinguishes empty from unknown',async()=>{
  const wishlist=async()=>({data:{response:{items:[{appid:1},{appid:2}]}}})
  const api=async()=>({response:{store_items:[{appid:2,name:'B',is_free:true},{appid:1,name:'A',best_purchase_option:{formatted_final_price:'¥21.00'}}]}})
  const x=await run('wishlist',{steamid},{},null,{wishlist,api})
  assert.equal(x.items[0].current,'¥21.00')
  assert.equal(x.items[1].current,'免费游玩')
  for(const result of ['1',null]) {
    const w=await run('wishlist',{steamid},{},null,{wishlist:async()=>({result,data:{response:{}}})})
    assert.equal(w.ok,result==='1')
  }
})
function transport(status,headers,check) {
  return createClient({key,get(url,opts,done){
    check?.(url,opts)
    const r=Readable.from([Buffer.from('{}')])
    r.statusCode=status
    r.headers=headers
    done(r)
    return Object.assign(new EventEmitter(),{setTimeout(){}})
  }})
}
test('key stays in official request header only',async()=>{
  let calls=0
  const client=transport(200,{},(url,opts)=>{
    assert.equal(url.href.includes(key),false)
    assert.equal(opts.headers['x-webapi-key'],calls===0 ? key : undefined)
    calls++
  })
  await client.api('/ISteamUser/GetFriendList/v1/',{steamid})
  await client.wishlist(steamid)
  await client.page(steamid)
  assert.equal(calls,3)
  client.close()
})
test('redirect, privacy, rate limit, denial and no error leakage',async()=>{
  for(const [status,h,code] of [[302,{location:'https://example.org/'},'NOT_VISIBLE'],[200,{'x-eresult':'15'},'NOT_VISIBLE'],[429,{},'RATE_LIMIT'],[401,{},'DENIED']]) {
    const x=await run('library',{steamid},{key},null,transport(status,h))
    assert.equal(x.code,code)
    assert.equal(JSON.stringify(x).includes(key),false)
  }
})
test('store input bounds and unavailable price',async()=>{
  assert.equal((await run('store',{appids:[-1]})).code,'APP_ID')
  assert.equal((await run('store',{appids:[1],country:'CHINA'})).code,'COUNTRY')
  const x=await run('store',{appids:[1]},{},null,{api:async()=>({response:{store_items:[]}})})
  assert.equal(x.items[0].current,null)
})
