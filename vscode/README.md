# Studio198x in VS Code

Open Meteor Storm, see mistakes as you type, and check the whole game with the real assembler. This is a developer preview: you run it from this folder, and it handles this one game.

## Set up

1. Install [Asm198x](https://github.com/asm198x/asm198x/releases/tag/asm198x-v0.0.123) v0.0.123.
2. Build the language server, which has no release yet. This needs stable Rust:

   ```sh
   cargo install --locked --git https://github.com/lang198x/lsp --rev 3dd14576990f95084ef3a0be5c2cc820dd32e153 lang198x-lsp
   ```

3. Get the game, as shown by `python3 meteor.py --help`.
4. From the root of this repository, install the one dependency and open the game:

   ```sh
   npm ci --prefix vscode --ignore-scripts
   code --extensionDevelopmentPath="$PWD/vscode" code-samples
   ```

5. Trust the folder when VS Code asks. Studio198x does nothing until you do.

Studio198x finds `asm198x` and `lang198x-lsp` on PATH. To use others, put absolute paths in `studio198x.assemblerPath` and `studio198x.languageServerPath` in your user settings. A project cannot set them.

If you also run the Lang198x client, leave `.asm` out of its associations. Otherwise you see each message twice.

## Use it

Each of these is in the Command Palette, under Studio198x.

| Command | What it does |
| --- | --- |
| Open Meteor Storm | Opens `meteor-storm.asm` with `assets.inc` beside it |
| Check with Asm198x | Assembles what is in the editor, saved or not, and lists what is wrong in Problems |
| Restart Language Server | Starts it again, after you change its path or if it stops |

As you type, the language server (`lang198x`) checks each file alone, and gives you the outline, completion and some hover help. So far hover covers only `call`, `jp`, `ld`, `nop` and `org`. It reads the game as PasmoNext 0.1.3 source. It cannot know that a label is missing, or that a jump is too far. **Check with Asm198x** finds those (`asm198x`), one mistake at a time, because the assembler stops at the first. The messages go when you change a source, because they may no longer be true.

Opening a project never runs the assembler, and a check never changes your files. It works on a copy, in a temporary folder.

## Without the editor

The check is this command, run in the game's folder, and again for `screen.asm`:

```sh
asm198x --dialect pasmonext --cpu z80 --no-save --tap --message-format=json meteor-storm.asm -o /tmp/meteor.tap
```

[check.js](check.js) does it from Node.js, without VS Code.

## Tests

`npm test --prefix vscode` tests the check. Set `ASM198X` to the program if it is not on PATH, and `CODE_SAMPLES_PATH` if the samples are elsewhere. [smoke.js](test/smoke.js) drives a real VS Code through typing, checking, a missing server, a crash and a restart. It is for [CI](../.github/workflows/vscode.yml) only, on Linux with VS Code 1.105.1. macOS and Windows are untested.
