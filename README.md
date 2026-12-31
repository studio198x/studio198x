# Studio198x

Studio198x is the development workbench for the 198x family. It connects editing, assembling, packaging, running and debugging vintage programs in one workflow.

**Active development · [M1 — Meteor Storm developer preview](https://github.com/studio198x/studio198x/milestone/1)**

The deferral ended on 28 December 2026. The preview is planned and has no installable release yet. Follow [the delivery tracker](https://github.com/studio198x/studio198x/issues/1) and [family epic #334](https://github.com/stevehill1981/198x/issues/334) (requires umbrella access).

## First workflow

Start from the [Code198x Meteor Storm lesson](https://code198x.com/systems/sinclair-zx-spectrum/assembly/meteor-storm/unit-36/). Open the Z80 source and assets.inc, predict whether a near miss counts as a hit, edit one rule, fix an error and build a ZX Spectrum TAP. Launch the game, stop at the collision decision and explain the branch using the source, registers and game state. Repeat from a terminal. [METEOR.md](METEOR.md) has the build steps. [vscode/README.md](vscode/README.md) has the editor setup.

## Architecture decisions

Accepted for M1 on 28 December 2026. These decisions describe the target. [The capability audit](https://github.com/studio198x/studio198x/issues/2) must establish which released versions support it. Record any superseding decision with its rationale and evidence.

### ADR 001 — Start with a thin VS Code extension

VS Code provides an editor, language client integration, diagnostics and debug views. This lets the first preview test an existing Lang198x server with real source and assets. A TUI would require separate presentation work before we could test that integration. Defer a TUI, a standalone editor and a Studio browser host. Keep VS Code types, settings and UI state at the host boundary so another client can reuse the operations.

### ADR 002 — Give humans and automation the same operations

Build, launch, stop, inspect, step and resume must work outside the editor with documented commands or scriptable APIs. The extension coordinates these operations and presents results. Keep tool configuration explicit, report missing versions and honour workspace trust. Opening a project must never execute its commands automatically.

| Owner | Responsibility |
| --- | --- |
| [Lang198x](https://github.com/lang198x/lsp) | Dialect-aware analysis, outlines, diagnostics and hover for unsaved source |
| [Asm198x](https://github.com/asm198x/asm198x) | Assembly, authoritative build diagnostics, symbols and listings |
| [Build198x](https://github.com/build198x) | Asset conversion and packaging where the fixture requires them |
| [Debug198x](https://github.com/debug198x/debug198x) | Source, address and symbol metadata shared by producers and consumers |
| [Emu198x](https://github.com/emu198x/emu198x) | Machine execution, breakpoints, stepping and inspection |
| [Code198x](https://github.com/code198x/code-samples) | Teaching source, assets and reference behaviour |
| Studio198x | Tool discovery, orchestration, lifecycle, diagnostic presentation and navigation |

If a capability is missing, report it and link an upstream issue. Avoid implementing a second parser, assembler, emulator or debug format inside the extension.

### ADR 003 — Carry one project and build identity through the workflow

Pin the existing source revision, assets, dialect, machine configuration, tool versions and timed inputs. Coordinate project interchange with [Code198x #1644](https://github.com/code198x/website/issues/1644). Start with a documented fixture before designing a general project format. Document how to supply required ROMs and assets locally.

Keep the editor draft, last successful output and running build distinct. Associate tape and debug metadata with the same input and output identities. A failed or superseded build must never replace good output or attach stale symbols. Require an explicit rebuild or restart when the source diverges.

### ADR 004 — Verify one decision across hosts

Use a repeatable hit and near miss. Compare build bytes, input timing, mapped program counter, flags and named game values across the terminal, extension and Code198x browser wherever available. Explain differences and distinguish unsupported checks from passes. Emulator agreement alone cannot establish hardware fidelity.

M1 ends with a [clean-checkout demonstration](https://github.com/studio198x/studio198x/issues/7) and a readiness assessment. Full rewind, more machines and public distribution remain outside this milestone.
