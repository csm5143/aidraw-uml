# UML 结构接入约定

UseCaseSpec v1 适用于 UML 用例图，ActivitySpec v1 处理普通活动流程和泳道，ClassSpec v1 处理类图，SequenceSpec v1 处理时序图，StateSpec v1 处理状态图。起稿在本机完成。

## 用例图生成链路

未来模型输出 UseCaseSpec v1 → decodeSpec / validateSpec → compileSpec（布局与有限绕行）→ validateDiagram → Candidate 独立预览 → 用户保存新图或明确替换 → 原有编辑事务与按图保存。

模型不输出 X6 cell、SVG、XML、坐标、颜色、图纸 ID 或存储命令；不绕过编辑器直接改图。提示词只是第一道约束，所有结果必须经过运行时校验。

UseCaseSpec v1 的字段只有 specVersion、title、actors、usecases、relations、assumptions；拒绝未知字段。角色/用例为 {id,name}，关系为 {kind,source,target}。定义见 src/generation/spec.ts；未来服务提示词由 generationInstructions() 生成，并从同一份 GENERATION_LIMITS 读取数量上限，避免接口和画布各自维护限制。

## 结构和方向

- 1～6 个参与者，1～18 个用例，最多 40 条关系。ID 唯一且引用存在；名称非空，最多 100 字符；不支持自环。
- association 在结构协议中统一参与者→用例，最终绘制为无箭头实线。原图反向关联提取时规范方向，但不修改原图。
- include：主用例→必需的被包含用例。
- extend：条件扩展用例→基础用例。
- generalization：具体→一般，仅同类型两端；结构校验拒绝泛化环。
- include/extend 循环、同名和重复关系只提示核对，不替用户改业务。
- 不把用例图画成操作流程，不把所有用例机械地 include 登录，不擅加支付/物流；未知业务进入 assumptions。

这些检查不能证明业务建模完全正确，也不等于通过完整 UML 标准认证。已有手工图保持源格式兼容，新增生成约束不静默重写旧存档。

## 当前图的增量修改

v0.8 新增内部 ExistingUseCaseDraft：从完整 Diagram 基线读取，既有节点和关系按实际 ID 保留，只把增删改名和新增布局形成候选。采用前校验图纸/revision、会话标记与草稿版本；过期必须重新读取，应用一次事务。它不是新模型协议，也不是通过有损 UseCaseSpec 回读来恢复布局。

当前仅支持单边界用例图。其他图种的结构仍需独立设计；未来模型不能自行填写内部 existingId 来绕过基线白名单或直接执行补丁。

## 现有画布回读（完整重新排版）

extractSpec 仅接收一个无嵌套系统边界，内部用例明确归属，满足 6/18/40 上限。多边界、嵌套、边界外用例或超限均明确拒绝，不截断或展平。提取的是语义结构；手调位置、折点、样式与锁定不会经结构协议还原。预览会说明这一点，默认以新图保留原方案。

## 文档与候选身份

Diagram.id 属于整张图；节点 ID 只需图内唯一。新建、模板、整图复制及导入均分配新图纸 ID；替换和恢复保留当前图纸 ID。候选绑定源图 ID、revision 与会话标记，过期候选必须显式重新确认；切图会销毁当前对话框。迟到生成任务不能落入别的文档。

候选预览使用独立只读编辑器，没有自动保存和编辑工具。仅在用户采用时进入当前事务；替换占一条历史，撤销恢复原图，正常保存继续绑定原图纸 ID。

## 后续模型接入前仍需做的工作

用户明确要求后才选择服务与计费方式、实现取消/超时和错误处理，并补需求文本与结果质量评测。十份内置课设模板是可用起点，不能代表已评测任何模型。当前没有 API Key 输入框、模型 SDK、服务器代理或收费逻辑。

## 活动图起稿链路

ActivitySpec v1 → validateActivity → compileActivity → validateDiagram → 只读预览 → 保存独立新图。字段：specVersion、title、mode、roles、steps；步骤按顺序列出，第一步是入口。动作填写 next，判断填写两个 { guard, target }。引用使用步骤 ID 或固定结束标记 `$end`；表单的 `$next` 由界面解析，不属于正式协议。泳道由角色顺序决定，每步引用角色 ID。拒绝多余字段、非法引用、孤立步骤和没有出口的循环。

生成由程序决定位置、开始/结束和合并节点，沿用现有活动图文件格式。正式协议可供未来模型复用；模型不提供坐标、存档身份或画布指令。

## 类图起稿链路

ClassSpec v1 经 `readClassSpec` 解析，`validateClassSpec` 校验，`compileClass` 生成 Diagram v3，再通过现有只读候选预览另存新图。结构字段只描述类、接口、成员、关系和建模假设。关系中的 `source` 和 `target` 保留输入语义，`wholeEnd` 决定聚合或组合菱形所在的一端。布局由程序选择并存入图纸。字段、限制、错误规则和可直接粘贴的样本见 [v0.14 类图起稿验收](v0.14-类图起稿验收.md)。

## 时序图起稿链路

SequenceSpec v1 经 `readDraftJson` 解析，`validateSequenceSpec` 校验，`compileSequence` 生成 Diagram v3 再预览另存。生命线数组决定从左到右的位置，步骤与分支内的消息数组决定时间顺序。消息以生命线 ID 指定发送者和接收者。单层 `alt` 使用两个分支，`opt` 和 `loop` 使用一个。程序分配消息时间和片段边界。格式和样本见 [v0.15 时序图起稿验收](v0.15-时序图起稿验收.md)。

## 状态图起稿链路

StateSpec v1 经 `readDraftJson` 解析，`validateStateSpec` 校验，`compileState` 生成 Diagram v3，再预览另存。清单描述一个对象在单区域内的生命周期，转移通过 ID 连接状态，分别携带触发、条件和效果。程序分配位置、路径与标注，保留不可达节点并在预览列名。格式和样本见 [v0.16 状态图起稿验收](v0.16-状态图起稿验收.md)。
