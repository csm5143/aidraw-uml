# AIdraw Studio

**面向课设和毕业设计的开源 UML 编辑器。** 用文字或附件生成可编辑的 UML 图，在同一对话里逐步修改，也能直接在画布上拖拽、连线和排版。

**简体中文** · [English](README.en.md)

[快速开始](#快速开始) · [AI 画图](#ai-画图) · [支持的图种](#支持的图种) · [反馈问题](https://github.com/csm5143/aidraw-uml/issues)

## 快速开始

需要 Git 和 **Node.js 22.13 或更新版本**。

```sh
git clone https://github.com/csm5143/aidraw-uml.git
cd aidraw-uml
npm ci
npm run dev
```

打开 [本机工作台](http://127.0.0.1:5173/)。手动画图、保存和导出无需 API Key。想先看看效果，可从「图纸库 → 模板」打开示例。

![AIdraw Studio 工作台，画布上打开了带泳道的报修活动图](.github/assets/workspace.webp)

## AI 画图

1. 打开「设置 → 模型」，填写兼容 Chat Completions 的 API 地址、模型 ID 和 API Key，点「测试连接」后保存。
2. 在右侧「AI 画图」描述需求，或拖入 PDF、DOCX、Markdown 等材料。用图片作参考时，需要支持图像输入的模型。
3. 预览后继续用自然语言修改。要改某根线，可以先在画布上选中它，再说明新的起点或终点，核对后应用。

**可以先试这句**

> 为宿舍报修画一张带泳道的活动图。学生提交报修，系统检查信息，缺失就退回补充，信息齐全后派给维修员。维修员完成维修并回填结果。

同一份课设需要多张图时，可以在一条消息里列出图种和范围，逐张预览后保存为一组。较长的对话会整理早期消息中的项目规则和图纸约束，方便接着改。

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
