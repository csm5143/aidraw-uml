<p align="center"><a href="README.md">简体中文</a> · <strong>English</strong></p>

<h1 align="center">AIdraw Studio</h1>

<p align="center"><strong>Turn coursework requirements into editable UML diagrams</strong><br>Start with a prompt or attachment, refine it in chat, and edit on the canvas.</p>

<p align="center">
  <a href="#quick-start">Quick start</a> ·
  <a href="#draw-with-ai">Draw with AI</a> ·
  <a href="#diagram-types">Diagram types</a> ·
  <a href="LICENSE">MIT License</a>
</p>

<p align="center">
  <a href=".github/assets/workspace.webp"><img src=".github/assets/workspace.webp" width="1000" alt="The AI-generated lab equipment lending activity diagram on the canvas next to its original chat"></a>
  <br><sub>Lab equipment lending · AI chat and the saved activity diagram · Click to enlarge</sub>
</p>

## Quick start

You’ll need Git and **Node.js 22.13 or later**.

```sh
git clone https://github.com/csm5143/aidraw-uml.git
cd aidraw-uml
npm ci
npm run dev
```

Open the [local editor](http://127.0.0.1:5173/). You can draw, save, and export without an API key. To try a built-in example, open **图纸库 → 模板** (Diagram Library → Templates). The editor interface is currently in Simplified Chinese.

## Draw with AI

```mermaid
flowchart LR
    Input["Prompt or attachment"] --> Draft["AI drafts the diagram"]
    Draft --> Review["Review the preview"]
    Review --> Apply["Apply and export"]
    Review -.->|Refine in the same chat| Draft
```

Open **设置 → 模型** (Settings → Model) and enter a Chat Completions-compatible API URL, model ID, and API key. You can drop PDF, DOCX, or Markdown files into the chat. Image references require a model that accepts image input.

To reconnect a line, select it on the canvas and describe the new source or target. To draft a set from the same material, start with `请生成一整套 UML 图` (generate a complete UML diagram set), then list the required diagram types and what each should cover. Review the previews and save them as a group.

<details>
<summary>Read the screenshot prompt in English</summary>

> Draw a swimlane activity diagram for lab equipment lending. In the student lane, the initial flow and the path for submitting missing documents converge at a merge before the student submits the request. The administrator checks the request. If documents are missing, return to the student lane. Otherwise, issue the equipment and inspect it on return. The asset system updates inventory if the equipment is intact, or opens a repair ticket if it is damaged. Merge the two paths, then close the loan record.

</details>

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
