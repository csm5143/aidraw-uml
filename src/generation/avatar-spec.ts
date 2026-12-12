import { z } from 'zod'
import { diagramMentions } from './ai-diagram-intent'

const color = z.string().regex(/^#[0-9a-f]{6}$/i)
export const avatarSpec = z
  .object({
    title: z.string().trim().min(1).max(60),
    hair: color,
    eyes: color,
    skin: color,
    outfit: color,
    accent: color,
    background: color.or(z.literal('transparent')),
    hairstyle: z.enum(['long', 'bob', 'twintails', 'short', 'waves']),
    bangs: z.enum(['swept', 'straight', 'parted']),
    expression: z.enum(['smile', 'grin', 'pout', 'wink', 'sleepy', 'surprised', 'calm']),
    ears: z.enum(['human', 'cat', 'bunny', 'elf']),
    headwear: z.enum(['none', 'lace', 'beret']),
    clip: z.enum(['none', 'bow', 'stars', 'flower', 'cross']),
    clothing: z.enum(['sailor', 'hoodie', 'maid', 'sweater']),
    glasses: z.boolean(),
    ahoge: z.boolean(),
    sparkles: z.boolean(),
    tilt: z.number().min(-8).max(8),
  })
  .strict()

export type AvatarSpec = z.infer<typeof avatarSpec>
export const avatarAnswer = z.object({ action: z.literal('avatar'), spec: avatarSpec }).strict()
export const avatarRequest = z.object({ base: avatarSpec.optional() }).strict()

// Keep ordinary diagrams about avatars and discussion of an existing portrait
// on the usual diagram/chat routes.
export function wantsAvatar(text: string) {
  const prompt = text.trim()
  if (
    !prompt ||
    diagramMentions(prompt).length ||
    /^(?:如何|怎么|为什么|请问|介绍|解释|分析|评价|检查|把|将|修改|调整)|(?:不要|别|不想|不用)(?:再)?(?:画|生成)|上传头像|头像上传|头像框|头像管理|写实|真人照片|怎么画|怎么生成|如何画|如何生成/u.test(
      prompt,
    )
  )
    return false
  const anime = /动漫|卡通|二次元|Q版|日系|漫画|chibi|anime/iu.test(prompt)
  const subject =
    /头像|大头照|半身像|anime (?:portrait|avatar)|chibi/iu.test(prompt) ||
    (anime && /女孩|少女|男孩|少年|人物|角色|猫娘/u.test(prompt))
  return (
    subject &&
    (/画|绘制|生成|创建|设计|做|来一|想要|draw|create|make|generate/iu.test(prompt) ||
      (anime && !/[?？]|(?:换|改)(?:成|为)|是什么|怎么样|能不能|可以吗/u.test(prompt)))
  )
}

export function revisesAvatar(prompt: string) {
  return (
    !diagramMentions(prompt).length &&
    !/^(?:怎么|如何|为什么|介绍|解释|分析|评价|检查|先别|不要改动)|只(?:看|问|讨论)|什么颜色/u.test(
      prompt.trim(),
    ) &&
    /改|换|加|调|去掉|移除|删|取消|不要|戴|变|保留|再[深浅长短大亮小]|颜色|头发|发型|表情|背景|眼睛|发饰|眼镜|刘海|马尾|眨眼|闭眼|微笑|嘟嘴|歪头|change|remove|switch|add/iu.test(
      prompt,
    )
  )
}

export const avatarInstructions = [
  '你是 Q 版日系动漫头像的美术设计师。按用户描述为一位原创角色设计正面半身矢量头像。只输出一个 JSON 对象。禁止输出代码、坐标、路径或说明文字。',
  '新建时给出全部字段。若有 base，返回仅包含本轮要求改动字段的 JSON，保留其余造型与颜色。颜色必须是 #RRGGBB，取中间色，阴影高光由程序绘制。配色协调，眼睛明亮，点缀色与头发有区分。明确色值和要求优先。',
  'title 为简短中文作品名。hair 发色、eyes 虹膜色、skin 肤色、outfit 衣服主色、accent 蝴蝶结和发饰色、background 背景色（无背景填 transparent）。',
  'hairstyle: long 长直发、bob 波波头、twintails 双马尾、short 短碎发、waves 长卷发。bangs: swept 斜刘海、straight 齐刘海、parted 中分。expression: smile 微笑、grin 开心露嘴、pout 嘟嘴、wink 眨眼、sleepy 困倦、surprised 惊讶、calm 平静。',
  'ears: human/cat/bunny/elf。headwear: none/lace 女仆蕾丝发箍/beret 贝雷帽。clip: none/bow 蝴蝶结/stars 星星/flower 花/cross 交叉发夹。clothing: sailor 水手服/hoodie 连帽衫/maid 女仆装/sweater 高领毛衣。',
  'glasses 圆眼镜、ahoge 呆毛、sparkles 背景星点均为布尔值。tilt 是 -8 到 8 的轻微歪头角度，正值向画面右侧。默认不戴眼镜。不要输出额外字段。',
].join('\n')

export function readAvatarSpec(payload: unknown, base?: AvatarSpec): AvatarSpec {
  if (!base) return avatarSpec.parse(payload)
  const patch = avatarSpec.partial().parse(payload)
  if (!Object.keys(patch).length) throw Error('头像修改缺少需要变更的字段。')
  return avatarSpec.parse({ ...base, ...patch })
}
