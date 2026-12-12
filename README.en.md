<p align="center"><a href="README.md">简体中文</a> · <strong>English</strong></p>

<h1 align="center">AIdraw Studio</h1>

<p align="center"><strong>An open-source AI drawing workbench for coursework and capstone projects</strong><br>Turn prompts, documents, and reference images into editable UML, E-R and data flow diagrams, or flowcharts. Create vector illustrations on a free canvas or collaborate with an AI client over local MCP.</p>

<p align="center">
  <a href="#quick-start">Quick start</a> ·
  <a href="#local-mcp">Local MCP</a> ·
  <a href="#draw-with-ai">Draw with AI</a> ·
  <a href="#free-drawing-and-image-tracing">Free drawing and image tracing</a> ·
  <a href="#release-notes">Release notes</a> ·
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

## Local MCP

An AI client with local MCP support can create drawings in the browser, read your manual edits, and patch the same canvas. The workbench links to this guide under **Settings → About → Local MCP**.

After running `npm ci`, add a stdio server to your client. Replace the example path with the absolute path to your checkout, reload MCP in the client, and ask the AI to call `start_session`.

```json
{
  "mcpServers": {
    "aidraw": {
      "command": "node",
      "args": ["C:/Projects/aidraw-uml/scripts/start-mcp.mjs"]
    }
  }
}
```

| Tool | Use |
| --- | --- |
| `start_session` | Open and pair the workbench. Pass `diagramType` to get the input format for that diagram. |
| `create_diagram` | Create an editable drawing from a structured description. |
| `read_diagram` | Read the revision, selection, node geometry, and connectors. |
| `edit_diagram` | Apply a patch against the drawing ID and revision as one undo step. Read the drawing again after a revision conflict. |

The first pairing reuses or starts the workbench at `http://127.0.0.1:5173/`. If you already have that address open in the same browser, you can keep editing in the original tab. For another local port, start a compatible workbench and set `AIDRAW_URL` in the server's `env` configuration. Set `AIDRAW_MCP_OPEN_BROWSER=0` to open the pairing URL manually.

**Try a collaborative edit.** Ask the AI to create a crow's-foot E-R diagram for a shared menu, initially omitting the link between Menu and Menu Member. Drag Menu Member on the canvas. Then ask the AI to read the current drawing and add only that one-to-many link. One Ctrl+Z (⌘Z on macOS) removes the link and keeps the position you chose.

## Draw with AI

```mermaid
flowchart LR
    Input["Prompt or attachment"] --> Draft["AI drafts the diagram"]
    Draft --> Review["Review the preview"]
    Review --> Apply["Apply and export"]
    Review -.->|Refine in the same chat| Draft
```

Open **设置 → 模型** (Settings → Model), select a provider, enter your API key, and click **测试并保存** (Test and save). Each preset fills in the endpoint and default model. Open the provider catalog and enter a model ID manually, or use **自定义接口** (Custom endpoint) for another Chat Completions-compatible service. You can drop PDF, DOCX, or Markdown files into the chat. Image references require a model that accepts image input.

To reconnect a line, select it on the canvas and describe the new source or target. To draft a set from the same material, start with `请生成一整套 UML 图` (generate a complete UML diagram set), then list the required diagram types and what each should cover. Review the previews and save them as a group.

## Free drawing and image tracing

| Goal | How to start |
| --- | --- |
| Design an icon | Ask “Design a blue whale icon for a library management system.” Refine the preview, then save it to the free canvas. |
| Map a workflow | Ask “Draw a flowchart for uploading a profile picture. If the format is invalid, return to file selection.” AIdraw uses connected flowchart symbols for the decision and loop. |
| Convert an image into editable paths | Choose **更多操作 → 导入图片为矢量** (More actions → Import image as vectors). Select a PNG, JPEG, WebP, or path-based SVG up to 12 MB, then review the preview before importing. |
| Recolor part of an illustration | After import, ask “Change only the blue hair to pink. Keep the eyes and clothes as they are.” Review the preview before applying the edit. |

To choose the illustration tool explicitly, click **自由绘图** (Free drawing) in chat and describe the artwork in text. Image tracing runs locally in your browser without an API key. Clear outlines and distinct color regions usually produce paths that are easier to edit. Complex figures may need manual adjustments to proportions and details.

AI refinement sends a canvas preview and close-ups to your configured model. AI recoloring sends the vector artwork and a region map. Choose a model that accepts image input for these operations.

## Release notes

### [v0.27.0](https://github.com/csm5143/aidraw-uml/releases/tag/v0.27.0)

- **Editable vector paths.** Start from a prompt or trace an image in the browser. Change fills, strokes, and stacking order. Draw with leaf, ribbon, drop, and crescent brushes, then add gradients or offset shading.
- **Automatic tool selection.** AIdraw recognizes requests for icons, avatars, and illustrations and uses diagram tools for workflows and system relationships. The AI can draw in layers, inspect close-ups, and refine local details.
- **Review and edit in one conversation.** Ask about a selection, specify a node or connector to change, and refine the preview before applying it. Long chats prioritize the current task’s sources, rules, and edit history.
- **Generate sets with the original figure numbers.** AIdraw processes up to eight figures per batch. It checks roles, required steps, branches, and loops against the source and confirmed rules, and can retry individual figures when it finds a discrepancy.
- **UML and paper layouts.** Class diagrams distinguish domain classes from database tables and preserve member signatures, distinct associations between the same classes, and explicit multiplicities. You can edit association navigability. Layout improvements cover flowchart branches and loops, use case diagrams, sequence diagrams, and E-R diagrams.

### v0.26.0

- **General schematics and flowcharts bring the total to 18 diagram types.** Draw hierarchies, module and file relationships, mind maps, approval branches, retry loops, and early exits. Both types support manual drawing, AI generation, and creation over local MCP.
- **Expanded shape libraries.** New shapes include document stacks, servers, browser windows, and message queues. The flowchart library provides dedicated symbols and directional connectors.
- **Generation and review.** Check explicit relationships, cardinalities, and required branches against the brief, review a set of diagrams, and preview targeted edits while keeping unrelated elements in place.
- **Paper layouts.** Improved attribute display and routing for E-R overviews. Remove all attributes and reflow the remaining graph. Generation previews check text size and overlap at the paper's target dimensions.

### v0.25.0

- **Local MCP.** AI clients can create, read, and edit drawings in the workbench. Find the setup guide on the About page. Edits check the current diagram revision and can be undone in one step.
- **Updated model settings.** Choose GPT‑6.2, Gemini 4, and Qwen4 presets or enter another model ID from the provider catalog. The connection test supports newer reasoning models.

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
- **Flowcharts** — Business and program steps, decisions, loops, early exits, and common flowchart symbols
- **System design** — Function structure diagrams, layered system architecture diagrams, and general schematics

All listed diagram types can be drawn by hand or drafted with AI. AIdraw is a preview release focused on common coursework workflows.

## Editing and export

- **Canvas editing** — Draw and reconnect lines, align and distribute shapes, add freehand annotations, and undo or redo edits.
- **Diagram management** — Work across tabs and keep drafts and templates in your local diagram library.
- **Export** — Export PNG or SVG, with report formatting options for SVG. Save one editable drawing as `.aidraw.json` or back up a set as `.aidraw-project.json`.

## Development

Built with React, TypeScript, Vite, and AntV X6. After installing dependencies, run `npm test` for automated tests and `npm run build` to build the app.

Bug reports with reproduction steps and feature requests are welcome. [GitHub Issues](https://github.com/csm5143/aidraw-uml/issues)

Released under the [MIT License](LICENSE).
