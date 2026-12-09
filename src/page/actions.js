// The app's actions for the system agent (declared in acde.config.jsonc, "actions").
//
// scripts/build.mjs copies this file into web/ as dopame-actions.js and adds it to the page
// as a module script; acdev bundles it and keeps the acde:actions import external. It works
// through window.excalidrawDopame, which patch 0004 sets up in excalidraw-app/App.tsx:
// the editor's own API (excalidrawAPI), the collaboration API, a share link and opening a
// link. So every action does what the same click in the window does.

const IMAGE_TYPES = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", svg: "image/svg+xml", bmp: "image/bmp" };
const IMAGE_FOLDERS = ["pictures", "downloads", "desktop", "documents"];
const MAX_IMAGE = 4 * 1024 * 1024;
const SHAPES = ["rectangle", "ellipse", "diamond", "arrow", "line", "text"];

// The hook is set once the editor has started; an action that comes earlier waits for it.
const app = async () => {
	for (let i = 0; i < 200; i++) {
		if (window.excalidrawDopame) return window.excalidrawDopame;
		await new Promise((resolve) => setTimeout(resolve, 50));
	}
	throw new Error("Excalidraw has not started");
};

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// A second window of this app (needs the "open" capability in acde.config.jsonc). The menu
// item "New window" (patch 0007) calls it through window.dopameOpenNewWindow. It throws when
// the runtime cannot open one (for example the single-app session of acdev test).
const openNewWindow = async () => {
	const { open } = await import("acde:open");
	const opened = await open("excalidraw");
	return opened?.window?.id ?? null;
};
window.dopameOpenNewWindow = openNewWindow;
const sceneInfo = ({ api, collab }) => {
	const elements = api.getSceneElements();
	const byType = {};
	for (const element of elements) byType[element.type] = (byType[element.type] || 0) + 1;
	const collabAPI = collab();
	return {
		elements: elements.length,
		byType,
		texts: elements.filter((e) => e.type === "text").map((e) => e.text),
		images: elements.filter((e) => e.type === "image").length,
		collaborating: !!collabAPI?.isCollaborating(),
		roomLink: collabAPI?.getActiveRoomLink() || null,
		collaborators: api.getAppState().collaborators?.size ?? 0,
		theme: api.getAppState().theme,
	};
};

