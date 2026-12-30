// DSH web client entry. React and the configuration mirror belong to Harness.
window.__ModuleLoader__.load({
  id: 'dsh-steam-library',
  factory(require) {
    const {createElement:h, useState, useSyncExternalStore, useRef, useId} = require('react')
    const inject = ['slots','configForms']
    const main = 'var(--dsw-alias-label-primary,inherit)'
    const muted = 'var(--dsw-alias-label-secondary,inherit)'
    const border = '1px solid var(--dsw-alias-border-l2,rgba(128,128,128,.25))'
    const bg = 'var(--dsw-alias-bg-module-platform,rgba(128,128,128,.12))'
    const valid = s => /^[0-9]{17}$/.test(s) &&
      s > '76561197960265728' && s <= '76561202255233023'
    async function protect(value) {
      const local=location.origin==='dsh-app://app' || (location.protocol==='dsh-app:' && location.hostname==='app') ||
        (['https:','http:'].includes(location.protocol) && ['localhost','127.0.0.1','[::1]'].includes(location.hostname))
      if (!local) throw new Error('local')
      const response=await fetch('/dsh-steam/protect',{
        method:'POST',headers:{'Content-Type':'text/plain','X-DSH-Steam':'protect'},
        body:value,credentials:'same-origin',cache:'no-store',redirect:'error',signal:AbortSignal.timeout(12000)
      })
      if(!response.ok) throw new Error('protect')
      const {cipher}=await response.json()
      if(typeof cipher!=='string' || !/^[A-Za-z0-9+/]{80,4096}={0,2}$/.test(cipher)) throw new Error('protect')
      return cipher
    }
    const css = {
      card:{border,background:'var(--dsw-alias-bg-layer-3,rgba(128,128,128,.06))',borderRadius:12,color:main,overflow:'hidden'},
      header:{display:'flex',alignItems:'center',gap:12,width:'100%',textAlign:'left',padding:'16px 18px',background:'transparent',border:0,cursor:'pointer',color:main,font:'inherit'},
      icon:{background:bg,borderRadius:10,width:36,height:36,display:'grid',placeItems:'center',color:muted,flexShrink:0},
      hint:{display:'block',fontSize:13,lineHeight:1.55,color:muted,marginTop:3},
      row:{margin:'0 18px',padding:'14px 0',borderTop:border,display:'flex',alignItems:'center',gap:'10px 18px',flexWrap:'wrap'},
      input:{width:'100%',minWidth:0,height:38,padding:'0 12px',border,borderRadius:8,background:bg,color:main,font:'inherit',fontSize:15,fontVariantNumeric:'tabular-nums',boxSizing:'border-box'},
      save:{height:38,minWidth:74,flexShrink:0,padding:'0 14px',borderRadius:8,border:'1px solid transparent',font:'inherit',fontSize:14,fontWeight:600},
    }
    function icon() {
      return h('span',{style:css.icon},h('svg',{width:23,height:23,viewBox:'0 0 24 24',fill:'none',stroke:'currentColor',strokeWidth:1.75,strokeLinecap:'round',strokeLinejoin:'round','aria-hidden':true},
        h('path',{d:'M7.5 5h9c3 0 4.1 2.1 4.7 5l1.1 6c.5 3.4-1.8 4.1-4 2l-2.5-2.6H8.2L5.7 18c-2.2 2.1-4.5 1.4-4-2l1.1-6C3.4 7.1 4.5 5 7.5 5Z'}),
        h('path',{d:'M5.5 10.5h4M7.5 8.5v4M15 11.5h.1M18 9.5h.1'})))
    }
    function apply(ctx) {
      const form = ctx.configForms.get('steam-library')
      const mirror=ctx.configForms.describe()
      const listen=fn=>mirror.subscribe(fn)
      const hasKey=()=>!!mirror.getSnapshot().view?.namespaces.find(n=>n.ns==='steam-library')?.secrets?.some(
        s=>s.path.length===1 && s.path[0]==='encryptedKey' && s.set)
      const subscribe = fn => form.subscribe(fn)
      const read = () => form.getSnapshot()
      function AccountCard() {
        const snap = useSyncExternalStore(subscribe,read,read)
        const configured=useSyncExternalStore(listen,hasKey,hasKey)
        const [open,setOpen] = useState(true)
        const [draft,setDraft] = useState(null)
        const [apiKey,setKey] = useState('')
        const [remove,setRemove] = useState(false)
        const [status,setStatus] = useState('')
        const pending = useRef(null)
        const fieldId = useId()
        const enabled = snap.status==='ready' && snap.writable
        const saved = snap.value?.steamid || ''
        const text = draft ?? saved
        const invalid = !!text && !valid(text)
        const badKey=!!apiKey && !/^[a-fA-F0-9]{32}$/.test(apiKey)
        const changed = text!==saved || !!apiKey || remove
        const busy = status==='saving'
        const canSave = enabled && changed && !invalid && !badKey && !busy
        const keyDown=e=>{
          if(e.key==='Enter') e.preventDefault()
          if(e.key==='Escape' && !busy){e.preventDefault();setDraft(null);setKey('');setRemove(false);setStatus('')}
        }
        const commit = async () => {
          if (!canSave || pending.current!==null) return
          pending.current=true
          setStatus('saving')
          let ok=false
          let sealing=!!apiKey
          try {
            const ops=[]
            if(text!==saved) ops.push(text ? {op:'set',path:['steamid'],value:text} : {op:'unset',path:['steamid']})
            if(apiKey) ops.push({op:'set',path:['encryptedKey'],value:await protect(apiKey)})
            else if(remove) ops.push({op:'unset',path:['encryptedKey']})
            sealing=false
            ok=await form.mutate(ops,snap.revision)
            if(ok){setDraft(null);setKey('');setRemove(false)}
            setStatus(ok ? 'saved' : 'error')
          } catch { setStatus(sealing?'protectError':'error') }
          finally {pending.current=null}
        }
        const message = snap.status==='loading' ? '正在读取设置…' :
          snap.status!=='ready' ? '设置尚未加载，请重新打开 Harness。' :
          !snap.writable ? '当前连接只允许查看设置。' :
          invalid ? '请输入有效的 17 位个人 SteamID64。' :
          badKey ? 'API Key 应为 32 位十六进制字符。' :
          status==='saving' ? '正在保存…' :
          status==='protectError' ? '密钥加密失败，未保存。请在本机 Windows 版 Harness 重试。' :
          status==='error' ? '保存失败，请核对后重试。' :
          changed ? (remove ? '保存后将移除本页的密钥。' : !text && saved ? '保存后将清除默认账号。' : '有未保存的更改。') :
          status==='saved' ? '已保存，下次查询生效。' : '修改后点击「保存」一起生效。'
        return h('section',{style:css.card,'aria-label':'Steam 账号'},
          h('button',{type:'button',style:css.header,'aria-expanded':open,onClick:()=>setOpen(x=>!x)},
            icon(),h('span',{style:{flex:1}},
              h('strong',{style:{fontSize:16,fontWeight:600}},'Steam 账号'),
              h('span',{style:css.hint},'设置默认查询账号和 Steam Web API 密钥。')),
            h('svg',{width:18,height:18,viewBox:'0 0 20 20',fill:'none',stroke:'currentColor',strokeWidth:1.6,style:{color:muted,transform:open?'rotate(180deg)':'none'},'aria-hidden':true},
              h('path',{d:'m5 8 5 5 5-5'}))),
          open && h('div',{style:css.row},
            h('label',{htmlFor:fieldId,style:{flex:'1 1 215px'}},
              h('span',{style:{fontSize:15,fontWeight:500}},'SteamID64'),
              h('span',{style:css.hint},'可在 Steam「账户明细」中找到这串 17 位数字。')),
            h('div',{style:{flex:'1 1 304px',minWidth:0}},
              h('input',{id:fieldId,type:'text',inputMode:'numeric',autoComplete:'off',spellCheck:false,
                placeholder:'输入 17 位 SteamID64',disabled:!enabled||busy,style:css.input,value:text,
                'aria-describedby':fieldId+'-help','aria-invalid':invalid,
                onChange:e=>{setDraft(e.target.value.trim());setStatus('')},onKeyDown:keyDown}))),
          open && h('div',{style:css.row},
            h('label',{htmlFor:fieldId+'-key',style:{flex:'1 1 215px'}},
              h('span',{style:{fontSize:15,fontWeight:500}},'Steam Web API Key'),
              h('span',{style:css.hint},'完整游戏库和时长排行需要，本机加密保存。')),
            h('div',{style:{flex:'1 1 304px',minWidth:0}},
              h('input',{id:fieldId+'-key',type:'password',autoComplete:'new-password',spellCheck:false,
                autoCapitalize:'none',placeholder:configured?'已保存，留空保留原密钥':'可选，输入 32 位 API Key',
                disabled:!enabled||busy||remove,style:css.input,value:apiKey,
                'aria-describedby':fieldId+'-help','aria-invalid':badKey,
                onChange:e=>{setKey(e.target.value.trim());setStatus('')},onKeyDown:keyDown}),
              configured && h('label',{style:{...css.hint,display:'flex',alignItems:'center',gap:6,marginTop:7}},
                h('input',{type:'checkbox',checked:remove,disabled:!enabled||busy||!!apiKey,
                  onChange:e=>{setRemove(e.target.checked);setStatus('')}}),'移除此处保存的密钥'))),
          open && h('div',{style:{...css.row,justifyContent:'space-between'}},
            h('div',{id:fieldId+'-help',role:'status',style:{...css.hint,flex:'1 1 180px',marginTop:0,
              color:invalid||badKey||status==='error'||status==='protectError'?'var(--dsw-alias-state-error-primary,#e76d62)':muted}},message),
            h('button',{type:'button',disabled:!canSave,onClick:commit,style:{...css.save,
              color:canSave?'#fff':muted,background:canSave?'#2366ce':bg,
              border:canSave?'1px solid transparent':border,cursor:canSave?'pointer':'default'}},
              busy?'保存中…':'保存')))
      }
      ctx.slots.inject('plugins.bundle.config',()=>ctx.slots.register({
        name:'plugins.bundle.config',key:'dsh-steam-library'
      },AccountCard))
    }
    return {name:'steam-library',inject,apply}
  }
})
