# Changelog

All notable changes to this project will be documented in this file.

The format is based on Keep a Changelog, and this project uses
[Conventional Commits](https://www.conventionalcommits.org/) with Release Please.

## [0.7.1](https://github.com/verygoodplugins/automem-graph-viewer/compare/automem-graph-viewer-v0.7.0...automem-graph-viewer-v0.7.1) (2026-12-31)


### Bug Fixes

* keep the seed token out of the output, and stop using url.parse() ([#58](https://github.com/verygoodplugins/automem-graph-viewer/issues/58)) ([6d73bc8](https://github.com/verygoodplugins/automem-graph-viewer/commit/6d73bc88e2e300d2c8541e66cf37bcb7d5ef419f))
* **viewer:** verify API access before saving a connection ([#60](https://github.com/verygoodplugins/automem-graph-viewer/issues/60)) ([a2a9519](https://github.com/verygoodplugins/automem-graph-viewer/commit/a2a9519caeb439087b92a660b2a7d183fbe1a0e4))

## [0.7.0](https://github.com/verygoodplugins/automem-graph-viewer/compare/automem-graph-viewer-v0.6.0...automem-graph-viewer-v0.7.0) (2026-12-26)


### Features

* **viewer:** expand without the bounce, size by links, and a slower, more organic pace ([#55](https://github.com/verygoodplugins/automem-graph-viewer/issues/55)) ([17f32c4](https://github.com/verygoodplugins/automem-graph-viewer/commit/17f32c4cb27314f7873195ae2b37f009641e0a14))
* **viewer:** let people choose how many memories to show ([#56](https://github.com/verygoodplugins/automem-graph-viewer/issues/56)) ([ebf0bf3](https://github.com/verygoodplugins/automem-graph-viewer/commit/ebf0bf3db22d8ee2f91bb3025e27355118f85468))
* **viewer:** light up and name the memories a live recall returned ([#52](https://github.com/verygoodplugins/automem-graph-viewer/issues/52)) ([5315d98](https://github.com/verygoodplugins/automem-graph-viewer/commit/5315d98c76297704c94c4da0a2253cde243d605c))


### Bug Fixes

* **viewer:** draw every cluster's haze while the layout moves ([#53](https://github.com/verygoodplugins/automem-graph-viewer/issues/53)) ([733c254](https://github.com/verygoodplugins/automem-graph-viewer/commit/733c2547144a82d2a56973922eacaaface4c13ef))
* **viewer:** keep links from cutting dark lines through memories ([#57](https://github.com/verygoodplugins/automem-graph-viewer/issues/57)) ([87e924b](https://github.com/verygoodplugins/automem-graph-viewer/commit/87e924b62ffdeddb19b7d239f6176dcd8cdb7f66))

## [0.6.0](https://github.com/verygoodplugins/automem-graph-viewer/compare/automem-graph-viewer-v0.5.0...automem-graph-viewer-v0.6.0) (2026-12-25)


### Features

* **viewer:** live activity pulse, hop ripple and glow rules ([#37](https://github.com/verygoodplugins/automem-graph-viewer/issues/37)) ([56e4e24](https://github.com/verygoodplugins/automem-graph-viewer/commit/56e4e249b6a90bef3891ca15ebacd993ba3717ed))
* **viewer:** show why a search recalled each memory ([#51](https://github.com/verygoodplugins/automem-graph-viewer/issues/51)) ([3d1ca0c](https://github.com/verygoodplugins/automem-graph-viewer/commit/3d1ca0cb24d38d389323246c588842612d346518))


### Bug Fixes

* **gestures:** pin the hand-tracking assets and free the webcam and engine when turned off ([#42](https://github.com/verygoodplugins/automem-graph-viewer/issues/42)) ([74eae67](https://github.com/verygoodplugins/automem-graph-viewer/commit/74eae671c333aef4fcf2766543f432c50963e59c))
* **viewer:** clear node hover and keep drifted nodes clickable ([#44](https://github.com/verygoodplugins/automem-graph-viewer/issues/44)) ([c8aff0a](https://github.com/verygoodplugins/automem-graph-viewer/commit/c8aff0ac6b68a22328d51e262c45a7cb7ac7aa39))
* **viewer:** default the connect form to the page origin in local dev ([#39](https://github.com/verygoodplugins/automem-graph-viewer/issues/39)) ([ac5c580](https://github.com/verygoodplugins/automem-graph-viewer/commit/ac5c580852a1fdba9c0cf31ce926a6b78f4e1598))
* **viewer:** free Tab for keyboard users and make Reheat and Reset view work ([#45](https://github.com/verygoodplugins/automem-graph-viewer/issues/45)) ([a1c61f7](https://github.com/verygoodplugins/automem-graph-viewer/commit/a1c61f76a8e283b53024baf6eaf6e6ef41bbf6c9))
* **viewer:** give machine-made links their own style and toggle, drop dead link controls ([#43](https://github.com/verygoodplugins/automem-graph-viewer/issues/43)) ([f49a5f0](https://github.com/verygoodplugins/automem-graph-viewer/commit/f49a5f08c5ae9c2a93845085cb0ca5b44ee4aedc))
* **viewer:** keep shortcuts working on sliders and off behind the tag cloud ([#49](https://github.com/verygoodplugins/automem-graph-viewer/issues/49)) ([b486d84](https://github.com/verygoodplugins/automem-graph-viewer/commit/b486d84f4827be43846fa265483461680d96d92c))
* **viewer:** make Find Path and the selection highlight follow the links that are shown ([#50](https://github.com/verygoodplugins/automem-graph-viewer/issues/50)) ([9903af3](https://github.com/verygoodplugins/automem-graph-viewer/commit/9903af3bbed880d1ccf3d29244f7f50eac0e9a49))
* **viewer:** make the arrow keys work and keep keys and pinch on shown memories ([#48](https://github.com/verygoodplugins/automem-graph-viewer/issues/48)) ([a693f78](https://github.com/verygoodplugins/automem-graph-viewer/commit/a693f783d16aa7d430e3d5ffd480dee4977017ee))
* **viewer:** remove ambient edge particles ([#40](https://github.com/verygoodplugins/automem-graph-viewer/issues/40)) ([0da492a](https://github.com/verygoodplugins/automem-graph-viewer/commit/0da492a8ffcb6dc9b6d866896395ff74342e3e44))
* **viewer:** resolve the server and token as a pair ([#46](https://github.com/verygoodplugins/automem-graph-viewer/issues/46)) ([a8723e8](https://github.com/verygoodplugins/automem-graph-viewer/commit/a8723e876ad90a937a72f245f9b99cd9eb88fb55))
* **viewer:** send a click to one thing and let a new camera move replace the old one ([#47](https://github.com/verygoodplugins/automem-graph-viewer/issues/47)) ([34b435a](https://github.com/verygoodplugins/automem-graph-viewer/commit/34b435a9c53545d1987c31205db93101cb95b6d9))
* **viewer:** start with the inspector closed until a memory is selected ([#41](https://github.com/verygoodplugins/automem-graph-viewer/issues/41)) ([e2a9e48](https://github.com/verygoodplugins/automem-graph-viewer/commit/e2a9e48f145d9b72a0240ad82178683d1fbfdd5d))

## [0.5.0](https://github.com/verygoodplugins/automem-graph-viewer/compare/automem-graph-viewer-v0.4.0...automem-graph-viewer-v0.5.0) (2026-07-01)


### Features

* **expansion:** make the graph's growth felt — arrival glow, frontier ring, anchor toast, undo ([#20](https://github.com/verygoodplugins/automem-graph-viewer/issues/20)) ([9ae940b](https://github.com/verygoodplugins/automem-graph-viewer/commit/9ae940be0bfb558911c6ec7d8e6e77f42be6ae6e))
* **search:** turn results into a triage surface ([#23](https://github.com/verygoodplugins/automem-graph-viewer/issues/23)) ([f2c213f](https://github.com/verygoodplugins/automem-graph-viewer/commit/f2c213f1fbe502b3b4edf27692f4306894a10a9a))
* **ux:** truth & foundations — canonical palette, honest scope language, persistent settings ([#19](https://github.com/verygoodplugins/automem-graph-viewer/issues/19)) ([cc25224](https://github.com/verygoodplugins/automem-graph-viewer/commit/cc252240acf5d3fb3d7028b9d34ff8d5851c3174))
* **viewer:** LAN-reachable hand bridge, store-wide relationship counts, dev-proxy env fix ([#26](https://github.com/verygoodplugins/automem-graph-viewer/issues/26)) ([7972127](https://github.com/verygoodplugins/automem-graph-viewer/commit/797212714d483a7a9f2b563fafbf2e1377bef063))


### Bug Fixes

* **app:** remove duplicated connection block from stacked-PR merge ([#22](https://github.com/verygoodplugins/automem-graph-viewer/issues/22)) ([075fff5](https://github.com/verygoodplugins/automem-graph-viewer/commit/075fff55b2d59924e1cdeced32357e7c97e60ffb))
* **auth:** accept api_token as URL alias for token ([#25](https://github.com/verygoodplugins/automem-graph-viewer/issues/25)) ([a580aa8](https://github.com/verygoodplugins/automem-graph-viewer/commit/a580aa8c2f22cfd6e4f2586c174a589311c0277a))

## [0.4.0](https://github.com/verygoodplugins/automem-graph-viewer/compare/automem-graph-viewer-v0.3.0...automem-graph-viewer-v0.4.0) (2026-06-08)


### Features

* default to 2000-node sample with fitted camera ([#12](https://github.com/verygoodplugins/automem-graph-viewer/issues/12)) ([6d59a17](https://github.com/verygoodplugins/automem-graph-viewer/commit/6d59a17359d004633ad7a211299bcebb05160fcc))
* **search:** query the whole store via /recall and inject off-graph results ([#15](https://github.com/verygoodplugins/automem-graph-viewer/issues/15)) ([2ad7b11](https://github.com/verygoodplugins/automem-graph-viewer/commit/2ad7b119eb69ad9a1bf5f1272dd7cfde7f4f082a))

## [0.3.0](https://github.com/verygoodplugins/automem-graph-viewer/compare/automem-graph-viewer-v0.2.0...automem-graph-viewer-v0.3.0) (2026-04-24)


### Features

* unified filtering, relationship exploration & breadcrumb navigation ([#10](https://github.com/verygoodplugins/automem-graph-viewer/issues/10)) ([e58af6f](https://github.com/verygoodplugins/automem-graph-viewer/commit/e58af6f56b5836773ad3f80a6252b093eb701551))
* UX overhaul - animated transitions, selection gravity, remove focus mode ([#9](https://github.com/verygoodplugins/automem-graph-viewer/issues/9)) ([5a10938](https://github.com/verygoodplugins/automem-graph-viewer/commit/5a10938d0cc1025ac2a5f7db2ee163c428e23bad))


### Bug Fixes

* **ci:** fix CI workflow failing in 0s due to invalid hashFiles() usage ([#5](https://github.com/verygoodplugins/automem-graph-viewer/issues/5)) ([0363353](https://github.com/verygoodplugins/automem-graph-viewer/commit/0363353c1acdf8907110fa8d592474de02a63151))
* improve graph viewer UX interactions and discoverability ([#7](https://github.com/verygoodplugins/automem-graph-viewer/issues/7)) ([bfaed26](https://github.com/verygoodplugins/automem-graph-viewer/commit/bfaed261584e8af14f5e7c54637c0096394e4788))

## [0.2.0](https://github.com/verygoodplugins/automem-graph-viewer/compare/automem-graph-viewer-v0.1.0...automem-graph-viewer-v0.2.0) (2026-02-20)


### Features

* Add advanced UI features: bookmarks, lasso, pathfinding, tag cloud ([e2594a2](https://github.com/verygoodplugins/automem-graph-viewer/commit/e2594a22ff0703d47c863aa231bf291c00388c16))
* Add bimanual hand gesture controls and improve gesture UX ([83c35aa](https://github.com/verygoodplugins/automem-graph-viewer/commit/83c35aa1d97d2f0c4827a1e3bfae7cd5349ad64c))
* add embedded Graph Viewer with multi-stage Docker build ([b5a43dd](https://github.com/verygoodplugins/automem-graph-viewer/commit/b5a43dd8b2a4ef00ca5e4a7d3aecf0a9296ac5b6))
* add hand gesture control for memory graph navigation ([206a8ff](https://github.com/verygoodplugins/automem-graph-viewer/commit/206a8ffebec02dee267d5b198cff7a13dabf900a))
* Add hand interaction and laser pointer features ([3d9e706](https://github.com/verygoodplugins/automem-graph-viewer/commit/3d9e706b3d045eb7f6813c3bb509c8a9f0a285da))
* Add hand lock and grab gesture controls ([2b077c8](https://github.com/verygoodplugins/automem-graph-viewer/commit/2b077c879082bbde913d343f3f18c5bb0de085aa))
* Add hand recording and playback for automated testing ([4d4a990](https://github.com/verygoodplugins/automem-graph-viewer/commit/4d4a9909d208cf25fa182dca19a614826c48780e))
* Add hand tracking server and improve gesture logic ([37b52dc](https://github.com/verygoodplugins/automem-graph-viewer/commit/37b52dca1956cc238ff7f695ae133b54b315e08d))
* **graph-viewer:** add 2D hand overlay for life-size hand visualization ([83edb22](https://github.com/verygoodplugins/automem-graph-viewer/commit/83edb2230a5fbdb94fa563941bff5bfc4a375638))
* **graph-viewer:** add clustering with visual boundaries ([9d429b5](https://github.com/verygoodplugins/automem-graph-viewer/commit/9d429b5cbde5d0861a913058a411ca353b134629))
* **graph-viewer:** add gesture debug overlay and pinch ray laser ([ae6e51e](https://github.com/verygoodplugins/automem-graph-viewer/commit/ae6e51efe5538405bc472e87d98cef7a9ad41929))
* **graph-viewer:** add hand smoothing, ghost effect, grip indicator, and two-hand support ([705f7ce](https://github.com/verygoodplugins/automem-graph-viewer/commit/705f7cef7f6027b0ee2e900da7333c599cf5108d))
* **graph-viewer:** add keyboard navigation ([79d4bfc](https://github.com/verygoodplugins/automem-graph-viewer/commit/79d4bfc3f164d1d06a22537ec168a0f81f27315c))
* **graph-viewer:** add Obsidian-style settings panel ([917b6ff](https://github.com/verygoodplugins/automem-graph-viewer/commit/917b6ffa8e884da6d15805591a132141d215b8ca))
* **graph-viewer:** add relationship-styled edges and display controls ([3996ce7](https://github.com/verygoodplugins/automem-graph-viewer/commit/3996ce74d8505769a144672a79d78b4c9005e5d5))
* **graph-viewer:** add selection focus mode with highlights ([1a4087e](https://github.com/verygoodplugins/automem-graph-viewer/commit/1a4087ece9448a9c4fd24c39c77d48ff5b4c1052))
* **graph-viewer:** add server URL config to TokenPrompt ([fc8845b](https://github.com/verygoodplugins/automem-graph-viewer/commit/fc8845b07db576f87b510d4f152b61329aecd05b))
* **graph-viewer:** add smooth gestures, center-biased lasers, and ghost hand ([35e23e2](https://github.com/verygoodplugins/automem-graph-viewer/commit/35e23e24f8ff68dcd74607a3eb94b2a1551fce38))
* **graph-viewer:** add two-hand pinch manipulation for graph control ([242b8f1](https://github.com/verygoodplugins/automem-graph-viewer/commit/242b8f1688fd3e3674fdbd66af4cf3e6181a4d89))
* **graph-viewer:** enhance API proxy configuration and gesture controls ([5c139cb](https://github.com/verygoodplugins/automem-graph-viewer/commit/5c139cb32f539aea255d8f786bbfa705c8bbff0e))
* **graph-viewer:** fix hand mirroring and move cloud instead of camera ([9de6198](https://github.com/verygoodplugins/automem-graph-viewer/commit/9de61981147e1fbc16970fe2e9af8fe6229e4a61))
* **graph-viewer:** improve hand tracking bridge status ([a92c2e0](https://github.com/verygoodplugins/automem-graph-viewer/commit/a92c2e0785b92fa8aa81a5b50da1ae1d7f69640d))
* **graph-viewer:** Master Hand style volumetric hands ([32d1f78](https://github.com/verygoodplugins/automem-graph-viewer/commit/32d1f78f3eedbb2089da7f2775e8641f63ef64d9))
* **graph-viewer:** puffy white Mario-style gloves with inverted depth ([3c0bb81](https://github.com/verygoodplugins/automem-graph-viewer/commit/3c0bb8136daaa291440b239b40fd654a63d3f3b2))
* **graph-viewer:** single-hand pull/push and two-hand compound rotation ([97fc7c1](https://github.com/verygoodplugins/automem-graph-viewer/commit/97fc7c1b73efae629b80674cd5278549ce8618aa))
* Improve hand tracking and gesture control UX ([2a7e956](https://github.com/verygoodplugins/automem-graph-viewer/commit/2a7e9560fd6efb6d96ca4747ab35318e3817658c))
* iPhone hand tracking with adaptive zoom + LiDAR depth ([2cf10d7](https://github.com/verygoodplugins/automem-graph-viewer/commit/2cf10d71aa52a88fb74967e3b5da3cd602b8f5a5))
* Refactor hand cursor and force layout logic ([caa587f](https://github.com/verygoodplugins/automem-graph-viewer/commit/caa587f6b39cb50ca161624660d1a95cdf500462))
* **viewer:** add standalone graph-viewer runtime files ([27004c2](https://github.com/verygoodplugins/automem-graph-viewer/commit/27004c2b52200367c25289d899230bba752e684b))
* **viewer:** externalize visualizer with /viewer compatibility routes ([1642f31](https://github.com/verygoodplugins/automem-graph-viewer/commit/1642f31d95a8b093bb73e0919851cca28df6d819))


### Bug Fixes

* Add tracking source toggle and improve hand gesture cleanup ([57cd33a](https://github.com/verygoodplugins/automem-graph-viewer/commit/57cd33a5b6ca37ae60abbf168711c697f278bcdc))
* Add ws dependency and update Vite scripts ([a30654b](https://github.com/verygoodplugins/automem-graph-viewer/commit/a30654bdcdfc477fedb0e2c55250b79413143e0e))
* **graph-viewer:** start graph still, add version indicator ([d3b8337](https://github.com/verygoodplugins/automem-graph-viewer/commit/d3b8337bd68ed4cea1a5dedaebb1b6c101e15a93))
* **graph-viewer:** un-mirror hand and invert depth direction ([6713824](https://github.com/verygoodplugins/automem-graph-viewer/commit/6713824409de75860a434ef326c75e9142ff64b0))
* Improve hand gesture controls and add reset view ([61b36f5](https://github.com/verygoodplugins/automem-graph-viewer/commit/61b36f5373af0224ddaefd8e05c049c1283c96aa))
* Remove advanced hand interaction and laser features ([51f0918](https://github.com/verygoodplugins/automem-graph-viewer/commit/51f09181e315722a5a968c107cb4f0627cdfd7d4))
* set Vite base path for embedded viewer assets ([e125dd9](https://github.com/verygoodplugins/automem-graph-viewer/commit/e125dd931a3b30ab2764a88e2591a2a33ff044a6))
* Update iPhone hand tracking landmark mapping and debug logs ([63be86b](https://github.com/verygoodplugins/automem-graph-viewer/commit/63be86b0cb122845b736d8ed8a43d22046cc35cb))


### Performance Improvements

* **graph-viewer:** major performance optimizations for 500+ nodes ([d4da4d3](https://github.com/verygoodplugins/automem-graph-viewer/commit/d4da4d3317df569e7ef9e5155f55722ca5a5f982))

## [0.1.0] - 2026-02-20

### Added

- Initial split from `verygoodplugins/automem` using `git subtree split`.
