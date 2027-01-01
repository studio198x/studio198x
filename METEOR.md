# Meteor Storm integration audit · 28 December 2026

The finished [unit 36](https://code198x.com/systems/sinclair-zx-spectrum/assembly/meteor-storm/unit-36/) uses [loading-screen](https://github.com/code198x/code-samples/tree/208f5cfd1b65ae53396c01a2c930cf4325487961/sinclair-zx-spectrum/assembly/meteor-storm/checkpoints/loading-screen). Unit 28 teaches colour bands and produces a different program. Use unit 36 for #1 and stevehill1981/198x#334. Keep the existing five inputs together when working on code198x/website#1644.

## Repeat the build

Run `python3 meteor.py --help` for checkout instructions. Install the native tools below on PATH, then run these commands from Studio198x. Use a trusted sample checkout. Each build snapshots its inputs alongside the tape, sidecar and build.json. Resolve relative source names against that directory. Only consume a new path on exit code zero.

    python3 meteor.py code-samples out
    python3 -m unittest -v

Set CODE_SAMPLES_PATH for tests if the sample checkout is elsewhere. For an experiment, change the vertical threshold at line 381 from 154 to 155 and run `python3 meteor.py code-samples out --edited`. Compare the two manifests. The new tape should differ. A one-byte operand edit can legitimately preserve line mappings, so check both input and output identities before reusing debug data.

## Stop at the collision

collision.py plays a build with no window and stops at line 392, where the game decides whether a meteor touches the ship. You need emu198x-spectrum v0.78.0 and your own 48K ROM.

    python3 collision.py out/build-NAME
    python3 collision.py out/build-NAME --steer P18

The first run does not steer. The ship is at 116 and the meteor at 114, so A is 2. That is less than 16, and the game goes on to clear hull. The second holds P for 18 frames, which moves the ship to 130. A is then 16, which is not less than 16, so the meteor passes.

Now change `cp 16` to `cp 17` at line 392, build with --edited, and steer the same way. The positions are the same, but the near miss is now a hit.

Add --json for every register and flag. The script refuses a build whose source, symbols or snapshot has changed since it was made. This shows what the emulator does, and has not been checked against a real Spectrum.

## Observations on Linux x86-64

| Surface | Evidence and limitation |
| --- | --- |
| [Asm198x v0.0.123](https://github.com/asm198x/asm198x/releases/tag/asm198x-v0.0.123) | PasmoNext with explicit Z80 target assembles the screen and game. Use relative block names screen and storm. An absolute output path can change tape headers. |
| [Build198x 0.15.0](https://github.com/build198x/build198x/releases/tag/build198x-v0.15.0) | Compiled loader.bas with the Spectrum BASIC target. Loader, screen and game in order match the published 18,851-byte tape. meteor.py pins its SHA-256. |
| Debug198x 0.1 | Assembly emitted a sidecar. Section 0 starts at $8000, the entry point. Line 396 maps to offset 728 ($82D8), a two-byte conditional branch to meteor_contact ($82F0). This is a static mapping. collision.py stops at the test just before it. |
| [Code198x site](https://github.com/code198x/website/tree/7853443f77f3458ab0db23c09aa22d2597157f4d) | @asm198x/z80 0.4.96 assemble_project with both named files produced 11,757 bytes matching the final game block. SHA-256 63c02176a4f97a32ce7c9cf775a919ed7f7729fe4027982100d8a0968fb0eb10. Its generic BASIC tape wrapper omits the custom screen. |
| [Emu198x v0.75.0](https://github.com/emu198x/emu198x/releases/tag/v0.75.0) | Native --script and --headless available. The generic spectrum_48k identifier was rejected. Selected spectrum_issue3_48k for the pilot. Launch reached the missing-ROM diagnostic. No native gameplay claim. |
| [Lang198x LSP](https://github.com/lang198x/lsp/tree/eded085ee17297e347baf0aab0c3dc0c1e713835) | Source manifest 0.1.0, publish disabled. Server and VS Code unavailable in this audit. [The VS Code extension](vscode/README.md) has since covered dialect, hover and unsaved diagnostics (#4). The server reads each file alone, so a missing label or include shows only in Check with Asm198x. Keep assembly errors authoritative. |

For #5, supply a lawfully held 48K ROM locally and use the printed build directory. No ROM belongs in the project. Capture the machine and firmware identity with runtime evidence. Coordinate browser stepping with emu198x/emu198x#3058.

    emu198x-spectrum --machine spectrum_issue3_48k --rom /path/to/spectrum.rom --tape /path/to/build/meteor-storm.tap --autoload-tape --headless --frames 300

Emulator agreement alone cannot establish hardware accuracy.

## Clean-checkout walkthrough · 1 January 2027

Install the pinned tools in the [VS Code setup guide](vscode/README.md), including your own 48K Spectrum ROM. Clone the sample revision printed by `python3 meteor.py --help`. Open that checkout with the Studio198x extension and choose **Open Meteor Storm**. The game opens with its companion assets beside it.

At `advance_meteors_absolute`, predict what happens when the ship and meteor are 16 pixels apart. The original `cp 16` sets carry only below 16. Replace it with `cp 18`. To practise recovering from a mistake, also change `meteor_contact` to `meteor_contcat` on the jump at line 396. **Check with Asm198x** reports the undefined symbol in Problems. Correct the label, then choose **Build** and **Run Last Build**. Launch with Space. Use **Stop Game** when you are ready to inspect the rule.

Set a breakpoint on line 392 and choose **Debug Last Build** with `P18`. Continue to the stop with `a` equal to 16. Step over the compare and the conditional jump. Check `ship_x` and `hull`, then step through the hit branch. Stop debugging, restore `cp 16`, and build again to return to the original rule.

From a terminal, build the original before editing. Repeat the first command with `--edited` after each edit or correction. Use the path printed by each successful build in the following commands.

```sh
python3 meteor.py code-samples out
python3 meteor.py code-samples out --edited
emu198x-spectrum --machine spectrum_issue3_48k --snapshot out/build-NAME/meteor-storm.sna
python3 collision.py out/build-NAME --steer P18 --json
```

### What the runs showed

The macOS arm64 terminal run used Asm198x 0.0.123, Build198x 0.15.0 and Emu198x 0.78.0. The clean checkout produced tape `31420966`. The typo failed with `meteor-storm.asm:396:1: error: Symbol 'meteor_contcat' is undefined`. The corrected `cp 18` build produced tape `9dde9639`. Python passed 12 tests and the extension's Node suite passed 15.

Browser Asm198x 0.4.129 and native Asm198x 0.0.123 produced identical 11,757-byte game payloads for each source revision. The original payload's SHA-256 starts with `63c02176`. The `cp 18` payload begins with `367f3285`. Both map the check to line 392 at `$82CE`. The browser and Studio start from different machine states. The browser injects the program and waits 35 frames before Space. Studio opens the SNA and waits 60 frames. The input recordings and contact positions therefore differ.

| Run | Inputs | Ship and meteor at the check | Original → edited |
| --- | --- | --- | --- |
| Browser [collision comparison](https://github.com/code198x/website/pull/1666) | Space for 5 frames, P for 84 | Ship X 196, meteor X 213 and Y 156, A 17 | Carry 0 → 1, hull 1 → 0 |
| Studio terminal | Space for 6 frames, P for 18 | Ship X 130, meteor X 114 and Y 154, A 16 | Branch target `$8312` → `$82D3`, hull 1 → 0 |

The carry decision changes when the CPU executes the compare. The conditional jump then takes a different path. The observations cover the browser's desktop and touch profiles and the macOS terminal. The [Linux CI smoke](.github/workflows/vscode.yml) drives the VS Code extension with an emulator stand-in for play and the real emulator with a blank ROM for debug. A separate VS Code run with a real ROM and a keyboard walkthrough still need evidence before [the developer preview](https://github.com/studio198x/studio198x/issues/7) is ready. Hardware validation remains open.
