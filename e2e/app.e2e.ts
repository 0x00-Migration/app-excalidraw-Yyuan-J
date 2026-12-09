// End-to-end tests in the real Dopame runtime (acdev test). Each test starts with an
// empty app data folder, so each also covers a first start. Names are matched in Chinese
// and English, since the page follows the system language.
//
// A single-app test session cannot open a second window, so "two windows in one room"
// is covered by README's manual steps (and was checked with two browser tabs on the
// backend); here each core function is checked from one window, through the same
// backend, store and encryption the second window uses.
import { test, expect, type AppWindow, type Acde } from 'acdev/test'
import { join } from 'node:path'
import { copyFileSync, mkdirSync, readdirSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'

const PHOTO = join(import.meta.dir, 'fixtures', 'photo.png')
const LIVE = /^(实时协作\.\.\.|Live collaboration\.\.\.)$/
const START = /^(开始会话|Start session)$/
const STOP = /^(结束会话|停止会话|Stop session)$/
const OPEN_LINK = /^(打开链接…|Open link…)$/
const NEW_WINDOW = /^(新窗口|New window)$/

type Scene = {
  elements: number
  byType: Record<string, number>
  texts: string[]
  images: number
  collaborating: boolean
  roomLink: string | null
}

const scene = async (acde: Acde): Promise<Scene> => {
  const result: any = await acde.action('excalidraw', 'get_scene', {})
  expect(result.ok).toBe(true)
  return result.output
}

const action = async (acde: Acde, name: string, args: Record<string, unknown> = {}) => {
  const result: any = await acde.action('excalidraw', name, args)
  if (!result.ok) throw new Error(`${name}: ${JSON.stringify(result)}`)
  return result.output
}

// Image files the page has loaded (their data, not only the elements that show them).
const loadedFiles = (app: AppWindow) =>
  app.evaluate<number>(`Object.keys(window.excalidrawDopame.api.getFiles()).length`)

// Until the room's scene in the backend is the scene in the window (the page saves it at
// most every 20 s): the stored sceneVersion is the sum of the elements' versions.
const waitForRoomSaved = async (app: AppWindow) => {
  await expect
    .poll(
      () =>
        app.evaluate<boolean>(`(async () => {
          const api = window.excalidrawDopame.api
          const room = location.hash.match(/^#room=([^,]+),/)?.[1]
          const answer = await fetch('/api/scenes/' + room, { cache: 'no-store' })
          if (!answer.ok) return false
          const { scene } = await answer.json()
          const version = api.getSceneElementsIncludingDeleted().reduce((sum, e) => sum + e.version, 0)
          return scene.sceneVersion === version
        })()`),
      { timeout: 40000 },
    )
    .toBe(true)
}

// The editor's bundle is large: the first paint can take several seconds.
const ready = (app: AppWindow) =>
  expect(app.getByRole('button', { name: LIVE }).first()).toBeVisible({ timeout: 60000 })

const dropPhoto = async (acde: Acde) => {
  await acde.drop(PHOTO, { x: 640, y: 420 })
  await expect.poll(async () => (await scene(acde)).images, { timeout: 15000 }).toBe(1)
}

test('a room keeps what was drawn in it, images included, after the window reopens', async ({ app, acde }) => {
  await ready(app!)
  await app!.getByRole('button', { name: LIVE }).first().click()
  await app!.getByRole('button', { name: START }).click()
  await expect.poll(async () => (await scene(acde)).collaborating, { timeout: 15000 }).toBe(true)
  const link = (await scene(acde)).roomLink!
  expect(link).toMatch(/#room=[0-9a-f]{20},[A-Za-z0-9_-]{22}$/)
  await app!.keyboard.press('Escape')

  await action(acde, 'add_shape', { type: 'rectangle', x: 100, y: 100, text: 'Hello room' })
  await dropPhoto(acde)
  // The image file goes to the backend encrypted, then the scene.
  await expect
    .poll(() =>
      app!.evaluate<number>(`(async () => {
        const room = location.hash.match(/^#room=([^,]+),/)[1]
        const id = Object.keys(window.excalidrawDopame.api.getFiles())[0]
        return (await fetch('/api/files/rooms/' + room + '/' + id)).status
      })()`),
      { timeout: 20000 },
    )
    .toBe(200)
  await waitForRoomSaved(app!)

  // Forget this window's copy, then open the room again with its link.
  await app!.evaluate(`(async () => { localStorage.clear(); for (const db of await indexedDB.databases()) indexedDB.deleteDatabase(db.name) })()`)
  // The window opens again without the link (it has no address bar): join with it from
  // the open-link dialog, as a person does.
  await app!.reload()
  await ready(app!)
  expect((await scene(acde)).elements).toBe(0)
  await app!.getByRole('button', { name: OPEN_LINK }).first().click()
  await app!.getByRole('dialog').getByRole('textbox').fill(link)
  await app!.getByRole('button', { name: /^(打开|Open)$/ }).click()
  await expect.poll(async () => (await scene(acde)).collaborating, { timeout: 20000 }).toBe(true)
  await expect.poll(async () => (await scene(acde)).elements, { timeout: 20000 }).toBe(3)
  const reopened = await scene(acde)
  expect(reopened.texts).toEqual(['Hello room'])
  expect(reopened.images).toBe(1)
  await expect.poll(() => loadedFiles(app!), { timeout: 20000 }).toBe(1)
})

test('a share link brings the whole drawing back, images included', async ({ app, acde }) => {
  await ready(app!)
  await action(acde, 'add_shape', { type: 'ellipse', x: 0, y: 0, text: 'Shared' })
  await dropPhoto(acde)
  const { link } = await action(acde, 'create_share_link')
  expect(link).toMatch(/#json=[A-Za-z0-9_-]+,[A-Za-z0-9_-]{22}$/)

  await action(acde, 'clear_canvas')
  expect((await scene(acde)).elements).toBe(0)
  await app!.evaluate(`(async () => { for (const db of await indexedDB.databases()) indexedDB.deleteDatabase(db.name) })()`)

  // Open it the way a person does: the menu, the dialog, paste, Open.
  await app!.locator('[data-testid="main-menu-trigger"]').click()
  await app!.getByRole('button', { name: OPEN_LINK }).first().click()
  await app!.getByRole('dialog').getByRole('textbox').fill(link)
  await app!.getByRole('button', { name: /^(打开|Open)$/ }).click()

  await expect.poll(async () => (await scene(acde)).elements, { timeout: 20000 }).toBe(3)
  const opened = await scene(acde)
  expect(opened.texts).toEqual(['Shared'])
  expect(opened.images).toBe(1)
  await expect.poll(() => loadedFiles(app!), { timeout: 20000 }).toBe(1)
})

test('the open-link dialog says when a link is not a room or share link', async ({ app }) => {
  await ready(app!)
  await app!.getByRole('button', { name: OPEN_LINK }).first().click()
  await app!.getByRole('dialog').getByRole('textbox').fill('https://example.com/nothing')
  await app!.getByRole('button', { name: /^(打开|Open)$/ }).click()
  await expect(app!.getByRole('alert')).toContainText(/(不是 Excalidraw|not an Excalidraw)/)
})

test('stopping a session asks in a dialog and keeps the drawing', async ({ app, acde }) => {
  await ready(app!)
  await action(acde, 'add_shape', { type: 'diamond', x: 0, y: 0, text: 'Keep me' })
  await action(acde, 'start_collaboration')
  expect((await scene(acde)).collaborating).toBe(true)

  await app!.getByRole('button', { name: /^(分享|Share)/ }).first().click()
  await app!.getByRole('button', { name: STOP }).click()
  // Our dialog (upstream asks with window.confirm, which the runtime does not have).
  const dialog = app!.getByRole('dialog').last()
  await expect(dialog).toContainText(/(覆盖|overwrite)/)
  await dialog.getByRole('button', { name: STOP }).click()

  await expect.poll(async () => (await scene(acde)).collaborating, { timeout: 10000 }).toBe(false)
  const after = await scene(acde)
  expect(after.texts).toEqual(['Keep me'])
  await expect(app!.getByRole('dialog')).toHaveCount(0)
})

test('the agent draws, starts and leaves a room, and shares a link', async ({ app, acde }) => {
  await ready(app!)
  const empty = await scene(acde)
  expect(empty.elements).toBe(0)
  expect(empty.collaborating).toBe(false)

  const added = await action(acde, 'add_shape', { type: 'rectangle', x: 10, y: 20, width: 300, height: 120, text: 'Plan', backgroundColor: '#ffec99' })
  expect(added.added[0].type).toBe('rectangle')
  await action(acde, 'add_shape', { type: 'arrow', x: 320, y: 80, width: 150, height: 0 })
  await action(acde, 'add_shape', { type: 'text', x: 480, y: 70, text: 'Done' })
  const drawn = await scene(acde)
  expect(drawn.byType).toEqual({ rectangle: 1, text: 2, arrow: 1 })
  expect(drawn.texts.sort()).toEqual(['Done', 'Plan'])

  const started = await action(acde, 'start_collaboration')
  expect(started.collaborating).toBe(true)
  expect(started.roomLink).toMatch(/#room=/)
  const stopped = await action(acde, 'stop_collaboration')
  expect(stopped.collaborating).toBe(false)
  expect(stopped.elements).toBe(4)

  const shared = await action(acde, 'create_share_link')
  await action(acde, 'clear_canvas')
  const opened = await action(acde, 'open_share_link', { link: shared.link })
  expect(opened.elements).toBe(4)

  await action(acde, 'join_room', { link: started.roomLink })
  expect((await scene(acde)).collaborating).toBe(true)

  const wrong: any = await acde.action('excalidraw', 'add_shape', { type: 'star' })
  expect(wrong.ok).toBeFalsy()
  expect(wrong.error.code).toBe('invalid_args')
})

// ---- New features (patch 0006): My boards ------------------------------------------

const MY_BOARDS = /^(我的画板…|My boards…)$/
const DELETE = /^(删除|Delete)$/

const openMyBoards = async (app: AppWindow, tab?: RegExp) => {
  await app.locator('[data-testid="main-menu-trigger"]').click()
  await app.getByRole('menuitem', { name: MY_BOARDS }).click()
  if (tab) await app.getByRole('tab', { name: tab }).click()
}

// The question the dialog asks before it deletes or replaces something (patch 0008): the question,
// the action and Cancel, and none of the export blocks of Excalidraw's overwrite dialog.
const confirmIn = (app: AppWindow, name: RegExp) =>
  app.getByRole('alertdialog').getByRole('button', { name }).click()

test('a board saved under a name opens again, also after the window reopens', async ({ app, acde }) => {
  await ready(app!)
  await action(acde, 'add_shape', { type: 'rectangle', x: 0, y: 0, text: 'Plan A' })
  await action(acde, 'add_shape', { type: 'ellipse', x: 300, y: 0 })
  await openMyBoards(app!)
  const dialog = app!.getByRole('dialog')
  await dialog.getByRole('textbox').fill('Week plan')
  await dialog.getByRole('button', { name: /^(保存|Save)$/ }).click()
  await expect(dialog.getByRole('listitem', { name: 'Week plan' })).toHaveCount(1)
  await app!.keyboard.press('Escape')

  await action(acde, 'clear_canvas')
  await app!.reload()
  await ready(app!)
  await openMyBoards(app!)
  const item = app!.getByRole('dialog').getByRole('listitem', { name: 'Week plan' })
  await expect(item).toContainText(/3/)
  await item.getByRole('button', { name: /^(打开|Open)$/ }).click()
  await expect.poll(async () => (await scene(acde)).elements, { timeout: 10000 }).toBe(3)
  expect((await scene(acde)).texts).toEqual(['Plan A'])

  // Deleting asks first.
  await openMyBoards(app!)
  await app!.getByRole('dialog').getByRole('listitem', { name: 'Week plan' }).getByRole('button', { name: DELETE }).click()
  const ask = app!.getByRole('alertdialog')
  await expect(ask).toContainText(/Week plan/)
  await expect(ask.getByRole('button')).toHaveCount(2)
  await expect(ask.getByRole('button', { name: /^(取消|Cancel)$/ })).toBeVisible()
  await expect(app!.getByText(/导出为图片|Export to image|保存到本地|Save to disk|Excalidraw\+/)).toHaveCount(0)
  await confirmIn(app!, DELETE)
  await expect(app!.getByText(/^(还没有保存的画板。|No saved boards yet\.)$/)).toBeVisible()
  expect((await action(acde, 'list_boards')).boards).toEqual([])
})

test('recent rooms are listed, and deleting one removes it from this computer', async ({ app, acde }) => {
  await ready(app!)
  await action(acde, 'add_shape', { type: 'diamond', x: 0, y: 0, text: 'Room data' })
  const started = await action(acde, 'start_collaboration')
  const roomId = started.roomLink.match(/#room=([^,]+),/)[1]
  await waitForRoomSaved(app!)
  await action(acde, 'stop_collaboration')

  await openMyBoards(app!, /^(最近的房间|Recent rooms)$/)
  const item = app!.getByRole('dialog').getByRole('listitem', { name: roomId })
  await expect(item).toHaveCount(1)
  await item.getByRole('button', { name: DELETE }).click()
  await confirmIn(app!, DELETE)
  await expect(app!.getByText(/^(还没有房间。|No rooms yet\.)/)).toBeVisible()
  expect(await app!.evaluate<number>(`fetch('/api/scenes/${roomId}').then((r) => r.status)`)).toBe(404)
  expect((await action(acde, 'list_recent_rooms')).rooms).toEqual([])
})

test('a share link can be copied again from the list and withdrawn', async ({ app, acde }) => {
  await ready(app!)
  await action(acde, 'add_shape', { type: 'rectangle', x: 0, y: 0, text: 'To share' })
  const { link } = await action(acde, 'create_share_link')
  const id = link.match(/#json=([^,]+),/)[1]

  await openMyBoards(app!, /^(分享链接|Share links)$/)
  const item = app!.getByRole('dialog').getByRole('listitem', { name: id })
  await item.getByRole('button', { name: /^(复制|Copy)$/ }).click()
  await expect.poll(() => acde.clipboard()).toBe(link)

  await item.getByRole('button', { name: /^(撤回|Withdraw)$/ }).click()
  await confirmIn(app!, /^(撤回|Withdraw)$/)
  await expect(app!.getByText(/^(还没有分享链接。|No share links yet\.)/)).toBeVisible()
  expect(await app!.evaluate<number>(`fetch('/api/v2/${id}').then((r) => r.status)`)).toBe(404)
})

test('the agent saves, opens and deletes boards, and manages rooms and links', async ({ app, acde }) => {
  await ready(app!)
  await action(acde, 'add_shape', { type: 'text', x: 0, y: 0, text: 'Agent board' })
  const saved = await action(acde, 'save_board', { name: 'Agent' })
  expect(saved.boards.map((b: any) => b.name)).toEqual(['Agent'])
  await action(acde, 'clear_canvas')
  const opened = await action(acde, 'open_board', { name: 'Agent' })
  expect(opened.scene.texts).toEqual(['Agent board'])
  const missing: any = await acde.action('excalidraw', 'open_board', { name: 'Nope' })
  expect(missing.error.code).toBe('invalid_args')

  const { link } = await action(acde, 'create_share_link')
  const links = (await action(acde, 'list_share_links')).links
  expect(links.map((l: any) => l.link)).toEqual([link])
  expect((await action(acde, 'revoke_share_link', { id: links[0].id })).links).toEqual([])

  const room = await action(acde, 'start_collaboration')
  const roomId = room.roomLink.match(/#room=([^,]+),/)[1]
  expect((await action(acde, 'list_recent_rooms')).rooms.map((r: any) => r.roomId)).toEqual([roomId])
  const deleted = await action(acde, 'delete_room', { roomId })
  expect(deleted.rooms).toEqual([])
  expect(deleted.scene.collaborating).toBe(false)

  expect((await action(acde, 'delete_board', { name: 'Agent' })).boards).toEqual([])
})

// README "每个动作怎么测 / How to test each action": the same calls in the same order, and
// each result checked against what the table says.
test('the agent inserts a local image file into the board', async ({ app, acde }) => {
  const started = Date.now() - 1000
  await ready(app!)
  // acdev test gives every test empty shared places in a temporary acdev-places-* folder;
  // put the photo into this test's Pictures/trips (the folders made since the test began).
  const temp = tmpdir()
  const places = readdirSync(temp)
    .filter((name) => name.startsWith('acdev-places-'))
    .map((name) => join(temp, name))
    .filter((dir) => statSync(dir).birthtimeMs >= started)
  expect(places.length).toBeGreaterThan(0)
  for (const dir of places) {
    mkdirSync(join(dir, 'pictures', 'trips'), { recursive: true })
    copyFileSync(PHOTO, join(dir, 'pictures', 'trips', 'photo.png'))
  }
  const out = await action(acde, 'insert_image', { file: 'trips/photo.png', x: 40, y: 60, width: 200 })
  expect(out.added[0].type).toBe('image')
  expect(out.added[0].width).toBe(200)
  expect(out.scene.images).toBe(1)
  await expect.poll(() => loadedFiles(app!), { timeout: 10000 }).toBe(1)
  // nothing is replaced: a shape drawn before stays, and the image is shown on the canvas
  await action(acde, 'add_shape', { type: 'rectangle', x: 300, y: 0 })
  const again = await action(acde, 'insert_image', { folder: 'pictures', file: 'trips/photo.png' })
  expect(again.scene.images).toBe(2)
  expect(again.scene.byType.rectangle).toBe(1)
  // an unknown file answers with the images that are there; a wrong type or folder is refused
  const missing: any = await acde.action('excalidraw', 'insert_image', { file: 'trips/none.png' })
  expect(missing.error.code).toBe('invalid_args')
  expect(missing.error.message).toContain('photo.png')
  const notImage: any = await acde.action('excalidraw', 'insert_image', { file: 'notes.txt' })
  expect(notImage.error.code).toBe('invalid_args')
  expect((await scene(acde)).images).toBe(2)
})

test('the action table of the README holds, step by step', async ({ app, acde }) => {
  await ready(app!)
  // 1
  const s1 = await action(acde, 'get_scene')
  expect(s1.elements).toBe(0)
  expect(s1.collaborating).toBe(false)
  // 2
  const s2 = await action(acde, 'add_shape', { type: 'rectangle', x: 0, y: 0, width: 240, height: 120, text: 'Plan' })
  expect(s2.added[0].type).toBe('rectangle')
  expect(s2.scene.elements).toBe(2)
  // 3
  expect((await action(acde, 'add_shape', { type: 'arrow', x: 260, y: 60, width: 160, height: 0 })).scene.elements).toBe(3)
  // 4
  const s4 = await action(acde, 'add_shape', { type: 'text', x: 440, y: 50, text: 'Done' })
  expect(s4.scene.elements).toBe(4)
  expect(s4.scene.texts).toEqual(['Plan', 'Done'])
  // 5
  const s5 = await action(acde, 'start_collaboration')
  expect(s5.collaborating).toBe(true)
  expect(s5.roomLink).toMatch(/#room=[0-9a-f]{20},[A-Za-z0-9_-]{22}$/)
  const roomId = s5.roomLink.match(/#room=([^,]+),/)[1]
  // 6
  const s6 = await action(acde, 'stop_collaboration')
  expect(s6.collaborating).toBe(false)
  expect(s6.elements).toBe(4)
  // 7
  await action(acde, 'clear_canvas')
  const s7 = await action(acde, 'join_room', { link: s5.roomLink })
  expect(s7.collaborating).toBe(true)
  await expect.poll(async () => (await scene(acde)).elements, { timeout: 15000 }).toBe(4)
  // 8
  expect((await action(acde, 'stop_collaboration')).collaborating).toBe(false)
  // 9
  const s9 = await action(acde, 'create_share_link')
  expect(s9.link).toMatch(/#json=[A-Za-z0-9_-]+,[A-Za-z0-9_-]{22}$/)
  const linkId = s9.link.match(/#json=([^,]+),/)[1]
  // 10
  expect((await action(acde, 'clear_canvas')).elements).toBe(0)
  // 11
  const s11 = await action(acde, 'open_share_link', { link: s9.link })
  expect(s11.elements).toBe(4)
  expect(s11.texts).toEqual(['Plan', 'Done'])
  // 12
  const s12 = await action(acde, 'save_board', { name: 'Plan' })
  expect(s12.board.name).toBe('Plan')
  expect(s12.board.elements).toBe(4)
  // 13
  await action(acde, 'clear_canvas')
  const s13 = await action(acde, 'open_board', { name: 'Plan' })
  expect(s13.scene.elements).toBe(4)
  // 14
  const s14 = await action(acde, 'list_boards')
  expect(s14.boards.map((b: any) => [b.name, b.elements])).toEqual([['Plan', 4]])
  // 15
  expect((await action(acde, 'list_recent_rooms')).rooms.map((r: any) => r.roomId)).toEqual([roomId])
  // 16
  expect((await action(acde, 'list_share_links')).links.map((l: any) => l.id)).toEqual([linkId])
  // 17
  expect((await action(acde, 'revoke_share_link', { id: linkId })).links).toEqual([])
  expect(await app!.evaluate<number>(`fetch('/api/v2/${linkId}').then((r) => r.status)`)).toBe(404)
  // 18
  expect((await action(acde, 'delete_room', { roomId })).rooms).toEqual([])
  expect(await app!.evaluate<number>(`fetch('/api/scenes/${roomId}').then((r) => r.status)`)).toBe(404)
  // 19
  expect((await action(acde, 'delete_board', { name: 'Plan' })).boards).toEqual([])
  // 20
  const s20: any = await acde.action('excalidraw', 'add_shape', { type: 'star' })
  expect(s20.error.code).toBe('invalid_args')
  // 21: a second window; this single-app session cannot show one, so the answer is either ok
  // or an error that says why, never a forbidden one (the app has the "open" capability)
  const s21: any = await acde.action('excalidraw', 'open_new_window', {})
  expect(s21.ok === true || typeof s21.error?.message === 'string').toBe(true)
  expect(String(s21.error?.message ?? '')).not.toMatch(/forbidden|not allowed|permission/i)
})

test('Menu > New window: the item has a name and answers without a forbidden error', async ({ app }) => {
  await ready(app!)
  await app!.locator('[data-testid="main-menu-trigger"]').click()
  const item = app!.getByRole('menuitem', { name: NEW_WINDOW })
  await expect(item).toBeVisible()
  await item.click()
  // acdev test cannot show a second window: the page says so in a toast, and never "forbidden"
  await new Promise((resolve) => setTimeout(resolve, 1500))
  await expect(app!.getByText(/forbidden|not allowed|permission/i)).toHaveCount(0)
})
