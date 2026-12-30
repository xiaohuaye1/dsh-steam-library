import {execFile} from 'node:child_process'
import {readFile} from 'node:fs/promises'
import {join} from 'node:path'
import {fail} from './network.js'

const keyPattern=/^[a-fA-F0-9]{32}$/
const cipherPattern=/^[A-Za-z0-9+/]{80,4096}={0,2}$/
// Only fixed program text reaches the command line. Pass data through stdin.
function dpapi(input,protect) {
  return new Promise((resolve,reject)=>{
    const program = join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe')
    const cmd = "$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.Security; $s=[Console]::In.ReadToEnd(); " +
      (protect
        ? "[Console]::Write([Convert]::ToBase64String([System.Security.Cryptography.ProtectedData]::Protect([Text.Encoding]::ASCII.GetBytes($s),$null,'CurrentUser')))"
        : "[Console]::Write([Text.Encoding]::ASCII.GetString([System.Security.Cryptography.ProtectedData]::Unprotect([Convert]::FromBase64String($s),$null,'CurrentUser')))")
    const child = execFile(program,['-NoProfile','-NonInteractive','-Command',cmd],
      {windowsHide:true,timeout:8000,maxBuffer:8192},(err,out)=>err ? reject(err) : resolve(out.trim()))
    child.stdin.on('error',reject)
    child.stdin.end(input)
  })
}

// The authenticated desktop origin may seal a key. There is deliberately no read/decrypt route.
export function protectRoute() {
  let active=false
  return {kind:'exact',path:'/dsh-steam/protect',auth:'required',async handler(req,res) {
    const reply=(code,data={})=>{
      res.writeHead(code,{'Content-Type':'application/json','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'})
      res.end(JSON.stringify(data))
    }
    const origin=req.headers.origin
    if (!['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress) ||
        (origin && origin!=='dsh-app://app' && !/^https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/.test(origin)) ||
        req.headers['x-dsh-steam']!=='protect' || req.method!=='POST' ||
        req.headers['content-type']!=='text/plain') return reply(403)
    if(process.platform!=='win32') return reply(501)
    if(active) return reply(429)
    active=true
    try {
      let input=''
      for await(const chunk of req) {
        input+=chunk.toString('utf8')
        if(input.length>32) return reply(400)
      }
      if(!keyPattern.test(input)) return reply(400)
      const cipher=await dpapi(input,true)
      if(!cipherPattern.test(cipher)) return reply(500)
      return reply(200,{cipher})
    } catch { return reply(500) }
    finally { active=false }
  }}
}

const live=field=>typeof field?.get==='function'?field.get():field
export async function settings(type,config={}) {
  let stored = {}
  if (process.platform==='win32' && process.env.LOCALAPPDATA) {
    try {
      const text = await readFile(join(process.env.LOCALAPPDATA,'DshSteam','settings.json'),'utf8')
      stored = JSON.parse(text.replace(/^\uFEFF/,''))
    } catch(e) {
      if (e.code !== 'ENOENT') fail('CONFIG','请重新打开 Steam 插件配置并保存。')
    }
  }
  // DSH keeps volatile references stable across settings changes.
  const id = live(config.steamid)
  const result = {steamid:id || process.env.STEAM_ID64 || stored.steamid, country:process.env.STEAM_COUNTRY || stored.country}
  if (['profile','library','friends','achievements'].includes(type)) {
    const primary=live(config.encryptedKey)
    result.key = primary ? undefined : process.env.STEAM_WEB_API_KEY?.trim()
    const cipher=primary || stored.encryptedKey
    if (!result.key && cipher) {
      try {
        if(!cipherPattern.test(cipher)) throw new Error()
        result.key = await dpapi(cipher,false)
        if(!keyPattern.test(result.key)) throw new Error()
      } catch { fail('CONFIG','无法读取本机保存的 Key。请以当前 Windows 用户重新配置。') }
    }
  }
  return result
}
