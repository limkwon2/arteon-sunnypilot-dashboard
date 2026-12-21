// Sequential playback advances a cursor. A seek bounds the work by log2(sample count).
export function timeCursor(times){
  let index=0
  return time=>{
    if(!times.length)return 0
    if(times[index]<=time&&(index+1===times.length||time<times[index+1]))return index
    if(index+1<times.length&&times[index+1]<=time&&(index+2===times.length||time<times[index+2]))return ++index
    let left=0,right=times.length
    while(left<right){
      const middle=(left+right)>>>1
      if(times[middle]<=time)left=middle+1
      else right=middle
    }
    return index=Math.max(0,left-1)
  }
}

export function segmentCache(){
  const entries=new Map()
  const budget=matchMedia('(max-width: 900px)').matches?48*1024**2:96*1024**2
  let bytes=0
  function remove(url){
    const item=entries.get(url)
    if(!item)return
    entries.delete(url);bytes-=item.size;item.controller.abort()
  }
  function get(url){
    let item=entries.get(url)
    if(item){entries.delete(url);entries.set(url,item);return item.ready}
    item={size:0,controller:new AbortController()}
    entries.set(url,item)
    while(entries.size>8)remove(entries.keys().next().value)
    item.ready=(async()=>{
      const res=await fetch(url,{credentials:'same-origin',signal:item.controller.signal})
      if(!res.ok)throw Error('Segment data HTTP '+res.status)
      const reader=res.body.getReader(),decoder=new TextDecoder(),parts=[]
      try{
        while(true){
          const {done,value}=await reader.read()
          if(done)break
          if(item.controller.signal.aborted)throw new DOMException('Cancelled','AbortError')
          // Account for decoded text and parsed numbers in addition to wire bytes.
          const cost=value.byteLength*4
          item.size+=cost;bytes+=cost
          while(bytes>budget&&entries.size>1){
            const oldest=[...entries.keys()].find(key=>key!==url)
            remove(oldest)
          }
          if(bytes>budget)throw Error('Segment exceeds cache budget')
          parts.push(decoder.decode(value,{stream:true}))
        }
        parts.push(decoder.decode())
        return JSON.parse(parts.join(''))
      }finally{reader.releaseLock()}
    })().catch(error=>{if(entries.get(url)===item)remove(url);throw error})
    return item.ready
  }
  return {get,close(){for(const url of entries.keys())remove(url)}}
}

