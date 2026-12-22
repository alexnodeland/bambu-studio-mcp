# Changelog

## [0.9.0](https://github.com/alexnodeland/bambu-studio-mcp/compare/bambu-studio-mcp-v0.8.2...bambu-studio-mcp-v0.9.0) (2026-12-22)


### Features

* read MakerWorld model pages and download a profile through Bambu Studio ([#37](https://github.com/alexnodeland/bambu-studio-mcp/issues/37)) ([b4e7af3](https://github.com/alexnodeland/bambu-studio-mcp/commit/b4e7af32dc6976c1790e30786277317e5f376ff0))


### Bug Fixes

* read the Send dialog's weight after its icon, and an AMS HT's slot ([#39](https://github.com/alexnodeland/bambu-studio-mcp/issues/39)) ([ea46da9](https://github.com/alexnodeland/bambu-studio-mcp/commit/ea46da94a51f0a838e0cc154e4df8142ccbdca2a))

## [0.8.2](https://github.com/alexnodeland/bambu-studio-mcp/compare/bambu-studio-mcp-v0.8.1...bambu-studio-mcp-v0.8.2) (2026-12-22)


### Bug Fixes

* an empty AMS slot and a one-slot AMS HT no longer shift the slot names ([#35](https://github.com/alexnodeland/bambu-studio-mcp/issues/35)) ([5e30f7a](https://github.com/alexnodeland/bambu-studio-mcp/commit/5e30f7afcdfb765529bd350bf44c67cdbd163c43))

## [0.8.1](https://github.com/alexnodeland/bambu-studio-mcp/compare/bambu-studio-mcp-v0.8.0...bambu-studio-mcp-v0.8.1) (2026-12-15)


### Bug Fixes

* an idle printer with no job reads idle from the accessibility tree, so preview goes ahead ([#32](https://github.com/alexnodeland/bambu-studio-mcp/issues/32)) ([9c5e6ad](https://github.com/alexnodeland/bambu-studio-mcp/commit/9c5e6ad3448c78f0997166732cfe3c4e197f1d1c))

## [0.8.0](https://github.com/alexnodeland/bambu-studio-mcp/compare/bambu-studio-mcp-v0.7.0...bambu-studio-mcp-v0.8.0) (2026-12-03)


### Features

* status reads the Device tab from Bambu Studio's accessibility tree first, field by field, with text recognition as the fallback and each field's source ([#26](https://github.com/alexnodeland/bambu-studio-mcp/issues/26)) ([12a7bb4](https://github.com/alexnodeland/bambu-studio-mcp/commit/12a7bb499d4cdae848d6890ea0541ec8b3669ff0))

## [0.7.0](https://github.com/alexnodeland/bambu-studio-mcp/compare/bambu-studio-mcp-v0.6.0...bambu-studio-mcp-v0.7.0) (2026-12-03)


### Features

* camera takes live frames from the printer's own RTSPS stream, through a loopback relay on macOS's openssl, the access code read from the Keychain ([#24](https://github.com/alexnodeland/bambu-studio-mcp/issues/24)) ([20154ca](https://github.com/alexnodeland/bambu-studio-mcp/commit/20154ca32e8ba07ea434a46d808ef7250634977b))

## [0.6.0](https://github.com/alexnodeland/bambu-studio-mcp/compare/bambu-studio-mcp-v0.5.0...bambu-studio-mcp-v0.6.0) (2026-12-02)


### Features

* find-project finds a print's project file from Bambu Studio's recent projects and your folders, to open it again ([#18](https://github.com/alexnodeland/bambu-studio-mcp/issues/18)) ([ab57dee](https://github.com/alexnodeland/bambu-studio-mcp/commit/ab57deec711923346caaa23b7af5f288d048d162))
* preview refuses a dialog that maps another spool than the slots asked, and slot-colour gives the colour that picks a slot ([#22](https://github.com/alexnodeland/bambu-studio-mcp/issues/22)) ([ef9b139](https://github.com/alexnodeland/bambu-studio-mcp/commit/ef9b139cee76b71b7320a5c105795ab8e445cdbc))
* status reads the AMS (slots, materials, swatch colours, humidity, the slot feeding the nozzle) and a pause, by its words or its resume control ([#21](https://github.com/alexnodeland/bambu-studio-mcp/issues/21)) ([6ae9456](https://github.com/alexnodeland/bambu-studio-mcp/commit/6ae945674760dc7c2deb98adc52eb396235b96e8))


### Bug Fixes

* snapshot presses the camera's play button only at the button it finds by its pixels, inside the picture, clear of the print controls ([#23](https://github.com/alexnodeland/bambu-studio-mcp/issues/23)) ([1781642](https://github.com/alexnodeland/bambu-studio-mcp/commit/1781642768291ddec4d6d2dd8417daaa0420835a))
* the Send dialog reads the X2D's A3 chip and its notes, send waits out a download, and status reads the camera's capture time ([#20](https://github.com/alexnodeland/bambu-studio-mcp/issues/20)) ([af196c1](https://github.com/alexnodeland/bambu-studio-mcp/commit/af196c17c1a0731578fb4541f11ac372d1372e79))

## [0.5.0](https://github.com/alexnodeland/bambu-studio-mcp/compare/bambu-studio-mcp-v0.4.1...bambu-studio-mcp-v0.5.0) (2026-12-02)


### Features

* history searches Bambu Studio's Print History, read exactly from its Home tab; status finds its way back from the Device tab's other pages ([#15](https://github.com/alexnodeland/bambu-studio-mcp/issues/15)) ([e062645](https://github.com/alexnodeland/bambu-studio-mcp/commit/e062645cb8ca6e1c8845b7a64cf651326773f94c))


### Bug Fixes

* send reports started when the job's name was misread by a trailing word or one letter, never a digit ([#16](https://github.com/alexnodeland/bambu-studio-mcp/issues/16)) ([5071cdd](https://github.com/alexnodeland/bambu-studio-mcp/commit/5071cdd0fccbc6f5f882b3c6bfb7b76940d36512))

## [0.4.1](https://github.com/alexnodeland/bambu-studio-mcp/compare/bambu-studio-mcp-v0.4.0...bambu-studio-mcp-v0.4.1) (2026-12-02)


### Bug Fixes

* an image that text recognition reads as empty is read again in halves, and a crop at the corner starts there ([#13](https://github.com/alexnodeland/bambu-studio-mcp/issues/13)) ([d21346a](https://github.com/alexnodeland/bambu-studio-mcp/commit/d21346a27dd3cb7b7bb72e3b309d683ca595240f))

## [0.4.0](https://github.com/alexnodeland/bambu-studio-mcp/compare/bambu-studio-mcp-v0.3.3...bambu-studio-mcp-v0.4.0) (2026-12-02)


### Features

* open uses an instance that already shows the project, close ends one, and tabs read as one item are still found ([#11](https://github.com/alexnodeland/bambu-studio-mcp/issues/11)) ([72c19d7](https://github.com/alexnodeland/bambu-studio-mcp/commit/72c19d7bfc64ee1b78852fc177706bc4c1d80664))

## [0.3.3](https://github.com/alexnodeland/bambu-studio-mcp/compare/bambu-studio-mcp-v0.3.2...bambu-studio-mcp-v0.3.3) (2026-12-02)


### Bug Fixes

* slice shows the Prepare tab first, so it works after status, snapshot or preview left the window on the Device tab ([#9](https://github.com/alexnodeland/bambu-studio-mcp/issues/9)) ([e6794aa](https://github.com/alexnodeland/bambu-studio-mcp/commit/e6794aaeac86ef011b625b42aff221e5d2523aca))

## [0.3.2](https://github.com/alexnodeland/bambu-studio-mcp/compare/bambu-studio-mcp-v0.3.1...bambu-studio-mcp-v0.3.2) (2026-12-02)


### Bug Fixes

* read a zero that text recognition took for the letter O in the Send dialog's print time ([#7](https://github.com/alexnodeland/bambu-studio-mcp/issues/7)) ([807728a](https://github.com/alexnodeland/bambu-studio-mcp/commit/807728a4261ec85f59319c61e65e091b320b1551))

## [0.3.1](https://github.com/alexnodeland/bambu-studio-mcp/compare/bambu-studio-mcp-v0.3.0...bambu-studio-mcp-v0.3.1) (2026-12-02)


### Bug Fixes

* a non-number grams fails the send, status and snapshot are not read-only, and the release example names a real tag ([03e3b99](https://github.com/alexnodeland/bambu-studio-mcp/commit/03e3b990cb93d86be0af4da4334df6989849cbfb))

## [0.3.0](https://github.com/alexnodeland/bambu-studio-mcp/compare/bambu-studio-mcp-v0.2.0...bambu-studio-mcp-v0.3.0) (2026-12-01)


### Features

* **preview:** refuse while a print runs, so a send can never be prepared on a busy printer ([ec58de3](https://github.com/alexnodeland/bambu-studio-mcp/commit/ec58de31c7b3e9c4a78ec9a75c1f3b6f6de1ca3b))

## [0.2.0](https://github.com/alexnodeland/bambu-studio-mcp/compare/bambu-studio-mcp-v0.1.2...bambu-studio-mcp-v0.2.0) (2026-12-01)


### Features

* **send:** Claude Code asks the person before every send, showing the whole job, and the server can rely on that prompt ([db55bc4](https://github.com/alexnodeland/bambu-studio-mcp/commit/db55bc48ca6bf5b7d3b157b339bc260d98549263))

## [0.1.2](https://github.com/alexnodeland/bambu-studio-mcp/compare/bambu-studio-mcp-v0.1.1...bambu-studio-mcp-v0.1.2) (2026-12-01)


### Bug Fixes

* **preview:** click the Print plate button instead of pressing its shortcut, which also opened Jump to Layer ([e1561de](https://github.com/alexnodeland/bambu-studio-mcp/commit/e1561de3c1b6d3d73685087bbef789e5ad8ac8c2))
* **preview:** show the Preview tab first when the window is on Device, which has no Print plate button ([c62e041](https://github.com/alexnodeland/bambu-studio-mcp/commit/c62e041d777605fc6e8d92d8822fdfc088b4389d))
* **reveal:** see a modal dialog, which is on window layer 8, as on screen ([1e3748c](https://github.com/alexnodeland/bambu-studio-mcp/commit/1e3748cfaa991cfb8124d246ae469145ae00dc61))

## [0.1.1](https://github.com/alexnodeland/bambu-studio-mcp/compare/bambu-studio-mcp-v0.1.0...bambu-studio-mcp-v0.1.1) (2026-12-01)


### Bug Fixes

* bring Bambu Studio's window forward before reading it ([0c4216b](https://github.com/alexnodeland/bambu-studio-mcp/commit/0c4216bd5e66481bdc1823878143ce694e7c7357))

## 0.1.0 (2026-12-01)


### Features

* drive Bambu Studio on macOS from a CLI and an MCP server ([96dccad](https://github.com/alexnodeland/bambu-studio-mcp/commit/96dccadd56325d3a00e96fbcc6af15c23d3f0179))


### Bug Fixes

* **slice:** read the Print plate button's colour beside its label ([390f442](https://github.com/alexnodeland/bambu-studio-mcp/commit/390f44247d8b4402150f7cf0e3af58c15e0b51f1))

## Changelog

release-please writes this file from the Conventional Commits on `main`.
