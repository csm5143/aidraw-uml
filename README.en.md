# AIdraw Studio

**An open-source UML editor for coursework and capstone projects.** Turn a prompt or an attachment into an editable UML diagram, refine it in the same chat, and adjust shapes and connectors directly on the canvas.

[简体中文](README.md) · **English**

[Quick start](#quick-start) · [Draw with AI](#draw-with-ai) · [Diagram types](#diagram-types) · [Report an issue](https://github.com/csm5143/aidraw-uml/issues)

## Quick start

You’ll need Git and **Node.js 22.13 or later**.

```sh
git clone https://github.com/csm5143/aidraw-uml.git
cd aidraw-uml
npm ci
npm run dev
```

Open the [local editor](http://127.0.0.1:5173/). You can draw, save, and export without an API key. To try a built-in example, open **图纸库 → 模板** (Diagram Library → Templates). The editor interface is currently in Simplified Chinese.

![AIdraw Studio showing a repair request activity diagram with swimlanes](.github/assets/workspace.webp)

## Draw with AI

1. Open **设置 → 模型** (Settings → Model). Enter a Chat Completions-compatible API URL, model ID, and API key. Select **测试连接** (Test connection), then save.
2. Describe your diagram in **AI 画图** (AI Drawing), or drop in a document such as a PDF, DOCX, or Markdown file. Image references require a model that accepts image input.
3. Review the preview and continue refining it in chat. To reconnect a line, select it on the canvas, describe the new source or target, then review and apply the change.

**Try this prompt**

> 画一张带泳道的活动图。Model dorm repairs with three swimlanes: student, system, and technician. The student files a request. The system asks for missing details and assigns complete requests to the technician, who carries out the repair and records the result.

The opening sentence means “Draw an activity diagram with swimlanes.” To trigger a batch, start with `请生成一整套 UML 图` (generate a complete UML diagram set), then list the required diagram types and their scope. You can review each preview and save the diagrams as a group. In longer chats, AIdraw summarizes earlier requirements and diagram constraints so you can keep working on the same project.

<details>
<summary>Environment variables and data storage</summary>

You can also copy <a href=".env.example"><code>.env.example</code></a> to <code>.env.local</code> and enter your model settings there. Settings saved in the editor take precedence. The local server stores the API key in <code>.env.aidraw-model.local</code>, which Git ignores.

Diagrams and chats are stored in your browser. When you use AI, relevant messages, attachments, and diagram context may be sent to the model provider you configure. The local AI endpoint is available with <code>npm run dev</code> or, after a build, with <code>npm run preview</code>.

</details>

## Diagram types

- **Structural** — Class, object, component, composite structure, deployment, package, and profile
- **Behavioral** — Use case, activity, and state machine
- **Interaction** — Sequence and communication

All listed diagram types can be drawn by hand or drafted with AI. AIdraw is a preview release focused on common coursework workflows.

## Editing and export

- **Canvas editing** — Draw and reconnect lines, align and distribute shapes, add freehand annotations, and undo or redo edits.
- **Diagram management** — Work across tabs and keep drafts and templates in your local diagram library.
- **Export** — Use PNG or SVG in a report, save an editable `.aidraw.json` file, or back up multiple diagrams in an `.aidraw-project.json` file.

## Development

Built with React, TypeScript, Vite, and AntV X6. After installing dependencies, run `npm test` for automated tests and `npm run build` to build the app.

Bug reports with reproduction steps and feature requests are welcome. [GitHub Issues](https://github.com/csm5143/aidraw-uml/issues)

Released under the [MIT License](LICENSE).
