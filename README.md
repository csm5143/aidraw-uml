<p align="center"><strong>简体中文</strong> · <a href="README.en.md">English</a></p>

<h1 align="center">AIdraw Studio</h1>

<p align="center"><strong>从课设需求到可编辑的 UML 图</strong><br>用文字或附件起稿，在同一个对话里微调，也可以直接编辑画布。</p>

<p align="center">
  <a href="#快速开始">快速开始</a> ·
  <a href="#ai-画图">AI 画图</a> ·
  <a href="#支持的图种">支持的图种</a> ·
  <a href="LICENSE">MIT 许可证</a>
</p>

<p align="center">
  <a href=".github/assets/workspace.webp"><img src=".github/assets/workspace.webp" width="1000" alt="实验室设备借还活动图，左侧为图形库，中间为已应用的画布，右侧保留 AI 对话"></a>
  <br><sub>实验室设备借还 · AI 对话与已保存的活动图 · 点击查看大图</sub>
</p>

## 快速开始

需要 Git 和 **Node.js 22.13 或更新版本**。

```sh
git clone https://github.com/csm5143/aidraw-uml.git
cd aidraw-uml
npm ci
npm run dev
```

打开 [本机工作台](http://127.0.0.1:5173/)。手动画图、保存和导出无需 API Key。想先看看效果，可从「图纸库 → 模板」打开示例。

## AI 画图

```mermaid
flowchart LR
    Input["描述需求或上传附件"] --> Draft["AI 生成草稿"]
    Draft --> Review["预览并核对"]
    Review --> Apply["应用到画布并导出"]
    Review -.->|在同一对话里微调| Draft
```

先在「设置 → 模型」填写兼容 Chat Completions 的 API 地址、模型 ID 和 API Key。右侧对话支持拖入 PDF、DOCX、Markdown 等材料。使用参考图片时，选择支持图像输入的模型。

要改某根线，可以先在画布上选中它，再告诉 AI 新的起点或终点。一份材料需要多张图时，可在一条消息里列出图种和范围，逐张预览后保存为一组。

<details>
<summary>查看截图中的起稿提示词</summary>

> 画「实验室设备借还」泳道活动图。学生泳道中，初始和补交材料都先经过同一个合并节点，再提交借用申请。管理员审核：缺资料时回学生泳道补交，齐全则发放设备，归还时检查设备。资产系统按完好或损坏更新库存或创建维修单，汇合后关闭借用单。

</details>

<details>
<summary>环境变量与数据存放</summary>

也可复制仓库里的 <a href=".env.example"><code>.env.example</code></a> 为 <code>.env.local</code> 并填写模型配置。界面保存的配置优先，密钥由本机服务写入 Git 忽略的 <code>.env.aidraw-model.local</code>。

图纸和对话保存在当前浏览器。使用 AI 时，相关消息、附件与图纸上下文可能发给你配置的模型服务。要使用本机 AI 接口，请运行 <code>npm run dev</code> 或构建后运行 <code>npm run preview</code>。

</details>

## 支持的图种

- **结构图** — 类图、对象图、组件图、组合结构图、部署图、包图、轮廓图
- **行为图** — 用例图、活动图、状态图
- **交互图** — 时序图、通信图

这些图种可手工绘制，也可用 AI 起稿。项目目前处于预览阶段，覆盖课设常见画法。

## 画布与导出

- **画布编辑** — 自由连线和端点重接、图形对齐与分布、手绘标注、撤销和重做。
- **整理图纸** — 多图标签、图纸库、本机草稿与模板。
- **提交作业** — 导出 PNG、SVG，或保存为可重新打开的 `.aidraw.json`。使用 `.aidraw-project.json` 备份多张图纸。

## 开发

使用 React、TypeScript、Vite 和 AntV X6。安装依赖后，运行 `npm test` 执行自动化测试，运行 `npm run build` 构建。

欢迎提交可复现的错误报告与功能建议。[GitHub Issues](https://github.com/csm5143/aidraw-uml/issues)

本项目采用 [MIT 许可证](LICENSE)。
