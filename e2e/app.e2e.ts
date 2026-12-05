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

const PHOTO = join(import.meta.dir, 'fixtures', 'photo.png')
const LIVE = /^(实时协作\.\.\.|Live collaboration\.\.\.)$/
const START = /^(开始会话|Start session)$/
const STOP = /^(结束会话|停止会话|Stop session)$/
const OPEN_LINK = /^(打开链接…|Open link…)$/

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
