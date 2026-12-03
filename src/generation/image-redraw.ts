/** Recognize requests to redraw the image itself, including when an unrelated canvas is open. */
export function asksToRedrawImage(prompt: string) {
  const text = prompt.trim()
  if (/^(?:请问|如何|怎么|能不能|想知道)/u.test(text)) return false
  if (/(?:不要|无需|不用|不必)(?:按图)?(?:复现|复刻|照抄)/u.test(text)) return false
  if (/复现|复刻|原样重[画绘]|照图重[画绘]|一比一重[画绘]/u.test(text)) return true
  const image = /图片|截图|照片|参考图|原图|图[里中]|按图|照着图/u
  return image.test(text) && /(?:把|将).{0,32}画出来|重画|重绘|还原|临摹|照(?:着|图|原图|截图).{0,16}(?:画|绘)|画成.{0,12}可编辑/u.test(text)
}
