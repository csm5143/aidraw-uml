import { GENERATION_LIMITS } from './spec'

// Transport-independent instructions for a future provider; no model call or credentials here.
export function generationInstructions() {
  return `生成 UML 用例图结构，协议 UseCaseSpec v1。仅返回一个完整 JSON 对象，不含坐标、样式、引擎数据或额外字段。
字段：specVersion:1；title:string；actors:[{id,name}]；usecases:[{id,name}]；relations:[{kind,source,target}]；assumptions:string[]。
数量：参与者 1～${GENERATION_LIMITS.actors}、用例 1～${GENERATION_LIMITS.usecases}、关系最多 ${GENERATION_LIMITS.relations}；名称非空且最多 100 字符；编号唯一，引用必须存在，不连接自身。
参与者是边界外的人、组织或外部系统。用例是系统向参与者提供的目标或能力，不用关系箭头串操作步骤。
association 仅从参与者指向用例，绘制为无箭头实线。include 从主用例指向被包含用例，表示每次执行需要的共同行为。extend 从条件扩展用例指向基础用例，不颠倒。generalization 从具体指向一般，两端同为参与者或同为用例。
没有需求依据时不强加 include/extend/泛化，不把所有用例机械地 include 登录；登录也可能是前置条件。不得擅加支付、物流或外部服务。未知业务写入 assumptions，不能伪装成已确认事实。
不删除超限内容凑数量；超限应先缩小需求范围。结果必须经过 validateSpec、compileSpec 和 validateDiagram，校验通过后仅进入候选预览。不能直接修改当前图、图纸 ID、历史或本机存档。`
}
