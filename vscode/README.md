# Studio198x in VS Code

Open Meteor Storm, see mistakes as you type, then build, play and debug it. This is a developer preview: you run it from this folder, and it handles this one game.

## Set up

1. Install [Asm198x](https://github.com/asm198x/asm198x/releases/tag/asm198x-v0.0.123) v0.0.123, [Build198x](https://github.com/build198x/build198x/releases/tag/build198x-v0.15.0) 0.15.0, the Spectrum emulator from [Emu198x](https://github.com/emu198x/emu198x/releases/tag/v0.78.0) v0.78.0 or later, and Python 3.10 or later. The emulator needs your own 48K Spectrum ROM, as `~/.emu198x/roms/sinclair-zx-spectrum-48k/48.rom` or in the setting below.
2. Build the language server and the debugger, which have no release yet. This needs stable Rust:

   ```sh
   cargo install --locked --git https://github.com/lang198x/lsp --rev f038c2fb5b59761d9be0686efdb814a1052fcf29 lang198x-lsp
   cargo install --locked --git https://github.com/debug198x/dap --rev 4a67911038fc5af57346b37f8a22e937a1e8dc80 debug198x-dap
   ```

3. Get the game, as shown by `python3 meteor.py --help`.
4. From the root of this repository, install the one dependency and open the game:

   ```sh
   npm ci --prefix vscode --ignore-scripts
   code --extensionDevelopmentPath="$PWD/vscode" code-samples
   ```

5. Trust the folder when VS Code asks. Studio198x does nothing until you do.

Studio198x finds each program on PATH. To use another, put its absolute path in your user settings. A project cannot set these.

| Setting | Program |
| --- | --- |
| `studio198x.assemblerPath` | `asm198x` |
| `studio198x.buildToolPath` | `build198x` |
| `studio198x.pythonPath` | `python3` |
| `studio198x.emulatorPath` | `emu198x-spectrum` |
| `studio198x.languageServerPath` | `lang198x-lsp` |
| `studio198x.debugAdapterPath` | `debug198x-dap` |
| `studio198x.romPath` | Your ROM, if it is not in the emulator's folder |

If you also run the Lang198x client, leave `.asm` out of its associations. Otherwise you see each message twice.

## Use it

Each of these is in the Command Palette, under Studio198x.

| Command | What it does |
| --- | --- |
| Open Meteor Storm | Opens `meteor-storm.asm` with `assets.inc` beside it |
| Check with Asm198x | Assembles what is in the editor, saved or not, and lists what is wrong in Problems |
| Build | Checks the game, then builds what is in the editor, saved or not |
| Run Last Build | Opens the emulator with the last good build already in memory, so it starts at once |
| Run Last Build from Tape | Loads the last good build from its tape, as a player would |
| Debug Last Build | Plays the last good build with no window, and stops at your breakpoints |
| Restart Game with Last Build | Closes the emulator, and starts the last good build in memory |
| Stop Game | Closes the emulator |
| Restart Language Server | Starts it again, after you change its path or if it stops |

As you type, the language server (`lang198x`) checks each file alone, and gives you the outline, completion, and hover help and accepted operands for each instruction. It reads the game as PasmoNext 0.1.3 source. It cannot know that a label is missing, or that a jump is too far. **Check with Asm198x** finds those (`asm198x`), one mistake at a time, because the assembler stops at the first. The messages go when you change a source, because they may no longer be true.

Opening a project never runs a tool, and checks and builds never change your files. They work on a copy.

### Builds

Each build has its own folder in `out/`, with the sources it was made from. Nothing removes old ones, so delete them when you like. The status bar shows which build is running, by the first eight characters of its tape's SHA-256, and says if the source has changed since or a newer build is ready. The original game is `31420966`. Click it for the Studio198x log, which has the exact command that started the emulator.

A build that fails, or that you overtake by typing, is dropped, and the last good one stays. Nothing builds or restarts by itself. You can edit `meteor-storm.asm` and `assets.inc`; a build with any other file changed is refused.

**Run Last Build** starts from a snapshot of memory with the game in place, which skips the boot, the BASIC loader and the loading screen. Use **Run Last Build from Tape** to test those. It runs the real load as fast as your computer can. Press Space to start, and O and P to steer.

### Debugging

Try it on the line that decides whether a meteor hits the ship:

1. In `meteor-storm.asm`, click in the margin beside line 392, `cp 16`, to set a breakpoint.
2. Build, then use **Debug Last Build**. Leave the box empty the first time.
3. The game stops at line 392 with the distance in `a`. The first four are from another meteor, so press Continue until `a` is 2.
4. Step over. The game goes on through the lines for a hit.
5. Stop, and debug again with `P18`, which holds P for 18 frames. Now `a` reaches 16, and the same step goes to the lines for a miss.

**Run and Debug** shows `ship_x`, `hull` and `score`, then the registers and flags. Hover over any name in the source, or add it to Watch. Calls into the ROM, `ldir` and `halt` are one step each, and interrupts do not show.

There is no picture or sound while you debug, and the keys do not reach the game: you steer only at the start. It pauses if a minute of play passes without a stop. If you change the source, build again before you debug, because the lines have to match. What you see is what the emulator does, and has not been checked against a real Spectrum.

VS Code treats the game's two files as a language of its own, `Z80 (Meteor Storm)`, so that you can set breakpoints in them. If you choose another language for them, breakpoints stop working.

## Without the editor

The check is this command, run in the game's folder, and again for `screen.asm`:

```sh
asm198x --dialect pasmonext --cpu z80 --no-save --tap --message-format=json meteor-storm.asm -o /tmp/meteor.tap
```

To build and run, use `meteor.py`, which is what Build uses, and then the emulator:

```sh
python3 meteor.py code-samples out --edited
emu198x-spectrum --machine spectrum_issue3_48k --snapshot out/build-NAME/meteor-storm.sna
emu198x-spectrum --machine spectrum_issue3_48k --tape out/build-NAME/meteor-storm.tap --autoload-tape --turbo-tape
```

The first starts the game in memory, and the second loads the tape. `meteor.py` prints the folder that it made. It reads the files on disk, so save first. `collision.py` stops at the collision and explains it, as shown in [METEOR.md](../METEOR.md). To stop, close the emulator, and to restart, run it again. [check.js](check.js) and [run.js](run.js) do all of this from Node.js, without VS Code.

## Tests

`npm test --prefix vscode` tests checking, building and running. Set `ASM198X`, `BUILD198X` or `PYTHON3` to a program that is not on PATH, and `CODE_SAMPLES_PATH` if the samples are elsewhere. [smoke.js](test/smoke.js) drives a real VS Code through typing, checking, building, running and debugging, a missing server, a crash and a restart. Running uses a stand-in for the emulator, because the real one needs a ROM. Debugging uses the real one with a blank ROM. It is for [CI](../.github/workflows/vscode.yml) only, on Linux with VS Code 1.105.1. macOS and Windows are untested.
