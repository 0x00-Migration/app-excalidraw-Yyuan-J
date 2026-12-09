# Excalidraw for Dopame OS

中文 | [English](README.en.md)

> 状态：迁移完成，待主办方验收（2026-12-09）。用 acdev 1.2.3（1.2.3-ces.7）打包通过（`acdev check`、`acdev build`），12 个端到端测试在真实运行时里连续跑两遍，全部通过（见「端到端测试」）。

把 [Excalidraw](https://github.com/excalidraw/excalidraw) 手绘风格白板做成 Dopame 应用：一个人画，或几个窗口进同一个协作房间一起画；插图片；生成只读分享链接。协作服务器 [excalidraw-room](https://github.com/excalidraw/excalidraw-room) 并进了应用自己的后端，房间画面、图片和分享链接都存在这台电脑上，不用联网。

## 原项目

| 项 | 内容 |
|---|---|
| 项目 | Excalidraw（白板）和 excalidraw-room（协作中继） |
| 版本 | Excalidraw `master` 提交 [`4372494`](https://github.com/excalidraw/excalidraw/commit/4372494)（2026-12-04）。按比赛清单的要求迁 master：excalidraw-app 没有单独发版 |
| 子模块 | `upstream/` 指向上面这个提交，没有改动；改动都在 `patches/` 里 |
| 许可证 | MIT（见 `LICENSE`，原样复制自 Excalidraw）。excalidraw-room 也是 MIT，`src/room.js` 文件头写了出处 |

## 怎么装

```sh
git clone --recursive https://github.com/0x00-Migration/app-excalidraw-Yyuan-J.git
cd app-excalidraw-Yyuan-J
bun install --frozen-lockfile   # 装后端要打进包的 socket.io（要联网，只在第一次）
acdev build          # 打出 .acde/
acdev install        # 装进 Dopame OS
```

打开应用就能用，不用补依赖、改配置或敲命令。页面已经构建好放在 `web/` 里，所以 `acdev build` 不需要 Node.js 和 pnpm；只有后端用到的 socket.io 要先用 `bun install` 装好（官方 CI 也是先 `bun install --frozen-lockfile` 再 `acdev build`）。

想从源码重新构建页面（要 Node.js 和网络装依赖）：

```sh
bun scripts/build.mjs   # upstream/ + patches/ → web/
```

## 改了什么，为什么

### 应用的结构

| 部分 | 文件 | 做什么 |
|---|---|---|
| 页面 | `web/`（由 `scripts/build.mjs` 构建） | excalidraw-app 的 Vite 构建结果，加上 `patches/` 里的 8 个补丁。配置里是 `"public": "web"`、`"entry": "web/index.html"` |
| 后端 | `src/server.js` | 一个进程做 excalidraw.com 三个服务的事：协作中继、房间存储（原来是 Firebase Firestore 和 Storage）、分享链接存储（原来是 json.excalidraw.com） |
| 协作中继 | `src/room.js` | excalidraw-room 的 socket.io 中继，约 100 行，并进后端 |
| 总管能调用 | `src/page/actions.js` | 构建时复制成 `web/dopame-actions.js`，作为页面的一个模块脚本 |
| 运行时样式修正 | `src/page/dopame.css` | 构建时复制成 `web/dopame.css`。Dopame 运行时（acde 1.1.1-ces.4）把对话框的遮罩（`position: fixed`）画在对话框上面，对话框发灰、按钮点不到；改成 `position: absolute` 后遮罩回到对话框下面 |

### 补丁（`patches/`，按顺序打在 `upstream/` 上）

| 补丁 | 改了什么 | 为什么 |
|---|---|---|
| 0001 | 加密改用 [@noble/ciphers](https://github.com/paulmillr/noble-ciphers) 的 AES-GCM | Dopame 页面里的 `crypto.subtle` 只有 `digest`，没有 AES-GCM。密钥格式不变（JWK 的 `k`，22 个字符），IV 12 字节，标签放在密文后面，和 Web Crypto 写出的一模一样。在 Node 里对比过：同样的密钥和 IV，两边的密文逐字节相同，可以互相解开 |
| 0002 | `data/firebase.ts` 改成调用应用自己的后端；去掉 Firebase SDK 和 PWA（service worker、manifest） | 官方存储在 Firebase，要联网也要账号。函数名保持原样，其他代码不用动。分享链接用后端实现的同一套 json.excalidraw.com 接口（`/api/v2/`），`data/index.ts` 只改了地址 |
| 0003 | 「停止协作」的 `window.confirm` 换成页面里的对话框 | 运行时没有 `window.confirm` |
| 0004 | 菜单和欢迎页加「打开链接…」：粘贴房间链接或分享链接打开 | 窗口没有地址栏，别人发来的链接没处粘贴。同时加了 `window.excalidrawDopame`，给总管动作和测试用 |
| 0005 | 字体用应用里带的，不从 CDN 下载；去掉统计脚本；去掉 Excalidraw+ 的广告、注册链接和「导出到 Excalidraw+」 | 应用不能依赖外网；Excalidraw+ 是收费网站 |
| 0006 | 新功能「我的画板」（见下面「新功能」） | |
| 0007 | 主菜单加「新窗口」（New window），调用页面脚本里的 `window.dopameOpenNewWindow` | 两个窗口进同一个房间要有地方开第二个窗口；配置里同时声明了 `open` 能力 |
| 0008 | 「我的画板」里删除、撤回、覆盖前的确认框改成普通对话框：只有问题和两个按钮，**删除**（或 **撤回** / **打开**）和 **取消** | 原来用的是 Excalidraw 的覆盖确认框，下面还带「导出为图片 / 保存到本地 / 导出到 Excalidraw+」几块，和删除无关，容易点错 |

### 后端接口

页面和后端同源（`http://acde.local`），只走这几个固定接口。存的都是页面加密后的内容，密钥在链接的 `#` 后面，从不发给后端，和原来的服务一样。

| 接口 | 做什么 |
|---|---|
| `GET /api/scenes/<房间>` | 读房间画面 `{ rev, scene: { sceneVersion, iv, ciphertext } }` |
| `PUT /api/scenes/<房间>?rev=<n>` | 存房间画面。期间别的窗口存过（rev 变了）就返回 409 和最新的，页面合并后再存，相当于原来 Firestore 的事务 |
| `GET` / `PUT /api/files/<rooms 或 shareLinks>/<id>/<文件>` | 房间和分享链接里的图片 |
| `POST /api/v2/post/`、`GET /api/v2/<id>` | 分享链接（json.excalidraw.com 的接口） |
| `GET /api/boards`、`GET` / `PUT` / `DELETE /api/boards/<id>` | 新功能：保存的画板 |
| `DELETE /api/scenes/<房间>`、`DELETE /api/v2/<id>` | 新功能：删除房间、撤回分享链接 |

数据都在应用数据目录 `ACDE_APP_DATA` 里：`scenes/`、`files/`、`links/`、`boards/`。写文件先写临时文件再改名，崩了也不会留下半个文件。

### 随包带的程序和通信方式

| 部分 | 怎么带 | 通信 |
|---|---|---|
| 后端（Bun 运行，打包时把 socket.io 一起打进去） | `backend.entry: "src/server.js"` | 后端 `listen(3002)`，运行时改成应用自己的套接字。页面用 `fetch('/api/...')` 和 socket.io（`/socket.io/`，WebSocket） |

不带别的程序，没有要现场安装的服务。

内存：应用在 `acde.config.jsonc` 里设了 `heapMb: 1024`，沙箱内存上限是 4 × heapMb，即 4 GiB（FAQ Q19；不设时是 1 GiB）。

## 核心功能和验证步骤

1. **两个窗口进同一个协作房间：一个窗口画的图形和鼠标指针，实时出现在另一个窗口**
   - 窗口 A：欢迎页点「实时协作…」→「开始会话」→「复制链接」。
   - 窗口 B（在 Dopame 里再开一个 Excalidraw）：菜单 →「打开链接…」→ 粘贴 →「打开」。
   - 验证：A 画一个矩形，B 马上出现；A 移动鼠标，B 上有 A 的指针和名字。右上角两边都显示 2 个人。
2. **在协作房间里插入一张本地图片，另一个窗口也显示这张图片**
   - A 把一张图片拖进画布（或工具栏「插入图像」）。
   - 验证：B 也显示这张图片。图片加密后存在后端的 `files/rooms/<房间>/`。
3. **关掉所有窗口后重开应用，用同一个房间链接再加入，之前画的内容（含图片）还在**
   - 关掉 A 和 B，再打开应用 → 菜单 →「打开链接…」→ 粘贴刚才的房间链接。
   - 验证：矩形和图片都在。
4. **生成只读分享链接，清空画布后在应用里打开这个链接，原图完整恢复（含图片）**
   - 右上角「分享」→「导出链接」→ 复制链接。菜单 →「重置画布」。菜单 →「打开链接…」→ 粘贴。
   - 验证：图形和图片都回来了。
5. **在一个窗口停止协作，确认后本窗口保留当前画面，另一个窗口不再收到它的改动**
   - A 点右上角「分享」→「结束会话」→ 对话框里再点「结束会话」。
   - 验证：A 的画还在，右上角不再显示协作人数；A 再画的东西 B 收不到。

## 新功能

都在菜单 →「我的画板…」里，三个标签页。都有界面、总管能调用的 action 和端到端测试。

1. **我的画板**：给画布起个名字，存在这台电脑上，以后在列表里点「打开」。同名的会覆盖。删除前会先问。
   - 验证：画两个图形 → 我的画板 → 名字填 `Week plan` →「保存」→ 清空画布，重开窗口 → 我的画板里点 `Week plan` 的「打开」→ 图形都回来了。
   - action：`save_board`、`list_boards`、`open_board`、`delete_board`
2. **最近的房间**：这个应用进过的协作房间都列在这里，点「进入」再次加入，不用找链接。
   - 验证：开一个会话再结束 →「最近的房间」里有这个房间 →「进入」→ 又回到房间里。
   - action：`list_recent_rooms`
3. **删除房间**：在「最近的房间」里点「删除」，删掉这台电脑存的房间画面和图片。之后用这个链接进去是空房间。
   - 验证：删除后，`/api/scenes/<房间>` 返回 404，列表里没有了。
   - action：`delete_room`
4. **我的分享链接**：生成过的只读链接都列在这里，可以再「复制」，或「撤回」。撤回后链接的画面和图片被删掉，打不开了。
   - 验证：生成一个分享链接 →「分享链接」里点「复制」，剪贴板里就是这个链接 →「撤回」→ `/api/v2/<id>` 返回 404。
   - action：`list_share_links`、`revoke_share_link`

## 总管能调用（actions）

`acde.config.jsonc` 里声明了 18 个 action，页面用 `acde:actions` 回答。每个动作做的事和在窗口里点的一样。

| action | 做什么 | 只读 | 会删改数据 |
|---|---|---|---|
| `get_scene` | 画布上有什么：各类元素数量、文字、图片数，是否在房间里，房间链接，人数 | 是 | 否 |
| `add_shape` | 画矩形、椭圆、菱形（可带文字）、箭头、线或文字 | 否 | 否 |
| `insert_image` | 把电脑上「图片」「下载」「桌面」或「文档」文件夹里的一张图片（png、jpg、gif、webp、svg、bmp，最大 4 MB）放到画板的 x,y 处，例如 `{"folder":"pictures","file":"trips/photo.png","width":200}`。不给 width 时按原宽显示，最宽 480。只是添加，不替换已有内容；文件不存在时，错误信息列出该文件夹里的图片 | 否 | 否 |
| `clear_canvas` | 清空画布（在窗口里可以撤销） | 否 | 是：删掉画布内容 |
| `start_collaboration` | 开一个协作房间，返回房间链接 | 否 | 否 |
| `join_room` | 用房间链接进入房间 | 否 | 是：替换画布内容（进入已有房间时先重置画布，再显示房间里的画面） |
| `stop_collaboration` | 退出房间，保留本窗口的画面 | 否 | 否 |
| `create_share_link` | 生成只读分享链接（含图片） | 否 | 否 |
| `open_share_link` | 打开分享链接，替换画布内容 | 否 | 是：替换画布内容 |
| `list_boards` | 列出保存的画板 | 是 | 否 |
| `save_board` | 把画布存成画板 | 否 | 是：同名画板会被覆盖 |
| `open_board` | 打开画板 | 否 | 是：替换画布内容（在房间里时先退出房间） |
| `delete_board` | 删除画板 | 否 | 是：删除已保存的画板 |
| `list_recent_rooms` | 列出最近的房间 | 是 | 否 |
| `delete_room` | 删除这台电脑存的房间内容 | 否 | 是：删除房间画面和图片 |
| `list_share_links` | 列出生成过的分享链接 | 是 | 否 |
| `revoke_share_link` | 撤回分享链接 | 否 | 是：删除链接的画面和图片，链接打不开了 |
| `open_new_window` | 打开应用的第二个窗口（同主菜单的「新窗口」） | 否 | 否 |

标「会删改数据：是」的 action 在 `acde.config.jsonc` 里带 `"destructive": true`；总管调用它们时，Dopame 会先弹出系统确认框，由用户确认后才执行（FAQ Q22）。其余 action 直接执行。

参数不对（比如 `add_shape` 的 `type` 不在列表里、画板名字不存在）时，回答是错误 `invalid_args`。

### 每个动作怎么测（总管评测用）

在刚装好的应用上按顺序调用。端到端测试 `the action table of the README holds, step by step` 就是按这张表一步步调用、核对结果的。

| 顺序 | action | 对应核心功能 | 测试数据 | 预期结果 |
|---|---|---|---|---|
| 1 | `get_scene` | 画布 | `{}` | `elements` 是 `0`，`collaborating` 是 `false` |
| 2 | `add_shape` | 画图形 | `{"type":"rectangle","x":0,"y":0,"width":240,"height":120,"text":"Plan"}` | `added[0].type` 是 `rectangle`；`scene.elements` 是 `2`（矩形和里面的文字）；画布上出现带 Plan 的矩形 |
| 3 | `add_shape` | 画图形 | `{"type":"arrow","x":260,"y":60,"width":160,"height":0}` | `scene.elements` 是 `3` |
| 4 | `add_shape` | 画图形 | `{"type":"text","x":440,"y":50,"text":"Done"}` | `scene.elements` 是 `4`，`scene.texts` 是 `["Plan","Done"]` |
| 5 | `start_collaboration` | 1. 协作房间 | `{}` | `collaborating` 是 `true`，`roomLink` 形如 `http://acde.local/#room=<20 位>,<22 位>`；右上角显示协作 |
| 6 | `stop_collaboration` | 5. 停止协作，保留画面 | `{}` | `collaborating` 是 `false`，`elements` 还是 `4` |
| 7 | `clear_canvas` 再 `join_room` | 3. 用房间链接再加入，内容还在 | `{"link":"<第 5 步的 roomLink>"}` | `collaborating` 是 `true`，`get_scene` 的 `elements` 回到 `4` |
| 8 | `stop_collaboration` | 5. 停止协作 | `{}` | `collaborating` 是 `false` |
| 9 | `create_share_link` | 4. 只读分享链接 | `{}` | `link` 形如 `http://acde.local/#json=<id>,<22 位>` |
| 10 | `clear_canvas` | 4. 清空画布 | `{}` | `elements` 是 `0` |
| 11 | `open_share_link` | 4. 打开分享链接，原图恢复 | `{"link":"<第 9 步的 link>"}` | `elements` 是 `4`，`texts` 是 `["Plan","Done"]` |
| 12 | `save_board` | 新功能：我的画板 | `{"name":"Plan"}` | `board.name` 是 `Plan`，`board.elements` 是 `4` |
| 13 | `clear_canvas` 再 `open_board` | 新功能：我的画板 | `{"name":"Plan"}` | `scene.elements` 是 `4` |
| 14 | `list_boards` | 新功能：我的画板 | `{}` | 一个画板：`Plan`，`4` 个元素 |
| 15 | `list_recent_rooms` | 新功能：最近的房间 | `{}` | 一个房间，就是第 5 步的房间 |
| 16 | `list_share_links` | 新功能：我的分享链接 | `{}` | 一个链接，就是第 9 步的链接 |
| 17 | `revoke_share_link` | 新功能：撤回分享链接 | `{"id":"<第 16 步的 id>"}` | `links` 是 `[]`；这个链接再也打不开（`/api/v2/<id>` 返回 404） |
| 18 | `delete_room` | 新功能：删除房间 | `{"roomId":"<第 15 步的 roomId>"}` | `rooms` 是 `[]`；`/api/scenes/<roomId>` 返回 404 |
| 19 | `delete_board` | 新功能：我的画板 | `{"name":"Plan"}` | `boards` 是 `[]` |
| 20 | `add_shape` | 出错时 | `{"type":"star"}` | 错误 `invalid_args` |
| 21 | `open_new_window` | 两个窗口（核心功能 1、5） | `{}` | 在 Dopame 里打开第二个窗口；`acdev test` 的单应用会话开不了，回答是带原因的错误（`apps.open is not supported in this session`），不是「forbidden」 |

插入图片（核心功能 2）没有 action，要在界面里把图片拖进画布或用工具栏「插入图像」。

### 总管能操作

总管按页面语义树里的角色和名字操作界面（界面语言跟随系统，括号里是英文界面的名字）：

- 菜单（主菜单按钮的 `data-testid` 是 `main-menu-trigger`）里的 **我的画板…**（My boards…）和 **新窗口**（New window）是 `menuitem`；**打开链接…**（Open link…）和 **实时协作…**（Live collaboration…）在欢迎页和菜单里是按钮；右上角的 **分享**（Share）是按钮。
- 协作对话框：**开始会话**（Start session）、**结束会话**（Stop session）是按钮；结束前页面里的确认框是 `dialog`，里面也有 **结束会话** 按钮。
- 「打开链接」对话框（`dialog`）：文本框名字是 **链接**（Link），**打开**（Open）是按钮；链接不对时的提示是 `alert`。
- 「我的画板」对话框（`dialog`）：**画板 / 最近的房间 / 分享链接**（Boards / Recent rooms / Share links）是 `tab`，每页是有名字的区域；保存名的文本框，**保存**（Save）是按钮；每个已保存的画板、房间、分享链接是一个 `listitem`，名字就是画板名、房间号、链接号，里面有 **打开 / 进入 / 复制 / 撤回 / 删除** 按钮；删除、撤回和覆盖前的确认框是 `alertdialog`，里面只有问题和两个按钮（**删除** / **撤回** / **打开**，和 **取消**）；出错时的提示是 `alert`。
- 画布本身是 `<canvas>`，图形没有名字；总管要画图、清空、读画布内容，用上面的 action（`add_shape`、`clear_canvas`、`get_scene`），不用按像素坐标操作鼠标。

端到端测试（`e2e/app.e2e.ts`）按这些角色和名字找控件。

## 端到端测试

`e2e/app.e2e.ts` 在真实运行时里跑，每个测试都从空的数据目录开始：

| 测试 | 查什么 |
|---|---|
| 房间重开后内容还在（含图片） | 界面开始会话；拖进一张图片；图片加密存到后端；清掉本窗口的存储后重开窗口，用「打开链接…」进房间，3 个元素和图片都回来了 |
| 分享链接恢复整幅画（含图片） | 生成链接，清空画布和本地存储，从菜单「打开链接…」粘贴打开，元素和图片都回来了 |
| 打开链接的提示 | 粘贴不是房间或分享链接的网址，提示「这不是 Excalidraw 的房间链接或分享链接」 |
| 停止协作 | 点「结束会话」，页面里的对话框先问，确认后不在房间里，画还在，对话框都关了 |
| 总管调用 | 画图形、开房间、退出、分享、打开链接、进房间、错误参数 |
| 新功能：我的画板 | 界面保存，重开窗口后打开，删除前确认 |
| 新功能：最近的房间和删除房间 | 列表里有房间，删除后后端返回 404 |
| 新功能：分享链接 | 列表里复制到剪贴板，撤回后后端返回 404 |
| 新功能的 action | 保存、打开、删除画板，列出和撤回链接，列出和删除房间 |
| 总管插入本地图片 | 把测试图片放进「图片/trips」，调用 `insert_image`：画布上多一张图片，图片数据已载入；先画的矩形还在；文件不存在或不是图片时回答 `invalid_args` |
| 动作表 | 按「每个动作怎么测」一步步调用，每步结果都和表里写的一样 |
| 新窗口 | 主菜单里的 **新窗口** 有名字；点它和调用 `open_new_window` 都不报「forbidden」（`acdev test` 里回答「不支持」） |

```sh
acdev test
```

**两个窗口**：`acdev test` 一次只运行一个应用窗口，开不了第二个窗口（`apps.open is not supported in this session`）。所以核心功能 1 和 5 里「另一个窗口」那一半，是用两个浏览器标签页连同一个后端测的：一个标签页开会话画矩形，另一个用房间链接进入，马上看到这个矩形和两个人的头像。两个窗口走的是同一个后端、同一套存储和加密，上面的测试都覆盖到了。

## 和原项目的不同

- 协作中继、房间存储和分享链接都在应用自己的后端里，只给这台电脑上的窗口用；不能和 excalidraw.com 上的人协作。链接和加密格式和原来一样。
- 没有 Firebase、PWA、统计、Sentry，也没有 Excalidraw+ 的广告、注册和导出。
- 字体用应用里带的，不从 CDN 下载。
- 加密用 JavaScript 实现的 AES-GCM（@noble/ciphers），不用浏览器的 Web Crypto。
- 新加了「打开链接…」和「我的画板」。

## 已知问题

- **第二个窗口在虚拟机里也打不开**：在 `dopameos-20261205` 镜像的虚拟机里验证过，连已声明 `open` 能力的应用（trek、agar-io-clone）调用 `open` 也开不出第二个窗口，平台的做法是把唯一的窗口关掉再重开（平台问题，不是应用的问题）。本应用也声明了 `open`（配置里 `capabilities.open`），主菜单有 **新窗口**（New window）、总管有 `open_new_window`，但在这个镜像上同样开不出第二个窗口。所以核心功能 1、5 里依赖第二个窗口的部分，没能用两个真实窗口验证；两个窗口之间的同步，是用同一个后端的第二个客户端验证的（两个浏览器标签页连同一个后端，手动查过）；`acdev test` 里每个核心功能在一个窗口里走同一个后端、存储和加密，见「端到端测试」。
- 「AI 文字生成图表」用的是 excalidraw.com 的 AI 服务，要联网，这里没有改。
- 数据：关掉应用再打开，数据还在（应用数据目录里的画板、房间画面、图片和分享链接）。已在 Dopame 虚拟机里验证（镜像 dopameos-20261205：退出应用后、重启会话后数据都在）。内存：不设 heapMb 时上限是 1 GiB，设 heapMb: 1024 是 4 GiB（FAQ Q19）；本应用设了 `heapMb: 1024`，内存上限是 4 GiB。
- 关掉窗口后房间链接只能从「我的画板 › 最近的房间」或保存好的链接找回：窗口没有地址栏，也没有浏览器历史。

## AI 工具

- Kiro（Claude）：写后端、补丁、总管动作、端到端测试和这份说明；每一步在真实运行时里测过。
