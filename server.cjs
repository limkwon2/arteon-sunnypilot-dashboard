const fs=require('fs'),http=require('http'),path=require('path')
const base='E:/comma4/',media=base+'legacy/outputs/media/',pub=__dirname+'/preview/'
const index=JSON.parse(fs.readFileSync(media+'index.js','utf8').slice(13).replace(/;\s*$/,''))
const cluster=JSON.parse(fs.readFileSync(__dirname+'/cluster.json','utf8'))
const port=Number(process.argv[2]||18348)
const types={js:'text/javascript',css:'text/css',woff2:'font/woff2',html:'text/html',mp4:'video/mp4',glb:'model/gltf-binary',json:'application/json',jpg:'image/jpeg',png:'image/png',svg:'image/svg+xml'}
http.createServer((req,res)=>{
 const fail=(code)=>{res.writeHead(code);res.end()}
 if(req.headers.host!=='127.0.0.1:'+port||!['HEAD','GET'].includes(req.method))return fail(403)
 const file=req.url.split('?')[0].slice(1)||'index.html'
 if(file==='index.json'){res.setHeader('Content-Type','application/json');return res.end(JSON.stringify(index))}
 const track=/^hud\/(\d{8}_\d{1,3})\.json$/.exec(file)
 if(track){
  const id=track[1]
  const enhanced=__dirname+'/frames/'+id+'.json.gz'
  if(fs.existsSync(enhanced)){
   res.writeHead(200,{'Content-Type':'application/json','Content-Encoding':'gzip','Cache-Control':'private, no-cache','Cross-Origin-Resource-Policy':'same-origin'})
   if(req.method==='HEAD')return res.end()
   const stream=fs.createReadStream(enhanced);stream.on('error',()=>res.destroy());res.on('close',()=>stream.destroy());stream.pipe(res)
   return
  }
  fs.readFile(media+id+'.js','utf8',(err,raw)=>{
   if(err)return fail(404)
   const l=raw.indexOf('['),r=raw.lastIndexOf(']')
   if(!raw.startsWith('loadData("'+id+'",')||l<0||r<l)return fail(422)
   res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'private, max-age=600','Cross-Origin-Resource-Policy':'same-origin'})
   res.end('{"cluster":'+JSON.stringify(cluster[id]||[])+',"frames":'+raw.slice(l,r+1)+'}')
  })
  return
 }
 const p=/^today-(trips|events)\.json$/.test(file)?base+file:file==='car.glb'?base+'sunnypilot-ha-backup/web/models/arteon_rline_v7.glb':file==='arteon-lite.glb'?pub+file:/^\d{8}_\d+\.mp4$/.test(file)?media+file:/^(?:(?:utils|loaders)\/)?[\w.-]+\.(js|html|css|woff2|jpg|png|svg)$/.test(file)?pub+file:null
 if(!p||!fs.existsSync(p))return fail(404)
 const size=fs.statSync(p).size,range=req.headers.range?.match(/^bytes=(\d+)-(\d*)$/),start=Number(range?.[1]||0),end=Math.min(size-1,Number(range?.[2]||size-1))
 if(end<start)return fail(416)
 if(range)res.setHeader('Content-Range',`bytes ${start}-${end}/${size}`)
 res.writeHead(range?206:200,{'Content-Type':types[path.extname(p).slice(1)],'Content-Length':end-start+1,'Accept-Ranges':'bytes','Cache-Control':'private, no-cache','Referrer-Policy':'no-referrer','Cross-Origin-Resource-Policy':'same-origin'})
 if(req.method==='HEAD')return res.end()
 const stream=fs.createReadStream(p,{start,end});stream.on('error',()=>res.destroy());res.on('close',()=>stream.destroy());stream.pipe(res)
}).listen(port,'127.0.0.1',()=>console.log('http://127.0.0.1:'+port))


