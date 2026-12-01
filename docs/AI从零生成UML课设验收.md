# AI 从零生成 UML 课设验收

实验室设备借还课设覆盖借用申请、教师审批、设备借出、逾期登记、归还验收和异常责任认定。题目从公开的设备借用制度改编，增加了课设所需的类、关系和交互范围。图形与关系记法参照 UML 2.5.1。[山东大学新闻传播学院设备借用制度](https://www.jc.sdu.edu.cn/info/1361/10624.htm) · [OMG UML 2.5.1](https://www.omg.org/spec/UML/2.5.1)

从空白画布分别发起五种图的真实对话请求。每张图使用同一份业务题目和图种约束。最终轮补充了可核对的验收条件，包括七个领域类的名单、验收动作及分支必须分开、独立结束的状态及消息方向。没有人工修改图元或折点。

[整套可编辑文件](../work/qa/ai-equipment-coursework/replay-verify-release.aidraw-project.json) 可从 AIdraw 图纸库导入。SVG 可直接查看。

| 图种 | 主要业务检查 | SVG |
| --- | --- | --- |
| 用例图 | 核对四个角色的直接目标、异常职责以及条件关系 | [用例图](../work/qa/ai-equipment-coursework/replay-verify-release-usecase.svg) |
| 活动图 | 逐条跟踪拒绝、使用异常、按期、逾期、验收通过和验收异常的路径，核对逾期登记、验收、书面说明与认定顺序 | [活动图](../work/qa/ai-equipment-coursework/replay-verify-release-activity.svg) |
| 类图 | 核对七个类、六条关联及每条关系两端的多重性 | [类图](../work/qa/ai-equipment-coursework/replay-verify-release-class.svg) |
| 状态图 | 核对八个业务状态、异常入口、销账条件、逾期登记及终止去向 | [状态图](../work/qa/ai-equipment-coursework/replay-verify-release-state.svg) |
| 时序图 | 核对四条生命线及验收前、正常、异常三个片段内的消息方向和顺序 | [时序图](../work/qa/ai-equipment-coursework/replay-verify-release-sequence.svg) |

五张交付图的图形包围框重叠、连线路径重叠、线间交叉、连线穿过无关图形、UML 检查提示及课设业务错误均为零。时序图中横向消息与竖直生命线的交点属于记法本身。浏览器中五张图均通过整套回读、X6 渲染、SVG 和两倍 PNG 导出，测得文字重叠为零。查看 [同一 AI 结构复排后的逐图指标](../work/qa/ai-equipment-coursework/replay-verify-release.json)。

## 生成链路对照

| 指标 | 基线 | 优化后的末轮 |
| --- | ---: | ---: |
| 首轮输入 token 合计 | 13,104 | 3,239 |
| 模型调用次数 | 9 | 5 |
| 成功返回结构的图 | 2 / 5 | 5 / 5 |
| 五次顺序请求耗时合计 | 30.12 秒 | 9.52 秒 |

耗时包含本机接口与模型响应，不含最后的画布编译或导出。末轮图纸编译用时 2–413 毫秒。原始题目相同，末轮增加了上表所述的细化验收条件，模型输出和延迟有波动。末轮状态图曾多出一个无连线的空白终止符，随后由程序归一化并用同一结构重放。更新后再跑一次真实状态图请求，首轮通过。

- 明确的新建图指令只发送所需图种的规则，版本和可确定的图种字段由程序补齐。记录首轮、快速修复和兜底修复的耗时、token 和校验结果。
- 类图让模型先写「每份 A 对应几份 B」，由代码换算到正确端点。方法参数数组可归一化为签名文本。状态图保留命名状态，拒绝无法从初始节点到达的业务状态，并清理无连接的空白终止符。
- 对有排版问题的候选图，程序按实际连线比较替代布置。活动图可重排步骤、就近放置独立分支的终点。状态图尝试按来源位置排列同层节点。类图尝试关系连接顺序和拓扑位置。排版重放无需调用模型。

[基线记录](../work/qa/ai-equipment-coursework/baseline.json) · [中间轮](../work/qa/ai-equipment-coursework/verify-acceptance.json) · [末轮记录](../work/qa/ai-equipment-coursework/verify-release.json) · [状态图追加复测](../work/qa/ai-equipment-coursework/verify-state-normalization.json)

可通过 `node tests/ai-coursework-audit.mjs verify-release` 重跑真实接口，通过 `node tests/ai-coursework-audit.mjs replay-verify-release` 使用保存的结构重放排版。统计结果覆盖这套课设。更密集或业务条件含糊的输入仍可能需要澄清、拆图或排版微调。
