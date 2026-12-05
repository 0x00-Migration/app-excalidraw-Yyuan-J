// The collaboration relay: excalidraw-room's socket.io server
// (https://github.com/excalidraw/excalidraw-room, src/index.ts, MIT), merged into the app's
// backend. It only forwards encrypted messages between the windows in a room; it cannot
// read them. Changes from upstream: no express, no CORS (the page is on the same origin),
// no debug logging, and the socket.io server is attached to the backend's own server.
import { Server as SocketIO } from "socket.io";

export const attachRoom = (server) => {
	const io = new SocketIO(server, {
		transports: ["websocket", "polling"],
		// Scene updates of a big drawing are large; excalidraw-room relies on the default
		// (1 MB) behind its proxy, here the limit is the same as one stored file.
		maxHttpBufferSize: 20 * 1024 * 1024,
	});

	io.on("connection", (socket) => {
		io.to(`${socket.id}`).emit("init-room");

		socket.on("join-room", async (roomID) => {
			if (typeof roomID !== "string") return;
			await socket.join(roomID);
			const sockets = await io.in(roomID).fetchSockets();
			if (sockets.length <= 1) {
				io.to(`${socket.id}`).emit("first-in-room");
			} else {
				socket.broadcast.to(roomID).emit("new-user", socket.id);
			}
			io.in(roomID).emit(
				"room-user-change",
				sockets.map((s) => s.id),
			);
		});

		socket.on("server-broadcast", (roomID, encryptedData, iv) => {
			if (typeof roomID !== "string" || !socket.rooms.has(roomID)) return;
			socket.broadcast.to(roomID).emit("client-broadcast", encryptedData, iv);
		});

		socket.on("server-volatile-broadcast", (roomID, encryptedData, iv) => {
			if (typeof roomID !== "string" || !socket.rooms.has(roomID)) return;
			socket.volatile.broadcast.to(roomID).emit("client-broadcast", encryptedData, iv);
		});

		socket.on("user-follow", async (payload) => {
			const target = payload?.userToFollow?.socketId;
			if (typeof target !== "string") return;
			const roomID = `follow@${target}`;
			if (payload.action === "FOLLOW") await socket.join(roomID);
			else if (payload.action === "UNFOLLOW") await socket.leave(roomID);
			else return;
			const sockets = await io.in(roomID).fetchSockets();
			io.to(target).emit(
				"user-follow-room-change",
				sockets.map((s) => s.id),
			);
		});

		socket.on("disconnecting", async () => {
			for (const roomID of Array.from(socket.rooms)) {
				const otherClients = (await io.in(roomID).fetchSockets()).filter(
					(s) => s.id !== socket.id,
				);
				const isFollowRoom = roomID.startsWith("follow@");
				if (!isFollowRoom && otherClients.length > 0) {
					socket.broadcast.to(roomID).emit(
						"room-user-change",
						otherClients.map((s) => s.id),
					);
				}
				if (isFollowRoom && otherClients.length === 0) {
					io.to(roomID.replace("follow@", "")).emit("broadcast-unfollow");
				}
			}
		});

		socket.on("disconnect", () => {
			socket.removeAllListeners();
			socket.disconnect();
		});
	});

	return io;
};
