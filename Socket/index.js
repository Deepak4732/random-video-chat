import http from "http";
import { Server } from "socket.io";
import { v4 as uuid } from "uuid";
import dotenv from "dotenv";

dotenv.config();

const server = http.createServer();
const port = process.env.PORT || 5000;

const io = new Server(server, {
  cors: {
    origin: "*",
  },
});

const waitingQueue = [];
const activePairs = new Map();

io.on("connection", (socket) => {
  console.log("New user connected:", socket.id);

  socket.on("startChat", () => {
    if (waitingQueue.includes(socket.id)) return;

    if (waitingQueue.length > 0) {
      const partner = waitingQueue.shift();
      const roomId = uuid();

      socket.join(roomId);
      io.sockets.sockets.get(partner)?.join(roomId);

      activePairs.set(socket.id, { partner, roomId });
      activePairs.set(partner, { partner: socket.id, roomId });

      io.to(socket.id).emit("matched", {
        roomId,
        partner,
        initiator: true, // <--- Ye banda pehle call initiate karega
      });

      io.to(partner).emit("matched", {
        roomId,
        partner: socket.id,
        initiator: false, // <--- Ye banda call receive karega
      });

    } else {
      waitingQueue.push(socket.id);
    }
  });

  // ==========================================
  // 👇 WEBRTC SIGNALING CODE 👇
  // ==========================================

  socket.on("offer", ({ offer, roomId }) => {
    socket.to(roomId).emit("offer", { offer });
  });

  socket.on("answer", ({ answer, roomId }) => {
    socket.to(roomId).emit("answer", { answer });
  });

  socket.on("ice-candidate", ({ candidate, roomId }) => {
    socket.to(roomId).emit("ice-candidate", { candidate });
  });

  // ==========================================
  // 👇 REAL-TIME CHAT MESSAGE CODE 👇
  // ==========================================
  
  socket.on("send-message", ({ roomId, text }) => {
    socket.to(roomId).emit("receive-message", { text });
  });

  // ==========================================
  // 👇 MANUAL LEAVE LOGIC (UPDATED FOR ROOM CLEANUP) 👇
  // ==========================================
  
  socket.on("leaveChat", (data) => {
    const roomToLeave = data?.roomId;
    
    // Current user ko purane room se bahar nikalo
    if (roomToLeave) {
      socket.leave(roomToLeave);
    }

    if (activePairs.has(socket.id)) {
      const { partner, roomId } = activePairs.get(socket.id);
      
      // Partner ko batao ki current user ne chat chhod di hai
      io.to(partner).emit("partner-disconnected");
      
      // Partner ko bhi purane room se nikal do
      io.sockets.sockets.get(partner)?.leave(roomId);
      
      // Dono ko map se hata do taaki dono naye logo se connect ho sake
      activePairs.delete(socket.id);
      activePairs.delete(partner);
    }
  });

  // ==========================================
  // 👇 DISCONNECT & CLEANUP LOGIC 👇
  // ==========================================

  socket.on("disconnect", () => {
    console.log(`${socket.id} disconnected`);
    
    const queueIndex = waitingQueue.indexOf(socket.id);
    if (queueIndex !== -1) {
      waitingQueue.splice(queueIndex, 1);
    }

    if (activePairs.has(socket.id)) {
      const { partner, roomId } = activePairs.get(socket.id);
      
      io.to(partner).emit("partner-disconnected");
      
      // Disconnect hone par bhi partner ko room se nikalo taaki overlap na ho
      io.sockets.sockets.get(partner)?.leave(roomId);
      
      activePairs.delete(socket.id);
      activePairs.delete(partner);
    }
  });
});

server.listen(port, () => {
  console.log("Server is started at port", port);
});