const handlers = {
	async open_new_window() {
		return { opened: true, window: await openNewWindow() };
	},
	async get_scene() {
		return sceneInfo(await app());
	},

	async add_shape({ type, x = 0, y = 0, width = 200, height = 100, text, strokeColor, backgroundColor }) {
		if (!SHAPES.includes(type)) throw new Error(`type must be one of ${SHAPES.join(", ")}`);
		const hook = await app();
		const skeleton =
			type === "text"
				? { type, x, y, text: String(text ?? ""), strokeColor }
				: type === "arrow" || type === "line"
				? { type, x, y, width, height, strokeColor }
				: {
						type,
						x,
						y,
						width,
						height,
						strokeColor,
						backgroundColor,
						...(backgroundColor ? { fillStyle: "solid" } : {}),
						...(text ? { label: { text: String(text) } } : {}),
				  };
		for (const key of Object.keys(skeleton)) if (skeleton[key] === undefined) delete skeleton[key];
		const added = hook.convertToExcalidrawElements([skeleton]);
		hook.api.updateScene({
			elements: [...hook.api.getSceneElementsIncludingDeleted(), ...added],
			captureUpdate: "IMMEDIATELY",
		});
		return { added: added.map((e) => ({ id: e.id, type: e.type })), scene: sceneInfo(hook) };
	},

	// Insert an image file from this computer into the board: from Pictures (default),
	// Downloads, Desktop or Documents (the shared places of "fs" in acde.config.jsonc; an app
	// sees no absolute paths). The image is added as an image file of the editor and an image
	// element on the canvas, so it is saved, shared and sent to a room like a dropped image.
	async insert_image({ folder = "pictures", file, x = 0, y = 0, width }) {
		if (!IMAGE_FOLDERS.includes(folder)) throw new Error(`folder must be one of ${IMAGE_FOLDERS.join(", ")}`);
		const name = String(file || "").replace(/\\/g, "/").replace(/^\/+/, "");
		const mime = IMAGE_TYPES[name.split(".").pop().toLowerCase()];
		if (!name || !mime) throw new Error(`file must be one of the image types ${Object.keys(IMAGE_TYPES).join(", ")}`);
		const hook = await app();
		const { fs } = await import("acde:fs");
		let bytes;
		try {
			bytes = (await fs.readBytes(folder, name)).data;
		} catch (error) {
			if (error?.code === "ENOENT") {
				const { entries } = await fs.list(folder, name.includes("/") ? name.slice(0, name.lastIndexOf("/")) : "").catch(() => ({ entries: [] }));
				const images = entries.filter((e) => e.kind === "file" && IMAGE_TYPES[e.name.split(".").pop().toLowerCase()]);
				throw new Error(`file must be one of the images in ${folder}: ${images.map((e) => e.name).join(", ") || "(none)"}`);
			}
			throw error;
		}
		if (bytes.length > MAX_IMAGE) throw new Error("file must be one of the images of at most 4 MB");
		let binary = "";
		for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
		const dataURL = `data:${mime};base64,${btoa(binary)}`;
		const size = await new Promise((resolve, reject) => {
			const image = new Image();
			image.onload = () => resolve({ width: image.naturalWidth || 300, height: image.naturalHeight || 200 });
			image.onerror = () => reject(new Error("file must be one of the image types: this file is not a readable image"));
			image.src = dataURL;
		});
		const shownWidth = width > 0 ? width : Math.min(size.width, 480);
		const shownHeight = Math.round((shownWidth * size.height) / size.width);
		const fileId = Array.from(crypto.getRandomValues(new Uint8Array(20)), (b) => b.toString(16).padStart(2, "0")).join("");
		hook.api.addFiles([{ id: fileId, mimeType: mime, dataURL, created: Date.now() }]);
		const added = hook.convertToExcalidrawElements([{ type: "image", fileId, x, y, width: shownWidth, height: shownHeight }]);
		hook.api.updateScene({
			elements: [...hook.api.getSceneElementsIncludingDeleted(), ...added],
			captureUpdate: "IMMEDIATELY",
		});
		return { added: added.map((e) => ({ id: e.id, type: e.type, width: e.width, height: e.height })), scene: sceneInfo(hook) };
	},

	async clear_canvas() {
		const hook = await app();
		hook.api.updateScene({ elements: [], captureUpdate: "IMMEDIATELY" });
		return sceneInfo(hook);
	},

	async start_collaboration() {
		const hook = await app();
		const collab = hook.collab();
		if (!collab) throw new Error("collaboration is not available");
		if (!collab.isCollaborating()) await collab.startCollaboration(null);
		for (let i = 0; i < 100 && !collab.getActiveRoomLink(); i++) await wait(50);
		return sceneInfo(hook);
	},

	async join_room({ link }) {
		const hook = await app();
		const hash = hook.openLink(String(link || ""));
		if (!hash.startsWith("#room=")) throw new Error("this is a share link, not a room link: use open_share_link");
		const collab = hook.collab();
		for (let i = 0; i < 200 && !collab?.isCollaborating(); i++) await wait(50);
		await wait(500);
		return sceneInfo(hook);
	},

	async stop_collaboration() {
		const hook = await app();
		if (!hook.collab()?.isCollaborating()) return sceneInfo(hook);
		await hook.stopCollaboration();
		return sceneInfo(hook);
	},

	async create_share_link() {
		const hook = await app();
		return { link: await hook.createShareLink(), scene: sceneInfo(hook) };
	},

	// New features (patch 0006): saved boards, recent rooms, deleting a room, share links.
	async list_boards() {
		return { boards: await (await app()).boards.list() };
	},

	async save_board({ name }) {
		const hook = await app();
		return { board: await hook.boards.save(String(name || "")), boards: await hook.boards.list() };
	},

	async open_board({ name, id }) {
		const hook = await app();
		const boards = await hook.boards.list();
		const board = boards.find((b) => (id ? b.id === id : b.name === name));
		if (!board) throw new Error(`no board ${id || name}: must be one of ${boards.map((b) => b.name).join(", ") || "(none)"}`);
		await hook.boards.open(board.id);
		return { board, scene: sceneInfo(hook) };
	},

	async delete_board({ name, id }) {
		const hook = await app();
		const boards = await hook.boards.list();
		const board = boards.find((b) => (id ? b.id === id : b.name === name));
		if (!board) throw new Error(`no board ${id || name}: must be one of ${boards.map((b) => b.name).join(", ") || "(none)"}`);
		await hook.boards.delete(board.id);
		return { boards: await hook.boards.list() };
	},

	async list_recent_rooms() {
		return { rooms: (await app()).rooms.list() };
	},

	async delete_room({ roomId }) {
		const hook = await app();
		if (!hook.rooms.list().some((room) => room.roomId === roomId)) {
			throw new Error(`no recent room ${roomId}: must be one of ${hook.rooms.list().map((r) => r.roomId).join(", ") || "(none)"}`);
		}
		await hook.rooms.delete(roomId);
		return { rooms: hook.rooms.list(), scene: sceneInfo(hook) };
	},

	async list_share_links() {
		return { links: (await app()).shareLinks.list() };
	},

	async revoke_share_link({ id }) {
		const hook = await app();
		if (!hook.shareLinks.list().some((link) => link.id === id)) {
			throw new Error(`no share link ${id}: must be one of ${hook.shareLinks.list().map((l) => l.id).join(", ") || "(none)"}`);
		}
		await hook.shareLinks.revoke(id);
		return { links: hook.shareLinks.list() };
	},

	async open_share_link({ link }) {
		const hook = await app();
		const hash = hook.openLink(String(link || ""));
		if (!hash.startsWith("#json=")) throw new Error("this is a room link, not a share link: use join_room");
		// The drawing replaces the canvas once it is fetched and decrypted (a share link is
		// never of an empty canvas).
		hook.api.updateScene({ elements: [], captureUpdate: "NEVER" });
		for (let i = 0; i < 300 && hook.api.getSceneElements().length === 0; i++) {
			// When the window still has a saved drawing, Excalidraw first asks whether the link
			// may replace it; this action is that request, so it answers yes.
			document.querySelector(".OverwriteConfirm__Description button")?.click();
			await wait(50);
		}
		await wait(300);
		return sceneInfo(hook);
	},
};

import("acde:actions")
	.then((module) => {
		const actions = module.actions || module.default;
		if (!actions?.handle) return;
		// The runtime wants { ok, output } or { error: { code, message } }.
		for (const [name, run] of Object.entries(handlers)) {
			actions.handle(name, async (args) => {
				try {
					return { ok: true, output: await run(args || {}) };
				} catch (error) {
					const message = String(error?.message || error);
					const code = /must be one of|not a room link|not a share link|not an Excalidraw|不是 Excalidraw/.test(message)
						? "invalid_args"
						: "failed";
					return { error: { code, message } };
				}
			});
		}
	})
	.catch(() => {
		// outside Dopame OS (a plain browser on the backend's port) there are no actions
	});
