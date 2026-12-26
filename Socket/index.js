import http from "http";
import { Server } from "socket.io";
import { v4 as uuid } from "uuid";
import dotenv from "dotenv";

dotenv.config();

const server = http.createServer((req, res) => {
  if (req.url?.startsWith("/socket.io")) return;
  res.writeHead(200, { "Content-Type": "text/plain" });
  res.end("Incognito signaling server is running");
});

const port = process.env.PORT || 5000;

const io = new Server(server, {
  cors: {
    origin: process.env.CLIENT_URL || "*",
    methods: ["GET", "POST"],
  },
});

const waitingQueue = [];
const activePairs = new Map();

// Helper: Queue se user hatane ke liye
const removeFromQueue = (socketId) => {
  const index = waitingQueue.indexOf(socketId);
  if (index !== -1) {
    waitingQueue.splice(index, 1);
  }
};

// Helper: Active pair aur room cleanly close karne ke liye
const cleanupPair = (socket) => {
  if (!activePairs.has(socket.id)) return;

  const { partner, roomId } = activePairs.get(socket.id);

  socket.leave(roomId);
  io.to(partner).emit("partner-disconnected");
  io.sockets.sockets.get(partner)?.leave(roomId);

  activePairs.delete(socket.id);
  activePairs.delete(partner);
};

// Helper: Check karne ke liye ki user usi room ka member hai
const isValidRoomMember = (socketId, roomId) => {
  const pair = activePairs.get(socketId);
  return Boolean(pair && roomId && pair.roomId === roomId);
};

// Helper: Live online users count bhejne ke liye
const broadcastOnlineCount = () => {
  io.emit("online-count", io.engine.clientsCount);
};

io.on("connection", (socket) => {
  console.log("New user connected:", socket.id);
  broadcastOnlineCount();

  socket.on("startChat", () => {
    // Agar user already queue mein hai toh duplicate entry roko
    if (waitingQueue.includes(socket.id)) return;

    // Agar user kisi purane pair mein atka ho toh pehle cleanup karo
    if (activePairs.has(socket.id)) {
      cleanupPair(socket);
    }

    // Queue se ek valid, live partner dhundo (dead sockets skip karo)
    let partner = null;
    while (waitingQueue.length > 0) {
      const candidateId = waitingQueue.shift();
      const candidateSocket = io.sockets.sockets.get(candidateId);

      if (
        candidateSocket &&
        candidateId !== socket.id &&
        !activePairs.has(candidateId)
      ) {
        partner = candidateId;
        break;
      }
    }

    if (partner) {
      const roomId = uuid();

      socket.join(roomId);
      io.sockets.sockets.get(partner)?.join(roomId);

      activePairs.set(socket.id, { partner, roomId });
      activePairs.set(partner, { partner: socket.id, roomId });

      io.to(socket.id).emit("matched", {
        roomId,
        partner,
        initiator: true,
      });

      io.to(partner).emit("matched", {
        roomId,
        partner: socket.id,
        initiator: false,
      });
    } else {
      waitingQueue.push(socket.id);
    }
  });

  // ==========================================
  // WEBRTC SIGNALING
  // ==========================================
  socket.on("offer", ({ offer, roomId } = {}) => {
    if (!offer || !isValidRoomMember(socket.id, roomId)) return;
    socket.to(roomId).emit("offer", { offer });
  });

  socket.on("answer", ({ answer, roomId } = {}) => {
    if (!answer || !isValidRoomMember(socket.id, roomId)) return;
    socket.to(roomId).emit("answer", { answer });
  });

  socket.on("ice-candidate", ({ candidate, roomId } = {}) => {
    if (!candidate || !isValidRoomMember(socket.id, roomId)) return;
    socket.to(roomId).emit("ice-candidate", { candidate });
  });

  // ==========================================
  // REAL-TIME TEXT CHAT
  // ==========================================
  socket.on("send-message", ({ roomId, text } = {}) => {
    if (typeof text !== "string" || !isValidRoomMember(socket.id, roomId)) return;
    const cleanText = text.trim().slice(0, 500);
    if (!cleanText) return;

    socket.to(roomId).emit("receive-message", { text: cleanText });
  });

  // ==========================================
  // MANUAL LEAVE / CANCEL WAITING
  // ==========================================
  socket.on("leaveChat", (data = {}) => {
    removeFromQueue(socket.id);

    if (data?.roomId) {
      socket.leave(data.roomId);
    }

    cleanupPair(socket);
  });

  // ==========================================
  // DISCONNECT & CLEANUP
  // ==========================================
  socket.on("disconnect", () => {
    console.log(`${socket.id} disconnected`);
    removeFromQueue(socket.id);
    cleanupPair(socket);
    broadcastOnlineCount();
  });
});

server.listen(port, () => {
  console.log("Server is started at port", port);
});