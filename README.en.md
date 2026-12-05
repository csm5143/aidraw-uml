<p align="center"><a href="README.md">简体中文</a> · <strong>English</strong></p>

<h1 align="center">AIdraw Studio</h1>

<p align="center"><strong>Turn coursework requirements into editable UML, E-R, and data flow diagrams</strong><br>Start with a prompt or attachment, review and revise in chat, and edit on the canvas.</p>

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

Open **设置 → 模型** (Settings → Model), select a provider, enter your API key, and click **测试并保存** (Test and save). Each preset fills in the endpoint and default model. Use **自定义接口** (Custom endpoint) to enter a Chat Completions-compatible URL and model ID. You can drop PDF, DOCX, or Markdown files into the chat. Image references require a model that accepts image input.

To reconnect a line, select it on the canvas and describe the new source or target. To draft a set from the same material, start with `请生成一整套 UML 图` (generate a complete UML diagram set), then list the required diagram types and what each should cover. Review the previews and save them as a group.

### v0.24.0-alpha.2 workbench update

- Preview shape libraries in the left sidebar, select the ones you need, and keep that selection between sessions. Double-click a shape to edit its text or either end of an E-R connector to enter a cardinality.
- Double-click the zoom percentage in the top toolbar to enter an exact value. The folder icon in the bottom bar switches drawings, and each drawing tab has its own menu.
- Drag or resize the floating AI chat. The drawing library, settings, export preview, and menus use short transitions and respect the system’s reduced-motion preference. Compare optimized routes with the original at the same pan and zoom.

### v0.24.0-alpha.1 preview

- **Recreate an editable diagram from an image.** Upload a coursework diagram and send it. AIdraw checks names, connections, and arrow directions against the image. The preview flags details to confirm, and you can make local edits in chat before saving. AIdraw recalculates node positions and routes.
- **Frameless use cases and coursework layouts.** New AI-generated use case diagrams are frameless by default. Main and supporting use cases occupy separate columns, with `«include»` and `«extend»` based on the described behavior. Function structure diagrams support vertical labels, and layered architecture diagrams group components and show calls across layers.
- **Review and edit in the same chat.** Review the entire drawing or a selection. Locate findings on the canvas and preview supported suggestions. AIdraw checks the diagram version before applying an edit, and you can undo it afterward. Sequence edits can target messages and branches. State machine edits can update transition triggers, guards, and effects.
- **Split diagrams or narrow the scope.** Break down a data flow diagram by process and check each child diagram against the parent inputs and outputs. Preview an E-R relationship overview and separate attribute sheets. If generation exceeds the diagram limit, ask for a split plan or specify the core scope for the current turn.
- **Manage rules and repair drafts.** When the chat has remembered rules, open Conversation History and expand Rules and Memory to view, correct, or withdraw them. When a state machine or DFD draft has an error in a supported field, AIdraw can ask the model to patch that field and validate the result again.
- **Check coverage against the brief.** The preview checks explicitly stated DFD directions, E-R attribute owners, and endpoint cardinalities. When the diagram has a single valid target for a missing item, you can fill it in the preview and confirm before saving or applying the change.

<details>
<summary>Read the screenshot prompt in English</summary>

> Draw a swimlane activity diagram for lab equipment lending. In the student lane, the initial flow and the path for submitting missing documents converge at a merge before the student submits the request. The administrator checks the request. If documents are missing, return to the student lane. Otherwise, issue the equipment and inspect it on return. The asset system updates inventory if the equipment is intact, or opens a repair ticket if it is damaged. Merge the two paths, then close the loan record.

</details>

<details>
<summary>Environment variables and data storage</summary>

You can also copy <a href=".env.example"><code>.env.example</code></a> to <code>.env.local</code> and enter your model settings there. Settings saved in the editor take precedence. The local server stores the API key in <code>.env.aidraw-model.local</code>, which Git ignores.

Diagrams and chats are stored in your browser. When you use AI, relevant messages, attachments, and diagram context may be sent to the model provider you configure. The local AI endpoint is available with <code>npm run dev</code> or, after a build, with <code>npm run preview</code>.

Local diagnostics record the diagram type, attempt outcomes, error codes, elapsed time, and token counts reported by the provider. Use <code>npm run ai:stats</code> to summarize them. The summary counts successful repairs separately from clarification and local fallback.

</details>

## Diagram types

- **Structural** — Class, object, component, composite structure, deployment, package, and profile
- **Behavioral** — Use case, activity, and state machine
- **Interaction** — Sequence and communication
- **Data modeling and analysis** — Chen and crow's-foot E-R diagrams, and layered data flow diagrams (DFDs)
- **System design** — function structure diagrams and layered system architecture diagrams

All listed diagram types can be drawn by hand or drafted with AI. AIdraw is a preview release focused on common coursework workflows.

## Editing and export

- **Canvas editing** — Draw and reconnect lines, align and distribute shapes, add freehand annotations, and undo or redo edits.
- **Diagram management** — Work across tabs and keep drafts and templates in your local diagram library.
- **Export** — Export PNG or SVG, with report formatting options for SVG. Save one editable drawing as `.aidraw.json` or back up a set as `.aidraw-project.json`.

## Development

Built with React, TypeScript, Vite, and AntV X6. After installing dependencies, run `npm test` for automated tests and `npm run build` to build the app.

Bug reports with reproduction steps and feature requests are welcome. [GitHub Issues](https://github.com/csm5143/aidraw-uml/issues)

Released under the [MIT License](LICENSE).
