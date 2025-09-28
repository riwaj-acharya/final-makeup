// server.js
// Run with Node: node server.js
// No DB, no file storage, fully in-memory.

const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const cors = require("cors");

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: {
    origin: "*",
    methods: ["GET", "POST"]
  }
});

app.use(cors());
app.use(express.json());

// In-memory rooms (reset when server restarts)
const rooms = new Map();

/**
 * Check if room exists and password matches
 */
function verifyRoom(roomName, password) {
  const room = rooms.get(roomName);
  if (!room) return { ok: false, reason: "NOT_FOUND" };
  if (room.password !== password) return { ok: false, reason: "WRONG_PASSWORD" };
  return { ok: true, room };
}

/**
 * REST endpoint: create room
 */
app.post("/api/rooms/create", (req, res) => {
  const { room, password } = req.body;
  if (!room || !password) {
    return res.status(400).json({ ok: false, error: "room_and_password_required" });
  }
  if (rooms.has(room)) {
    return res.status(409).json({ ok: false, error: "room_already_exists" });
  }
  rooms.set(room, { password, participants: new Set() });
  res.json({ ok: true, room });
});

/**
 * REST endpoint: join room check
 */
app.post("/api/rooms/join", (req, res) => {
  const { room, password } = req.body;
  const v = verifyRoom(room, password);
  if (!v.ok) return res.status(403).json({ ok: false, error: v.reason });
  res.json({ ok: true, room });
});

/**
 * WebSocket handling
 */
io.on("connection", (socket) => {
  console.log("User connected:", socket.id);

  // Join room
  socket.on("join-room", ({ room, password, name }) => {
    const v = verifyRoom(room, password);
    if (!v.ok) {
      socket.emit("join-error", { error: v.reason });
      return;
    }

    socket.join(room);
    v.room.participants.add(socket.id);

    socket.data.room = room;
    socket.data.name = name || "Guest";

    socket.emit("join-success", { room });
    socket.to(room).emit("user-joined", { id: socket.id, name: socket.data.name });
  });

  // Messaging
  socket.on("chat-message", ({ text }) => {
    const room = socket.data.room;
    if (!room) return;
    io.to(room).emit("chat-message", { id: socket.id, name: socket.data.name, text });
  });

  // WebRTC signaling for audio/video
  socket.on("signal", ({ to, data }) => {
    io.to(to).emit("signal", { from: socket.id, data });
  });

  // Leaving
  socket.on("disconnect", () => {
    const room = socket.data.room;
    if (room && rooms.has(room)) {
      rooms.get(room).participants.delete(socket.id);
      socket.to(room).emit("user-left", { id: socket.id });

      // Cleanup empty rooms
      if (rooms.get(room).participants.size === 0) {
        rooms.delete(room);
      }
    }
    console.log("User disconnected:", socket.id);
  });
});

server.listen(3000, () => {
  console.log("🚀 Backend running at http://localhost:3000");
});

