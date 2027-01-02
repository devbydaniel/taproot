# Changelog

## [0.34.0](https://github.com/devbydaniel/taproot/compare/taproot-v0.33.0...taproot-v0.34.0) (2027-01-02)


### Features

* wake chats and open new ones through the agent API ([#55](https://github.com/devbydaniel/taproot/issues/55)) ([12089fc](https://github.com/devbydaniel/taproot/commit/12089fcc15e130cb9dcaf5f52938d931e500733f))

## [0.33.0](https://github.com/devbydaniel/taproot/compare/taproot-v0.32.0...taproot-v0.33.0) (2026-12-26)


### Features

* connect chats to any AG-UI agent, and show answers as they are written ([#51](https://github.com/devbydaniel/taproot/issues/51)) ([34c0f3d](https://github.com/devbydaniel/taproot/commit/34c0f3de45fde8ff5a5781665dc648db45392284))

## [0.32.0](https://github.com/devbydaniel/taproot/compare/taproot-v0.31.0...taproot-v0.32.0) (2026-12-26)


### Features

* MIT license and an arm64 image ([#47](https://github.com/devbydaniel/taproot/issues/47)) ([179098c](https://github.com/devbydaniel/taproot/commit/179098cb5efeef36123ee56784bd86c199b6838e))
* optional password login and API token ([#45](https://github.com/devbydaniel/taproot/issues/45)) ([7ad5e30](https://github.com/devbydaniel/taproot/commit/7ad5e30e48e16c5c952ffcc2a6bbb9af158fe4e8))


### Bug Fixes

* take today from TAPROOT_TIME_ZONE in the agent API, and default to UTC ([#46](https://github.com/devbydaniel/taproot/issues/46)) ([6011af1](https://github.com/devbydaniel/taproot/commit/6011af1fb841b16b61321b640149fb170044d4d3))

## [0.31.0](https://github.com/devbydaniel/taproot/compare/taproot-v0.30.0...taproot-v0.31.0) (2026-12-23)


### Features

* drop the date chip and page label from task list rows ([#44](https://github.com/devbydaniel/taproot/issues/44)) ([a1455d8](https://github.com/devbydaniel/taproot/commit/a1455d89d0754a33f321b3afaec10cd17f4510e7))


### Bug Fixes

* **deps:** update es-toolkit past GHSA-mc5p-3gj7-h877 ([#42](https://github.com/devbydaniel/taproot/issues/42)) ([f3376e2](https://github.com/devbydaniel/taproot/commit/f3376e22263a3b54d5f6dfb26de3b3a9b6d747d3))

## [0.30.0](https://github.com/devbydaniel/taproot/compare/taproot-v0.29.0...taproot-v0.30.0) (2026-12-23)


### Features

* configurable server time zone, bundled server, one Node version ([#41](https://github.com/devbydaniel/taproot/issues/41)) ([1b5d59e](https://github.com/devbydaniel/taproot/commit/1b5d59e7feb74af24493d948b65b4d3b61f18bc0))
* show the task state badge on block references to tasks ([#39](https://github.com/devbydaniel/taproot/issues/39)) ([d206f00](https://github.com/devbydaniel/taproot/commit/d206f00b0480938427c628ab5811fc64075b08e7))

## [0.29.0](https://github.com/devbydaniel/taproot/compare/taproot-v0.28.0...taproot-v0.29.0) (2026-12-21)


### Features

* drag bullets to move blocks within an outline ([#37](https://github.com/devbydaniel/taproot/issues/37)) ([2b25fb1](https://github.com/devbydaniel/taproot/commit/2b25fb104c19ed371b6dec7f80910f7dd7aa1c3f))

## [0.28.0](https://github.com/devbydaniel/taproot/compare/taproot-v0.27.0...taproot-v0.28.0) (2026-12-20)


### Features

* add ((block references)) that show another block's text inline ([5937139](https://github.com/devbydaniel/taproot/commit/5937139d9be5c7abe2fe352f6765bd3fc6a87459))
* add a WAIT task state with its own Waiting tab ([#35](https://github.com/devbydaniel/taproot/issues/35)) ([a991a05](https://github.com/devbydaniel/taproot/commit/a991a05f50e76c8e583ffed59497d9b9d2f42374))
* show the open tasks referencing a block in its zoom view ([#36](https://github.com/devbydaniel/taproot/issues/36)) ([e969ac0](https://github.com/devbydaniel/taproot/commit/e969ac09ffa935f26c13fc781783a77f1b8183e2))


### Bug Fixes

* centre the task state badge on its line ([a991a05](https://github.com/devbydaniel/taproot/commit/a991a05f50e76c8e583ffed59497d9b9d2f42374))
* **deps:** update ws, cross-spawn and semver past known vulnerabilities ([c16b28b](https://github.com/devbydaniel/taproot/commit/c16b28b647d1ada06210a84fd1803cb26cbe8450))

## [0.27.0](https://github.com/devbydaniel/taproot/compare/taproot-v0.26.0...taproot-v0.27.0) (2026-11-29)


### Features

* add a Monday-to-Friday work week view to the calendar ([c34a393](https://github.com/devbydaniel/taproot/commit/c34a3936d1488976ec3e215dbcb714d94b830192))
* focus on the edited block from the command palette, and resume editing when it closes ([dbb6389](https://github.com/devbydaniel/taproot/commit/dbb63899dccdb3f421f711755012f3bd9ee1cfd3))
* open the calendar on the work week and list it first ([11fae91](https://github.com/devbydaniel/taproot/commit/11fae91fe68301125972bc977da44f0934bf1af3))
* per-view actions in the command palette, Mod+1–5 navigation and a search field on the pages list ([a08d190](https://github.com/devbydaniel/taproot/commit/a08d190be3821528aba725b55f9518f1cab94715))
* show a calendar event's full title on hover ([3006dc8](https://github.com/devbydaniel/taproot/commit/3006dc83bfabbf7cbe69ec037cfb16ee8c23ee5b))
* start a chat from the mobile block toolbar, and label its TODO button ([54e3ab4](https://github.com/devbydaniel/taproot/commit/54e3ab4a37c5e4b0624866a4bf1b545eec8d5503))
* swap the chat send button for stop while the assistant works ([3aca5e1](https://github.com/devbydaniel/taproot/commit/3aca5e120ca13ed338f967b43040a20207ab17f0))


### Bug Fixes

* keep the checkbox icon on the mobile toolbar's TODO button ([9f58202](https://github.com/devbydaniel/taproot/commit/9f582026b089ff3b09e43fbc828bd1b564356f46))

## [0.26.0](https://github.com/devbydaniel/taproot/compare/taproot-v0.25.0...taproot-v0.26.0) (2026-11-29)


### Features

* add NEXT, MAYB and DROP task states with a tabbed Tasks page ([#32](https://github.com/devbydaniel/taproot/issues/32)) ([aafb245](https://github.com/devbydaniel/taproot/commit/aafb245239dcf2e9eb0470669e47e95e13b77c67))
* focus the chat composer when entering a chat ([b99f298](https://github.com/devbydaniel/taproot/commit/b99f29847eb39b22506088235a737639d8eac840))
* keep an open chat in the active chats sidebar until you leave it ([79a29c0](https://github.com/devbydaniel/taproot/commit/79a29c02923cc92028877b4e8c8a15e5bd5392b6))

## [0.25.0](https://github.com/devbydaniel/taproot/compare/taproot-v0.24.0...taproot-v0.25.0) (2026-11-29)


### Features

* keep triaged tasks in the inbox until leaving the tasks view ([cce7109](https://github.com/devbydaniel/taproot/commit/cce7109b02288369492673e8d28ea766839f5fbe))
* paginate the pages view ([76fab21](https://github.com/devbydaniel/taproot/commit/76fab2129c5d23300cd44d98283a975143006ac2))
* show running chats and unread replies in the sidebar and chat header ([ad1257d](https://github.com/devbydaniel/taproot/commit/ad1257d6d3db28460ef0273a7c8fecee026a94a9))


### Bug Fixes

* **deps:** hoist React 19 to the root instead of React 18 ([25a1e8b](https://github.com/devbydaniel/taproot/commit/25a1e8bafd6cf4011528076312612810efe3c1a2))
* give chats accurate relative times ([b470014](https://github.com/devbydaniel/taproot/commit/b4700147bc78893babe5d0f28978f2b25d09ab83))

## [0.24.0](https://github.com/devbydaniel/taproot/compare/taproot-v0.23.1...taproot-v0.24.0) (2026-11-29)


### Features

* chat with the assistant from a /chat node ([a0b3953](https://github.com/devbydaniel/taproot/commit/a0b395344bb61acb2955d6fa70a43bcca14a188a))
* list chats in a Chats view and start new ones ([ed20480](https://github.com/devbydaniel/taproot/commit/ed2048090d33888aaa7e9840810db37df91c2893))
* read chat transcripts through the agent API ([04a27f2](https://github.com/devbydaniel/taproot/commit/04a27f24ad666653265c6fe00dd5468fb9ed0221))
* send chat messages to the assistant via agentqueue ([7625a98](https://github.com/devbydaniel/taproot/commit/7625a98c1854d249c7163134de7256db5b9867ba))
* store assistant chats and accept their activities ([0398644](https://github.com/devbydaniel/taproot/commit/03986449d2d6e222d2fa30f81fea1a210195b7f3))

## [0.23.1](https://github.com/devbydaniel/taproot/compare/taproot-v0.23.0...taproot-v0.23.1) (2026-11-27)


### Bug Fixes

* stop treating [#1234](https://github.com/devbydaniel/taproot/issues/1234) issue numbers as page tags ([b6565e8](https://github.com/devbydaniel/taproot/commit/b6565e8e19281a345bab91922de531e62688d297))

## [0.23.0](https://github.com/devbydaniel/taproot/compare/taproot-v0.22.0...taproot-v0.23.0) (2026-11-26)


### Features

* add /calendar week/day view for scheduled tasks ([658f740](https://github.com/devbydaniel/taproot/commit/658f74055bcfe1e9a3bbcfcb667351518b27967f))
* mirror the Google calendar into a read-only server cache ([a74a11f](https://github.com/devbydaniel/taproot/commit/a74a11f9cbd038c3fe6c7db0d8f55235d9529e83))
* open the calendar on 08:00-20:00 and keep completed tasks in place ([d26f1e8](https://github.com/devbydaniel/taproot/commit/d26f1e8249b6e7827b2fe32717746fca8845cde3))
* parse and render &lt;HH:MM&gt; task time tokens ([f929ef2](https://github.com/devbydaniel/taproot/commit/f929ef2c055c22be39e6cfb38e815e0086a8373e))
* schedule tasks from a calendar sidebar and by tap on phones ([33b82ad](https://github.com/devbydaniel/taproot/commit/33b82ad143c25e21df92aeb25ddaf7e8addc2e12))
* schedule tasks from a page's task section ([d06497b](https://github.com/devbydaniel/taproot/commit/d06497b97223db79815d0e5285867d0577922133))
* show synced Google events in the calendar ([440dc26](https://github.com/devbydaniel/taproot/commit/440dc26ae1b608a362e08ac721ee704fd65dc95d))


### Bug Fixes

* **deps:** patch hono, katex, source-map-js and zod advisories ([99bc8d1](https://github.com/devbydaniel/taproot/commit/99bc8d1e28205e888fa5944e50e51a1ef2004263))
* fall back to cached data when offline reads stall ([fbdd8b4](https://github.com/devbydaniel/taproot/commit/fbdd8b4ce8e37bd04f758f7f03ecbe16c4dde09a))
* show the date pill below the task title in the calendar sidebar ([cce1aa5](https://github.com/devbydaniel/taproot/commit/cce1aa56175375558cb1e12c94377f1c1687f30f))
* widen the calendar task pane and drop the desktop drag hint ([6009bc5](https://github.com/devbydaniel/taproot/commit/6009bc575383d98cbf488bd54432661ab66fcd05))

## [0.22.0](https://github.com/devbydaniel/taproot/compare/taproot-v0.21.0...taproot-v0.22.0) (2026-09-06)


### Features

* add inline mobile block editing shortcuts ([a72b88f](https://github.com/devbydaniel/taproot/commit/a72b88fd2b9f8dff18aed7b1bef1897c9493747b))


### Bug Fixes

* render task checkboxes in zoomed block titles ([5b170ce](https://github.com/devbydaniel/taproot/commit/5b170ce598240b7e765294d2030864d90f35ecb7))

## [0.21.0](https://github.com/devbydaniel/taproot/compare/taproot-v0.20.0...taproot-v0.21.0) (2026-09-02)


### Features

* expand task children in daily agenda ([5f0dde5](https://github.com/devbydaniel/taproot/commit/5f0dde5044bf5062cffc99d45c4ce9663736c805))
* show block context in side pane ([9f35886](https://github.com/devbydaniel/taproot/commit/9f35886d83a220455de49d00ef53fbcfd93e369f))

## [0.20.0](https://github.com/devbydaniel/taproot/compare/taproot-v0.19.0...taproot-v0.20.0) (2026-08-30)


### Features

* add mobile block editing toolbar ([91ca846](https://github.com/devbydaniel/taproot/commit/91ca846d30be0a45ce1389b449d5efc3e2be4012))

## [0.19.0](https://github.com/devbydaniel/taproot/compare/taproot-v0.18.0...taproot-v0.19.0) (2026-08-24)


### Features

* add bullet context menu ([f0a1e12](https://github.com/devbydaniel/taproot/commit/f0a1e123b2a5f8733d738a24fd61efc29399216d))
* add shift-click page pane ([b8a6ceb](https://github.com/devbydaniel/taproot/commit/b8a6cebfd2aaee3a7f7165220485857dfe01b60b))
* autocomplete page tags ([aeed42d](https://github.com/devbydaniel/taproot/commit/aeed42dd7ad854b049d645e9d978451dfbe3369f))
* open pinned pages in side pane ([1ab54bb](https://github.com/devbydaniel/taproot/commit/1ab54bbaab9d9da0ddac203da039226ad2004c3c))


### Bug Fixes

* add clickable bullets to page tasks ([d5519a8](https://github.com/devbydaniel/taproot/commit/d5519a827d4c83683fa2a44b65b0caac43c77b52))

## [0.18.0](https://github.com/devbydaniel/taproot/compare/taproot-v0.17.0...taproot-v0.18.0) (2026-08-18)


### Features

* add page deletion ([2781016](https://github.com/devbydaniel/taproot/commit/27810168be9474ba6879cfb5293a9dbb19313668))
* add page rename functionality ([011adb4](https://github.com/devbydaniel/taproot/commit/011adb45b82e2e5e120fc70dd6d0a703f67eb976))

## [0.17.0](https://github.com/devbydaniel/taproot/compare/taproot-v0.16.0...taproot-v0.17.0) (2026-08-11)


### Features

* **client:** filter page items by assigned references ([327733c](https://github.com/devbydaniel/taproot/commit/327733ca1e2a73ebdf3eed426d229f7f71c40591))

## [0.16.0](https://github.com/devbydaniel/taproot/compare/taproot-v0.15.0...taproot-v0.16.0) (2026-08-09)


### Features

* add page tags ([ce8ac17](https://github.com/devbydaniel/taproot/commit/ce8ac17a88f097b609b3bead88b4e1f7623e5a34))
* **client:** add expandable YouTube previews ([0e84b83](https://github.com/devbydaniel/taproot/commit/0e84b833f350b243cdebf0e874c695e1177a72e3))
* **client:** choose pin destination from page ([1aad931](https://github.com/devbydaniel/taproot/commit/1aad931e9b68fb87ba05c22309027f7191ae68b0))


### Bug Fixes

* **deps:** override vulnerable nanoid versions ([1c45cf6](https://github.com/devbydaniel/taproot/commit/1c45cf69f1be6f412ca2b17a156a096c0c4c3377))

## [0.15.0](https://github.com/devbydaniel/taproot/compare/taproot-v0.14.0...taproot-v0.15.0) (2026-08-07)


### Features

* **client:** agenda widget on daily pages ([#16](https://github.com/devbydaniel/taproot/issues/16)) ([0a86f03](https://github.com/devbydaniel/taproot/commit/0a86f03284c736ea9464ea31104ed8bfb6fa71c8))
* **client:** keyboard triage and assign-to-page on the Tasks page ([#18](https://github.com/devbydaniel/taproot/issues/18)) ([676315b](https://github.com/devbydaniel/taproot/commit/676315b029ce410c41d4a7f94a649ff53c49ce83))

## [0.14.0](https://github.com/devbydaniel/taproot/compare/taproot-v0.13.0...taproot-v0.14.0) (2026-08-07)


### Features

* /write markdown doc blocks with API access ([#14](https://github.com/devbydaniel/taproot/issues/14)) ([4867225](https://github.com/devbydaniel/taproot/commit/48672252f6539921a21804daffe31d517e2cd65e))
* reschedule tasks from the Tasks page with a date pill ([5b81592](https://github.com/devbydaniel/taproot/commit/5b815929d9e472ce56c3c9c906dec24b4965ed43))

## [0.13.0](https://github.com/devbydaniel/taproot/compare/taproot-v0.12.0...taproot-v0.13.0) (2026-07-26)


### Features

* group pinned pages into folders ([b10a517](https://github.com/devbydaniel/taproot/commit/b10a51731e66f7c3fb60442798ddff1aab0378a4))

## [0.12.0](https://github.com/devbydaniel/taproot/compare/taproot-v0.11.0...taproot-v0.12.0) (2026-07-26)


### Features

* **client:** inset sidebar app shell with shadcn Sidebar ([ced9197](https://github.com/devbydaniel/taproot/commit/ced9197f068c81f0e3eda1de1959dbb17ff33b4b))
* **client:** journal opens today with calendar navigation ([5c63df7](https://github.com/devbydaniel/taproot/commit/5c63df7f2c39b6a73caf730d6d1fb909288119e7))
* **client:** zinc + teal design tokens matching the Ayunis visual system ([a4bf155](https://github.com/devbydaniel/taproot/commit/a4bf155c2c10c9fe036dec4b6c4650c0e6318be1))


### Bug Fixes

* drop text updates for blocks that no longer exist ([0488ef8](https://github.com/devbydaniel/taproot/commit/0488ef811ee12407fcdf68012c9d47a819663400))

## [0.11.0](https://github.com/devbydaniel/taproot/compare/taproot-v0.10.0...taproot-v0.11.0) (2026-07-26)


### Features

* breadcrumbs in linked references ([968a49d](https://github.com/devbydaniel/taproot/commit/968a49d24a6fa6aca3978b5c4a7f3fe69f46f7c8))
* edit blocks inline from linked references ([6b5b9da](https://github.com/devbydaniel/taproot/commit/6b5b9da938ecb668e9114a468b306bbd0a10f909))
* installable PWA with full offline read and write ([55a0b71](https://github.com/devbydaniel/taproot/commit/55a0b717195a81a58c667a9012e5e7b8c286559d))
* move page tasks section below the outline ([2734d2a](https://github.com/devbydaniel/taproot/commit/2734d2ac3d8704d8f4bdc0b6acfa92dec30c8163))
* since= filter to time-scope linked references ([3941c7f](https://github.com/devbydaniel/taproot/commit/3941c7f021ff43433838ba18e4d9e7da9960bf48))


### Bug Fixes

* bump GitHub Actions to Node 24 runtimes ([d693c06](https://github.com/devbydaniel/taproot/commit/d693c061b271bd0dd138f70a4ff461becad537a8))
* make linked references editable on the journal ([40a039e](https://github.com/devbydaniel/taproot/commit/40a039ec0d9714b0aa0e5d6ca6eef1dc007f2af3))

## [0.10.0](https://github.com/devbydaniel/taproot/compare/taproot-v0.9.0...taproot-v0.10.0) (2026-07-12)


### Features

* tasks page with inbox, due, and planned sections ([3b9fc2a](https://github.com/devbydaniel/taproot/commit/3b9fc2a512fdfe82dd05716f8e54605d1e57e1af))

## [0.9.0](https://github.com/devbydaniel/taproot/compare/taproot-v0.8.0...taproot-v0.9.0) (2026-07-12)


### Features

* agent-facing HTTP API under /api/agent with OpenAPI schema ([7d6168a](https://github.com/devbydaniel/taproot/commit/7d6168ab1249c756e64460becad2e68fda46cc83))

## [0.8.0](https://github.com/devbydaniel/taproot/compare/taproot-v0.7.1...taproot-v0.8.0) (2026-07-12)


### Features

* order linked reference groups with newest daily notes first ([90c728f](https://github.com/devbydaniel/taproot/commit/90c728f0a7d85f5af809fde4c04635feecb35a2f))
* recurring tasks via &lt;every ...&gt; rules ([25eed85](https://github.com/devbydaniel/taproot/commit/25eed85b40c79efb1daaf946224f87ef4131c4db))
* schedule bullets onto daily pages with natural-language dates ([f5ddd2b](https://github.com/devbydaniel/taproot/commit/f5ddd2ba9a069fce5f39aea92e16053303065909))

## [0.7.1](https://github.com/devbydaniel/taproot/compare/taproot-v0.7.0...taproot-v0.7.1) (2026-07-10)


### Bug Fixes

* **deps:** repair lockfile corrupted by npm overrides bug ([5d2cf9b](https://github.com/devbydaniel/taproot/commit/5d2cf9b8fc543322a0c2fde2dfacb9a84a8a8d2b))

## [0.7.0](https://github.com/devbydaniel/taproot/compare/taproot-v0.6.0...taproot-v0.7.0) (2026-07-10)


### Features

* clickable URLs in bullets with site favicons ([fa8ac37](https://github.com/devbydaniel/taproot/commit/fa8ac3738bdafd158c3e8acc2aa21989990ef525))
* drag and drop reordering of pinned pages in the sidebar ([a6c5205](https://github.com/devbydaniel/taproot/commit/a6c52053f84edb911e4e347564df2cdce1bde167))
* pressing Enter on an empty bullet outdents it ([4df7217](https://github.com/devbydaniel/taproot/commit/4df7217b6c9e361eebd3739e465e9b46675bedda))


### Bug Fixes

* **deps:** override lodash-es to 4.18.1 to resolve high npm audit advisory ([c006405](https://github.com/devbydaniel/taproot/commit/c0064051b02e654e65bf572833a3d3af98f1bd35))

## [0.6.0](https://github.com/devbydaniel/taproot/compare/taproot-v0.5.0...taproot-v0.6.0) (2026-07-07)


### Features

* collapsible bullets with persisted state ([1508739](https://github.com/devbydaniel/taproot/commit/1508739844054ef8f4a7c290fa325ec606a93e5a))
* drawing blocks with embedded Excalidraw ([ab439db](https://github.com/devbydaniel/taproot/commit/ab439dbe26929a0af2e9e22dded767ab18f4ac47))

## [0.5.0](https://github.com/devbydaniel/taproot/compare/taproot-v0.4.0...taproot-v0.5.0) (2026-07-06)


### Features

* PWA manifest + icons and responsive mobile layout ([5c479a2](https://github.com/devbydaniel/taproot/commit/5c479a2f140c5ced4e70cf546ff7be8ec30daadf))

## [0.4.0](https://github.com/devbydaniel/taproot/compare/taproot-v0.3.0...taproot-v0.4.0) (2026-07-06)


### Features

* focus today's entry when opening the journal ([dfb8454](https://github.com/devbydaniel/taproot/commit/dfb84548c1bdc19cacea1ee4366bf72679148d7e))
* open-tasks section on pages listing tasks that link to them ([bfd1225](https://github.com/devbydaniel/taproot/commit/bfd12253929713ba5db94cb336e16e49f1b9f135))

## [0.3.0](https://github.com/devbydaniel/taproot/compare/taproot-v0.2.0...taproot-v0.3.0) (2026-07-06)


### Features

* cmd+j opens the journal, hotkeys via @tanstack/react-hotkeys ([502e72b](https://github.com/devbydaniel/taproot/commit/502e72b1470be9dde41cec6e382f0b23d34765d6))
* sprout favicon matching the sidebar brand icon ([63dd6b7](https://github.com/devbydaniel/taproot/commit/63dd6b77e08447e6b4d033c68d4bd389d47771b4))

## [0.2.0](https://github.com/devbydaniel/taproot/compare/taproot-v0.1.0...taproot-v0.2.0) (2026-07-06)


### Features

* auto-focus page content on navigation (cmd+k, links, daily nav) ([0d95d0d](https://github.com/devbydaniel/taproot/commit/0d95d0d3b5bcb984418368588602959dde535103))
* cmd+k command palette for page search ([c170f09](https://github.com/devbydaniel/taproot/commit/c170f09a6e1bbb80c8425ced31c2d5285afdad43))
* drizzle-kit migrations — schema.ts as single source of truth ([53e37ad](https://github.com/devbydaniel/taproot/commit/53e37add627b3c8b3265c06ec28d22ae6240e3eb))
* drop the sidebar new-page form — cmd+k covers page creation ([30e56c5](https://github.com/devbydaniel/taproot/commit/30e56c5d8324fc4735cdfdbfb06b882dbd5c3657))
* hono rpc — client fetchers typed end-to-end from the server routes ([7029baa](https://github.com/devbydaniel/taproot/commit/7029baa027a5475ea7fe87ced8824b926cbe284c))
* journal — daily-note pages with infinite-scroll view and day navigation ([bbb78f6](https://github.com/devbydaniel/taproot/commit/bbb78f6696aad820a2b2ac5c4c850fc2d4b3ae54))
* linked references on journal days; / redirects to journal ([57e7693](https://github.com/devbydaniel/taproot/commit/57e7693cf17af375be57166a7fd2d9dd496ed326))
* pin pages to the sidebar; dark-mode toggle ([d25dae3](https://github.com/devbydaniel/taproot/commit/d25dae354d42c7adc6fd0f6fd6d3631e17c835e3))
* quality gates — eslint, jscpd, knip, husky hooks, github actions ci ([5a06f02](https://github.com/devbydaniel/taproot/commit/5a06f02843a87a558e334a953b72266763a362fb))
* replace sidebar page list with a dedicated /pages view ([7da7684](https://github.com/devbydaniel/taproot/commit/7da7684ed9049ed683ffbe445640080b252f0001))
* taproot MVP — self-hosted fractal outliner ([0cbd020](https://github.com/devbydaniel/taproot/commit/0cbd02015e0b1c1292c3c61aba4f72e3c4e630e1))
* tasks — TODO/DONE blocks with checkbox UI and aggregate view ([d93fc69](https://github.com/devbydaniel/taproot/commit/d93fc694ac1648d16955a2b3f20f17f8fddf1a68))
* zod op schemas — validate writes at the HTTP boundary ([f3f8fab](https://github.com/devbydaniel/taproot/commit/f3f8fab2f3883991448115a221a821d19184c247))


### Performance Improvements

* batch backend queries; fix completedAt reset on every reindex ([bc7673e](https://github.com/devbydaniel/taproot/commit/bc7673e23fcbcbffc13ce28482e784cfe213d122))
