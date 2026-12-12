import { diagramMentions, readDrawingRequest } from './ai-diagram-intent'
import { revisesAvatar, wantsAvatar } from './avatar-spec'
import { asksForCritique } from './ai-critique'

export const freeArtPrefix = '自由绘图：'

type Context = {
  freeCanvas: boolean
  preview?: 'art' | 'avatar' | 'other'
  selection?: boolean
  blocked?: boolean
  continuing?: boolean
}
export type IllustrationIntent = 'create' | 'revise' | 'avatar' | 'reviseAvatar' | 'classify'

// A type of output is stronger evidence than a subject, a drawing verb or
// the editor that happens to be open. A logo for a system is still a logo.
const artwork =
  /插画|插图|卡通画|漫画|简笔画|剪影|风景画|矢量画|肖像|吉祥物|贴纸|徽章|海报|壁纸|标志设计|封面画|表情包|人物立绘|手绘画|水彩画|(?:图标|头像)(?!框|管理|上传|设置|修改|库|字段|生成器|编辑器|设计工具)|\b(?:logo|illustration|icon|mascot|sticker|portrait|avatar|poster|landscape)\b/iu
const style =
  /动漫|卡通|漫画|二次元|日系|Q版|手绘风|赛璐璐|油画风|水彩风|素描|像素画|\b(?:anime|chibi|cartoon|sketch)\b/iu
const technical =
  /流程|架构|拓扑|框图|状态机|时序|用例|泳道|主外键|外键|数据流|思维导图|职责划分|关系图|示意图|结构图|原理图|电路图|统计图|图表|柱状图|折线图|饼图|甘特图|函数图|坐标系|散点图|平面图|路线图|界面原型|线框图|组织图|模块图|分层图|调用链|依赖关系|节点|连线|转移条件|基数|一对多|多对多|一对一|之间的?联系|的关系|的过程|步骤|层级|头像上传|上传头像|[→⇄]|[-=]>|\b(?:uml|er|erd|dfd|flowchart|diagram|chart|schema|graph|workflow|mind\s*map|architecture|wireframe)\b/iu
const contextOnly =
  /系统|数据库|业务|教材|论文|课设|需求文档|图纸|附件|材料|表结构|实体|模块|接口|数据表|登录|注册|审批|管理平台|截图|代码|文字说明|提示词|教程|文案|\b(?:system|database|api|code|tutorial|prompt)\b/iu
const conversation =
  /^(?:请问|讲讲|说一下|你觉得|你认为|我想知道|为什么|怎么|如何|能不能|能否|可不可以|你能|你会|是否|会不会|什么时候|什么是|能画|可以画|帮我看看|给我讲|我想了解|我想问|请告诉我|有没有|讨论|聊聊|谢谢|你好|(?:请|请你|请帮我|帮我)?(?:介绍|解释|分析|评价|评估|检查|审查|说说|描述|教我|告诉我|列出|比较|推荐))|(?:怎么|如何)(?:画|生成|使用|绘制|修改|设计|制作)|什么(?:颜色|意思)|多少(?:层|条|个)|怎么样|好不好|区别|支持吗|难不难|是什么|为什么|行不行|可以吗|能画吗|(?:吗|呢)[。！!\s]*$|[?？]\s*$|^(?:how|what|why|when|can you|could you|do you|explain|describe|review|compare)\b/iu
