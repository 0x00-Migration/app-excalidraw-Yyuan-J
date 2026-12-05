// Backend entry of Excalidraw for Dopame OS.
//
// One process does what excalidraw.com spreads over three services:
//   1. it serves the built excalidraw-app (web/, built from upstream/ + patches/ by
//      scripts/build.mjs), so the window opens "/" from here (entry "/");
//   2. it is the collaboration relay: excalidraw-room's socket.io server (src/room.js);
//   3. it stores what excalidraw.com keeps in Firebase and its json service: the scene of
//      each collaboration room, the image files of rooms and share links, and share links.
// Everything stored is encrypted in the page (AES-GCM, the key stays in the link's #hash),
// so this backend only keeps opaque bytes, as the original services do.
//
// It listens on PORT; the Dopame runtime turns that into the app's private socket.
import http from "node:http";
import { createReadStream, existsSync, mkdirSync, readdirSync, rmSync, statSync } from "node:fs";
import { readFile, writeFile, rename } from "node:fs/promises";
import { dirname, extname, join, normalize, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { randomBytes } from "node:crypto";
import { attachRoom } from "./room.js";

const here = import.meta.dir ?? dirname(fileURLToPath(import.meta.url));
// In the project this file is src/server.js; in the package backend/src/server.js with web/
// copied next to it (backend.files). Both are ../web.
const web = join(here, "..", "web");
const data = process.env.ACDE_APP_DATA || join(here, "..", ".data");
const port = Number(process.env.PORT || 3002);

const dirs = {
	scenes: join(data, "scenes"),
	files: join(data, "files"),
	links: join(data, "links"),
	boards: join(data, "boards"),
};
for (const dir of Object.values(dirs)) mkdirSync(dir, { recursive: true });

// Ids come from the page (room ids are 20 hex digits, file ids 40, link ids ours), so only
// these characters reach a file name.
const SAFE = /^[A-Za-z0-9_-]{1,128}$/;
const MAX_SCENE = 50 * 1024 * 1024;
const MAX_FILE = 20 * 1024 * 1024;
const MAX_LINK = 20 * 1024 * 1024;

const types = {
	".html": "text/html; charset=utf-8",
	".js": "text/javascript; charset=utf-8",
	".mjs": "text/javascript; charset=utf-8",
	".css": "text/css; charset=utf-8",
	".json": "application/json; charset=utf-8",
	".svg": "image/svg+xml",
	".png": "image/png",
	".ico": "image/x-icon",
	".woff2": "font/woff2",
	".ttf": "font/ttf",
	".txt": "text/plain; charset=utf-8",
	".wasm": "application/wasm",
};

// Write to a temporary file and rename it, so a crash never leaves half a scene.
const writeAtomic = async (file, bytes) => {
	const tmp = `${file}.${process.pid}.tmp`;
	await writeFile(tmp, bytes);
	await rename(tmp, file);
};

const readBody = (request, limit) =>
	new Promise((resolve, reject) => {
		const chunks = [];
		let size = 0;
		request.on("data", (chunk) => {
			size += chunk.length;
			if (size > limit) {
				reject(Object.assign(new Error("too large"), { status: 413 }));
				request.destroy();
				return;
			}
			chunks.push(chunk);
		});
		request.on("end", () => resolve(Buffer.concat(chunks)));
		request.on("error", reject);
	});

const send = (response, status, body, type = "application/json; charset=utf-8") => {
	response.writeHead(status, { "content-type": type, "cache-control": "no-store" });
	response.end(typeof body === "string" || Buffer.isBuffer(body) ? body : JSON.stringify(body));
};

// Scenes: one JSON file per room, { rev, scene: { sceneVersion, iv, ciphertext } } with iv
// and ciphertext in base64. A write names the rev it was computed from and is refused (409)
// when the room changed in between: the page then reads again and merges, as it does with
// Firestore's transactions.
const sceneFile = (id) => join(dirs.scenes, `${id}.json`);
const readScene = async (id) => {
	try {
		return JSON.parse(await readFile(sceneFile(id), "utf8"));
	} catch {
		return null;
	}
};
// One write at a time per room, so two windows saving together cannot both pass the check.
const sceneLocks = new Map();
const withLock = (id, work) => {
	const previous = sceneLocks.get(id) || Promise.resolve();
	const next = previous.then(work, work);
	sceneLocks.set(id, next.catch(() => {}));
	return next;
};

const api = async (request, response, url) => {
	const parts = url.pathname.split("/").filter(Boolean); // ["api", ...]
	if ((await features(request, response, parts)) !== false) return;

	// GET /api/scenes/<room>, PUT /api/scenes/<room>?rev=<n>
	if (parts[1] === "scenes" && parts.length === 3 && SAFE.test(parts[2])) {
		const id = parts[2];
		if (request.method === "GET") {
			const stored = await readScene(id);
			return stored ? send(response, 200, stored) : send(response, 404, { error: "not found" });
		}
		if (request.method === "PUT") {
			const body = JSON.parse((await readBody(request, MAX_SCENE)).toString("utf8"));
			const expected = Number(url.searchParams.get("rev") ?? 0);
			return withLock(id, async () => {
				const stored = await readScene(id);
				const rev = stored?.rev ?? 0;
				if (rev !== expected) return send(response, 409, stored);
				const next = { rev: rev + 1, scene: body };
				await writeAtomic(sceneFile(id), JSON.stringify(next));
				send(response, 200, next);
			});
		}
	}

	// GET / PUT /api/files/<kind>/<owner>/<file>: image files of rooms and share links.
	if (parts[1] === "files" && parts.length === 5 && parts.slice(2).every((p) => SAFE.test(p))) {
		const dir = join(dirs.files, parts[2], parts[3]);
		const file = join(dir, parts[4]);
		if (request.method === "GET") {
			if (!existsSync(file)) return send(response, 404, { error: "not found" });
			return send(response, 200, await readFile(file), "application/octet-stream");
		}
		if (request.method === "PUT") {
			const bytes = await readBody(request, MAX_FILE);
			mkdirSync(dir, { recursive: true });
			await writeAtomic(file, bytes);
			return send(response, 200, { ok: true });
		}
	}

	// Share links, the json.excalidraw.com API the page already speaks:
	// POST /api/v2/post/ stores the encrypted scene and answers { id }; GET /api/v2/<id>.
	if (parts[1] === "v2") {
		if (request.method === "POST" && parts[2] === "post") {
			const bytes = await readBody(request, MAX_LINK).catch((error) => {
				if (error.status === 413) return null;
				throw error;
			});
			if (!bytes) return send(response, 413, { error_class: "RequestTooLargeError" });
			const id = randomBytes(12).toString("base64url");
			await writeAtomic(join(dirs.links, id), bytes);
			return send(response, 200, { id });
		}
		if (request.method === "GET" && parts.length === 3 && SAFE.test(parts[2])) {
			const file = join(dirs.links, parts[2]);
			if (!existsSync(file)) return send(response, 404, { error: "not found" });
			return send(response, 200, await readFile(file), "application/octet-stream");
		}
	}

	send(response, 404, { error: "not found" });
};

// New features (not in upstream): saved boards, and deleting a room or a share link.
//   GET    /api/boards               -> { boards: [{ id, name, updated, elements }] }, newest first
//   GET    /api/boards/<id>          -> { id, name, updated, elements, scene } (scene: .excalidraw JSON)
//   PUT    /api/boards/<id>          <- { name, elements, scene }
//   DELETE /api/boards/<id>
//   DELETE /api/scenes/<room>        the room's scene and its image files
//   DELETE /api/v2/<id>              a share link and its image files
// Boards are kept as plain .excalidraw JSON: they never leave this computer, unlike rooms
// and links, which other windows read through ids and keys.
const boardFile = (id) => join(dirs.boards, `${id}.json`);
const MAX_BOARD = 50 * 1024 * 1024;

const features = async (request, response, parts) => {
	if (parts[1] === "boards") {
		if (parts.length === 2 && request.method === "GET") {
			const boards = [];
			for (const name of readdirSync(dirs.boards)) {
				if (!name.endsWith(".json")) continue;
				try {
					const { id, name: title, updated, elements } = JSON.parse(await readFile(join(dirs.boards, name), "utf8"));
					boards.push({ id, name: title, updated, elements });
				} catch {}
			}
			boards.sort((a, b) => b.updated - a.updated);
			return send(response, 200, { boards });
		}
		if (parts.length === 3 && SAFE.test(parts[2])) {
			const file = boardFile(parts[2]);
			if (request.method === "GET") {
				if (!existsSync(file)) return send(response, 404, { error: "not found" });
				return send(response, 200, await readFile(file));
			}
			if (request.method === "PUT") {
				const body = JSON.parse((await readBody(request, MAX_BOARD)).toString("utf8"));
				const name = String(body.name || "").trim().slice(0, 100);
				if (!name || typeof body.scene !== "string") return send(response, 400, { error: "name and scene are needed" });
				const board = { id: parts[2], name, updated: Date.now(), elements: Number(body.elements) || 0, scene: body.scene };
				await writeAtomic(file, JSON.stringify(board));
				const { scene, ...meta } = board;
				return send(response, 200, meta);
			}
			if (request.method === "DELETE") {
				rmSync(file, { force: true });
				return send(response, 200, { ok: true });
			}
		}
	}
	if (request.method === "DELETE" && parts.length === 3 && SAFE.test(parts[2])) {
		if (parts[1] === "scenes") {
			rmSync(sceneFile(parts[2]), { force: true });
			rmSync(join(dirs.files, "rooms", parts[2]), { recursive: true, force: true });
			return send(response, 200, { ok: true });
		}
		if (parts[1] === "v2") {
			rmSync(join(dirs.links, parts[2]), { force: true });
			rmSync(join(dirs.files, "shareLinks", parts[2]), { recursive: true, force: true });
			return send(response, 200, { ok: true });
		}
	}
	return false;
};

const serveStatic = (request, response, url) => {
	let path = decodeURIComponent(url.pathname);
	if (path.endsWith("/")) path += "index.html";
	const file = normalize(join(web, path));
	if (!file.startsWith(web + sep)) return send(response, 403, "forbidden", "text/plain");
	let target = file;
	if (!existsSync(target) || !statSync(target).isFile()) {
		// The app lives on "/" (links carry their data in #hash), so unknown paths get the app.
		if (extname(path)) return send(response, 404, "not found", "text/plain");
		target = join(web, "index.html");
	}
	const type = types[extname(target)] || "application/octet-stream";
	// Hashed assets never change; the page itself is read fresh.
	const cache = /[\\/](assets|fonts)[\\/]/.test(target) ? "public, max-age=31536000, immutable" : "no-cache";
	response.writeHead(200, { "content-type": type, "cache-control": cache });
	createReadStream(target).pipe(response);
};

const server = http.createServer(async (request, response) => {
	const url = new URL(request.url, "http://acde.local");
	try {
		if (url.pathname.startsWith("/socket.io/")) return; // socket.io answers these
		if (url.pathname.startsWith("/api/")) return await api(request, response, url);
		if (request.method !== "GET" && request.method !== "HEAD") return send(response, 405, { error: "method" });
		serveStatic(request, response, url);
	} catch (error) {
		console.error(`[excalidraw] ${request.method} ${url.pathname}:`, error);
		if (!response.headersSent) send(response, error.status || 500, { error: "failed" });
		else response.end();
	}
});

attachRoom(server);
server.listen(port, "127.0.0.1", () => console.log(`[excalidraw] listening on ${port}`));
