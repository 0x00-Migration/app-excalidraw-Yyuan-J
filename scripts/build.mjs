// Builds web/ (the page of the Dopame app) from upstream/ + patches/.
//
//   bun scripts/build.mjs
//
// 1. a clean copy of upstream/ (the excalidraw submodule, at the commit it is pinned to)
//    in .build/excalidraw, with patches/ applied in order;
// 2. pnpm install there (the version upstream pins in packageManager), then excalidraw-app's
//    own Vite build, with the backend URLs of the app (.env.production.local below);
// 3. the result goes to web/ without source maps, the service worker and the sitemap.
//
// web/ is committed, so `acdev build` (and the contest's CI) package it without this step.
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const upstream = join(root, "upstream");
const work = join(root, ".build", "excalidraw");
const web = join(root, "web");
const shell = process.platform === "win32";

const run = (command, args, cwd) => {
	console.log(`> ${command} ${args.join(" ")}  (in ${cwd})`);
	execFileSync(command, args, { cwd, stdio: "inherit", shell });
};

const commit = execFileSync("git", ["rev-parse", "HEAD"], { cwd: upstream }).toString().trim();
const pnpm = JSON.parse(readFileSync(join(upstream, "package.json"), "utf8")).packageManager;

rmSync(work, { recursive: true, force: true });
run("git", ["clone", "--quiet", "--shared", "--no-checkout", upstream, work], root);
run("git", ["-c", "advice.detachedHead=false", "checkout", "--quiet", commit], work);
const patches = readdirSync(join(root, "patches")).filter((f) => f.endsWith(".patch")).sort();
for (const patch of patches) {
	run("git", ["apply", "--whitespace=nowarn", join(root, "patches", patch)], work);
}

// The page talks to the app's backend on its own origin (src/server.js): share links on
// the json.excalidraw.com API at /api/v2/, socket.io at /socket.io/. No Sentry, no tracking.
writeFileSync(
	join(work, ".env.production.local"),
	[
		"VITE_APP_BACKEND_V2_GET_URL=/api/v2/",
		"VITE_APP_BACKEND_V2_POST_URL=/api/v2/post/",
		"VITE_APP_WS_SERVER_URL=/",
		"VITE_APP_DISABLE_SENTRY=true",
		"VITE_APP_ENABLE_TRACKING=false",
		"VITE_APP_ENABLE_ESLINT=false",
		"",
	].join("\n"),
);

run("npx", ["-y", pnpm, "install", "--frozen-lockfile"], work);
run("npx", ["-y", pnpm, "exec", "vite", "build"], join(work, "excalidraw-app"));

const built = join(work, "excalidraw-app", "build");
// Only what a hosted website needs and an installed app does not.
const skip = /\.map$|^service-worker\.js$|^sitemap\.xml$|^robots\.txt$|^_headers$|^404\.html$|^screenshots$/;
rmSync(web, { recursive: true, force: true });
cpSync(built, web, {
	recursive: true,
	filter: (source) => !skip.test(source.split(/[\\/]/).pop()),
});
const page = join(web, "index.html");
if (!existsSync(page)) throw new Error("web/index.html is missing");

// The app's actions for the system agent (src/page/actions.js): one more module script of
// the page, which acdev bundles with the others.
cpSync(join(root, "src", "page", "actions.js"), join(web, "dopame-actions.js"));
// CSS fixes for the Dopame runtime (src/page/dopame.css: dialogs were under their backdrop).
cpSync(join(root, "src", "page", "dopame.css"), join(web, "dopame.css"));
const html = readFileSync(page, "utf8");
if (!html.includes("</head>")) throw new Error("web/index.html has no </head>");
writeFileSync(
	page,
	html.replace(
		"</head>",
		'<link rel="stylesheet" href="./dopame.css"><script type="module" src="./dopame-actions.js"></script></head>',
	),
);
console.log(`web/ built from excalidraw ${commit.slice(0, 7)} with ${patches.length} patches`);
