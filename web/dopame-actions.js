// The app's actions for the system agent (declared in acde.config.jsonc, "actions").
//
// scripts/build.mjs copies this file into web/ as dopame-actions.js and adds it to the page
// as a module script; acdev bundles it and keeps the acde:actions import external. It works
// through window.excalidrawDopame, which patch 0004 sets up in excalidraw-app/App.tsx:
// the editor's own API (excalidrawAPI), the collaboration API, a share link and opening a
// link. So every action does what the same click in the window does.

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

	async open_share_link({ link }) {
		const hook = await app();
		const hash = hook.openLink(String(link || ""));
		if (!hash.startsWith("#json=")) throw new Error("this is a room link, not a share link: use join_room");
		// The drawing replaces the canvas once it is fetched and decrypted.
		const version = () => hook.api.getSceneElementsIncludingDeleted().reduce((sum, e) => sum + e.version + e.id.length, 0);
		const before = version();
		for (let i = 0; i < 200 && version() === before; i++) await wait(50);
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
