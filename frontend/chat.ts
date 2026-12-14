// Decode and re-encode locally. Neither the original filename nor EXIF is sent.
export async function chatImage(file:File){
  if(!['image/jpeg','image/png','image/webp'].includes(file.type)||file.size>10*1024*1024)
    throw Error('请选择 10 MiB 以内的 JPEG、PNG 或 WebP 图片')
  const bitmap=await createImageBitmap(file).catch(()=>{throw Error('无法读取图片')})
  try{
    const canvas=document.createElement('canvas')
    const ctx=canvas.getContext('2d')
    if(!ctx)throw Error('浏览器无法处理图片')
    const factor=Math.min(1,1600/Math.max(bitmap.width,bitmap.height))
    for(const scale of [1,.8,.6,.4]){
      canvas.width=Math.max(1,Math.round(bitmap.width*factor*scale))
      canvas.height=Math.max(1,Math.round(bitmap.height*factor*scale))
      ctx.fillStyle='#fff'
      ctx.fillRect(0,0,canvas.width,canvas.height)
      ctx.drawImage(bitmap,0,0,canvas.width,canvas.height)
      const data=canvas.toDataURL('image/jpeg',.84).split(',')[1]
      if(data&&data.length<=512*1024*4/3)return data
    }
    throw Error('压缩后图片仍过大')
  }finally{bitmap.close()}
}