const noDrawing =
  /(?:别|不要|不用|不使用|禁用)自由绘图|(?:暂时|先|暂)不(?:改|动|画)|^(?:请)?(?:不要|先别|暂时别|别)(?:再)?(?:改|调整|动)|(?:暂时|暂|先|还)?(?:不要|不必|不想|别|不用|无需|禁止|不需要|先不|暂不)(?:再|直接|帮我|给我|继续|动手)?(?:画|生成|创作|出图|绘制|改图|重画|用自由绘图)|只(?:想|需要|要|用)?(?:回答|说明|讨论|分析|解释|建议|文字|回复|给.{0,4}提示词)|\b(?:do not|don't|never)\s+(?:draw|generate|paint|create)\b/iu
const editing =
  /选中|选区|当前(?:的)?(?:图|画|路径|节点)|这(?:个|些|几条)路径|这[张幅个](?:图|插画|头像|照片)|原图|已有|上一[张幅]|刚才那|在(?!自由画布|画布上画).{1,12}(?:上|里|中)(?:再)?(?:加|补|画)|(?:把|将).{0,32}(?:改|换|变|移|调|删|涂|染|做成|画成)|改成|改为|换成|变成|涂成|染成|换色|改色|其[他余]不变|^(?:(?:请|请你|请帮我|帮我)\s*)?(?:修改|调整|添加|新增|去掉|删除|换|改|补|加|移动|保留|沿用|重画|重绘|照着)|\b(?:selected|existing|recolou?r|change|edit|replace|remove|add|this drawing)\b/iu
const revision =
  /改|换|加|补|调|去掉|移除|删|取消|不要|戴|变|保留|放大|缩小|移动|移到|往[上下左右]|翻转|旋转|重绘|重画|画上|画出|再画|画成|做成|再[深浅长短大亮小]|[深浅长短大亮小]一点|眨眼|微笑|(?:背景|表情|发型|头发)(?:要|用|为|稍微|再|更)|^(?:透明|[红橙黄绿蓝紫粉黑白]色)(?:背景|头发)?[。！!\s]*$|#[0-9a-f]{6}|\b(?:change|add|remove|replace|make it|move|resize|recolou?r)\b/iu
const drawing =
  /^(?:(?:请|你|给我|帮我|我想|我要|想要|我想让你|再|重新|直接|试着|自由|用AI|在(?:自由)?画布上?|新建|另外|另|单独|please)\s*)*(?:画(?!布|面|法|风|质)|绘制|创作|绘一|绘出|描绘|draw\b|paint\b|sketch\b|illustrate\b)/iu
const creation =
  /生成|创建|设计|制作|来[一张个幅]|做[一个张幅]|想要|画一|画个|画张|绘制|创作|\b(?:create|make|generate|design|draw|paint)\b/iu
const subject =
  /一[只头匹朵棵座艘辆枚位束尾盏幢栋轮片群]|(?:风景|海景|夜景|园景|猫咪|小猫|小狗|鲸鱼|蓝鲸|兔子|小鸟|蝴蝶|熊猫|狐狸|恐龙|小熊|小鱼|大树|小花|玫瑰|向日葵|城堡|山水|雪山|星空|落日|日落|少女|男孩|女孩|公主|魔女|机器人|水壶)|(?:画|绘制)(?:个|一个|张|一张)?(?:猫|狗|鸟|鱼|花|树|月亮|太阳|房子|汽车|龙)(?:[，。！,\s]|$)/u
const newPicture =
  /(?:另(?:外)?|新建|单独|独立|重新开始)(?:再|一[张幅个])?(?:画|生成|绘制|创作|做)|(?:新建|另起)(?:一[张幅个])?(?:图|画|插画)|\bnew (?:drawing|illustration|picture)\b/iu
const explicit = /^(?:请)?(?:自由绘图|自由绘制|自由画|矢量插画|自由创作)\s*[：:，,]\s*/u

export function artworkDiscussion(text: string) {
  const prompt = text.trim().replace(explicit, '').trim()
  const instruction = prompt.replace(/[，,。；;]\s*(?:不要|不用|别)画(?:背景|边框|文字|水印|阴影|高光)/gu, '')
  return conversation.test(prompt) || noDrawing.test(instruction) || asksForCritique(prompt)
}

// Ordinary chat deliberately omits vector geometry. Answer a direct count
// from the current preview, without asking a model to infer it from history.
export function asksPreviewPathCount(text: string) {
  return /^(?:请问|帮我数一下|告诉我)?(?:这[张幅个](?:图|画|插画)|当前预览|预览图|图)?(?:里|中|上)?(?:一共|总共|共有|共)?有?(?:多少|几)条?(?:可编辑的?)?(?:矢量)?路径[？?。！!\s]*$/u.test(
    text.trim(),
  )
}

export function illustrationIntent(text: string, context: Context): IllustrationIntent | undefined {
  if (context.blocked) return
  const clean = text.trim()
  const forced = explicit.test(clean)
  const prompt = clean.replace(explicit, '').trim()
  if (!prompt || artworkDiscussion(clean)) return
  if (
    /写实照片|真人照片|(?:复现|照着|根据|参照|参考|仿照)(?:这张|原|上面|上传的)?(?:图|照片|附件)|(?:写|输出|提供|给我).{0,10}(?:代码|教程|提示词|文案)/iu.test(
      prompt,
    )
  )
    return

  // A deliberate mode choice supports terse subjects without a drawing verb.
  if (forced && !context.preview) return 'create'
  if (
    diagramMentions(prompt).length ||
    technical.test(prompt) ||
    readDrawingRequest(prompt)?.collection ||
    /(?:一套|全套|整套|成套|所有|全部|多张)(?:的|课设|各类|标准|\s)*图/u.test(prompt)
  )
    return
  const art = artwork.test(prompt)
  const draw = drawing.test(prompt)
  const create = draw || creation.test(prompt)
  const separate = newPicture.test(prompt)
  if (context.preview === 'other') return
  if (
    /(?:教程|文案|提示词|代码|界面|功能需求|设计思路|使用方法|头像管理|头像框|生成器|编辑器|按钮布局|页面布局|海报设计方案|文档|需求分析|操作说明|使用说明|设计规范)/u.test(
      prompt,
    )
  )
    return
  if (context.preview && !separate) {
    if (
      /^.{0,10}(?:改得|改的|画得|画的|觉得|满意|挺好|不错|可以了|算了)[^，。！,;]{0,18}[。！!\s]*$/u.test(
        prompt,
      )
    )
      return
    if (context.preview === 'avatar') return revisesAvatar(prompt) ? 'reviseAvatar' : undefined
    if (contextOnly.test(prompt) && !art) return
    if (revision.test(prompt) || /在.{1,14}(?:旁边|左边|右边|上面|下面|里|上|下)画/u.test(prompt))
      return 'revise'
    return
  }
  if (!separate && (editing.test(prompt) || context.selection)) return
  if (context.continuing && !draw && !separate) return
  if (contextOnly.test(prompt) && !art) return
  if (/(?:快速|标准|模板)\s*(?:Q版)?头像|头像模板/iu.test(prompt) && wantsAvatar(prompt)) return 'avatar'
  if (wantsAvatar(prompt)) return 'create'
  const briefArt =
    context.freeCanvas &&
    /^(?:一[张幅个]|[\p{Script=Han}a-z]{0,20}(?:插画|图标|贴纸|海报|头像|吉祥物|壁纸|logo)(?:[，,。！]|$))/iu.test(
      prompt,
    )
  if (
    art &&
    (create || style.test(prompt) || briefArt) &&
    !/功能介绍|设置页|工具栏|使用方法|管理页|上传页/u.test(prompt)
  )
    return 'create'
  if (!create) return
  if (
    /^(?:一[张幅个]?|个)?(?:图|图形|图像|图片|东西|画|作品|给我看)?[。！!\s]*$/u.test(
      prompt.replace(drawing, ''),
    )
  )
    return
  if (subject.test(prompt) || style.test(prompt) || /用自由绘图/u.test(prompt)) return 'create'
  // Reserve one short semantic decision for unknown subjects. Never send
  // an existing diagram, history, selection or attachment to this classifier.
  if (
    !context.continuing &&
    !context.preview &&
    prompt.length <= 600 &&
    (draw ||
      /^(?:请|帮我|给我|我想)?(?:生成|制作|设计|创建|来一|做一|create\b|make\b|generate\b|design\b)/iu.test(
        prompt,
      ))
  )
    return 'classify'
}

export function freeArtIntent(text: string, freeCanvas: boolean, preview = false) {
  const intent = illustrationIntent(text, { freeCanvas, preview: preview ? 'art' : undefined })
  return intent === 'create' || intent === 'revise' ? intent : undefined
}
