import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {runInNewContext} from 'node:vm'

const source=readFileSync(new URL('../client.js',import.meta.url),'utf8')
const oldId='76561198000000001', nextId='76561198000000002'

// Exercise the actual card's event handlers against a local DSH form double.
function mount(accepted=true,configured=false,seal=true) {
  const calls=[], state=[], ref={current:null}
  let component, cursor, plugin, saved=oldId
  const react={
    createElement:(tag,props,...children)=>({tag,props,children}),
    useState(value) {
      const i=cursor++
      if (!(i in state)) state[i]=value
      return [state[i],v=>{state[i]=typeof v==='function'?v(state[i]):v}]
    },
    useSyncExternalStore:(_,read)=>read(),useRef:()=>ref,useId:()=>'test'
  }
  const form={
    getSnapshot:()=>({status:'ready',writable:true,revision:3,value:{steamid:saved}}),
    async mutate(ops,rev) {
      assert.equal(rev,3)
      calls.push(JSON.parse(JSON.stringify(ops)))
      if(accepted) for(const op of ops) {
        if(op.path[0]==='steamid') saved=op.value??''
        if(op.path[0]==='encryptedKey') configured=op.op==='set'
      }
      return accepted
    }
  }
  const mirror={getSnapshot:()=>({view:{namespaces:[{ns:'steam-library',secrets:[{path:['encryptedKey'],set:configured}]}]}})}
  runInNewContext(source,{window:{__ModuleLoader__:{load:entry=>{plugin=entry.factory(()=>react)}}},
    location:{origin:'dsh-app://app'},AbortSignal,
    fetch:async(path,init)=>{
      assert.equal(path,'/dsh-steam/protect')
      assert.equal(init.method,'POST')
      assert.equal(init.body,'a'.repeat(32))
      return {ok:seal,json:async()=>({cipher:'Z'.repeat(144)})}
    }})
  plugin.apply({configForms:{get:()=>form,describe:()=>mirror},slots:{inject:(_,fn)=>fn(),register:(_,card)=>{component=card}}})
  function render() {
    cursor=0
    const nodes=[]
    function visit(n) {
      if(!n?.tag) return
      nodes.push(n)
      n.children.forEach(visit)
    }
    visit(component())
    return {input:nodes.find(n=>n.tag==='input').props,
      key:nodes.find(n=>n.props.type==='password').props,
      remove:nodes.find(n=>n.props.type==='checkbox')?.props,
      button:nodes.find(n=>n.tag==='button'&&!('aria-expanded' in n.props)).props,
      message:nodes.find(n=>n.props.role==='status').children[0]}
  }
  return {render,calls,edit:value=>render().input.onChange({target:{value}})}
}
test('only the save button commits a valid ID, never typing, blur, or Enter',async()=>{
  const {render,calls,edit}=mount()
  assert.equal(render().input.value,oldId)
  assert.equal(render().button.disabled,true)
  edit(nextId)
  const {input,button}=render()
  input.onBlur?.({target:{value:nextId}})
  input.onKeyDown({key:'Enter',preventDefault(){},currentTarget:{value:nextId}})
  assert.deepEqual(calls,[])
  assert.equal(button.disabled,false)
  await Promise.all([button.onClick(),button.onClick()])
  assert.deepEqual(calls,[[{op:'set',path:['steamid'],value:nextId}]])
  assert.equal(render().button.disabled,true)
  assert.match(render().message,/已保存/)
})
test('invalid input is blocked, Escape reverts, clearing requires a click',async()=>{
  const {render,calls,edit}=mount()
  edit('123')
  assert.equal(render().button.disabled,true)
  await render().button.onClick()
  render().input.onKeyDown({key:'Escape',preventDefault(){}})
  assert.equal(render().input.value,oldId)
  edit('')
  assert.deepEqual(calls,[])
  await render().button.onClick()
  assert.deepEqual(calls,[[{op:'unset',path:['steamid']}]])
  assert.equal(render().input.value,'')
})
test('failed saves leave the draft available for retry',async()=>{
  const {render,edit}=mount(false)
  edit(nextId)
  await render().button.onClick()
  assert.equal(render().input.value,nextId)
  assert.equal(render().button.disabled,false)
  assert.match(render().message,/保存失败/)
})
test('one manual write saves ID and sealed key together and clears the password input',async()=>{
  const {render,calls,edit}=mount()
  edit(nextId)
  render().key.onChange({target:{value:'a'.repeat(32)}})
  render().key.onKeyDown({key:'Enter',preventDefault(){}})
  assert.deepEqual(calls,[])
  await render().button.onClick()
  assert.deepEqual(calls,[[{op:'set',path:['steamid'],value:nextId},{op:'set',path:['encryptedKey'],value:'Z'.repeat(144)}]])
  assert.equal(render().key.value,'')
  assert.match(render().key.placeholder,/已保存/)
  assert.equal(render().button.disabled,true)
})
test('invalid key or failed protection cannot partially save the ID',async()=>{
  const {render,calls,edit}=mount(true,false,false)
  edit(nextId)
  render().key.onChange({target:{value:'bad'}})
  assert.equal(render().button.disabled,true)
  render().key.onChange({target:{value:'a'.repeat(32)}})
  await render().button.onClick()
  assert.match(render().message,/加密失败/)
  assert.deepEqual(calls,[])
})
test('ID-only change preserves existing key and removing a key requires explicit save',async()=>{
  const {render,calls,edit}=mount(true,true)
  edit(nextId)
  await render().button.onClick()
  assert.deepEqual(calls,[[{op:'set',path:['steamid'],value:nextId}]])
  render().remove.onChange({target:{checked:true}})
  assert.equal(calls.length,1)
  await render().button.onClick()
  assert.deepEqual(calls[1],[{op:'unset',path:['encryptedKey']}])
})
