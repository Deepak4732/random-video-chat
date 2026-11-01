'use client'

import Navbar from "@/Components/navbar";
import Footer from "@/Components/footer"; // Capital 'F' for component
import { AnimatePresence, motion } from "motion/react";
import { Loader2, Sparkle, Video } from 'lucide-react';
import { io } from "socket.io-client";
import { useEffect, useState } from "react";
import VideoRoom from "@/Components/VideoRoom";

// Socket instance
const socket = io(process.env.NEXT_PUBLIC_SOCKET_URL || "http://localhost:5000", {
  transports: ['websocket']
});

export default function Home() {
  const [status, setStatus] = useState<'idle' | 'waiting' | 'chatting'>('idle');
  const [roomId, setRoomId] = useState("");
  const [initiator, setInitiator] = useState(false); // Naya State: Call initiate karne wale ko identify karne ke liye

  const startChat = () => {
    socket.emit('startChat');
    setStatus('waiting');
  };

  // NAYA: Jab user call cut karna chahe
  const handleLeave = () => {
    socket.emit('leaveChat', { roomId }); // roomId bhejna zaruri hai
    setStatus('idle');
    setRoomId("");
  };

  // NAYA: Jab user next partner se connect karna chahe
  const handleNext = () => {
    socket.emit('leaveChat', { roomId }); // roomId bhejna zaruri hai
    setStatus('waiting');
    setRoomId("");
    
    // 500ms ka delay taaki purana camera aur connection theek se close ho jaye
    setTimeout(() => {
      socket.emit('startChat'); 
    }, 500); 
  };

  useEffect(() => {
    // Backend se 'matched' event aayega jisme initiator bhi milega
    socket.on('matched', ({ roomId, initiator }: { roomId: string; partner: string; initiator: boolean }) => {
      console.log("Matched! Room:", roomId, "Initiator:", initiator);
      setRoomId(roomId);
      setInitiator(initiator);
      setStatus('chatting');
    });

    return () => {
      socket.off('matched');
    };
  }, []);

  return (
    <>
      <Navbar />
      <main className="relative min-h-screen w-full bg-linear-to-br from-black via-zinc-900 to-black text-white overflow-hidden">
        <div className="absolute -top-32 -left-32 w-96 h-96 bg-purple-600/20 rounded-full blur-3xl" />
        <div className="absolute top-1/3 -right-32 w-96 h-96 bg-blue-600/20 rounded-full blur-3xl" />

        <AnimatePresence mode="wait">
          {status === 'idle' && (
            <motion.div
              key="idle"
              initial={{ y: 40, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: 40, opacity: 0 }}
              transition={{ duration: 0.4, ease: "easeInOut" }}
              className="relative z-10 flex flex-col items-center justify-center min-h-screen px-6 text-center"
            >
              <div className="mb-6 flex items-center justify-center w-16 h-16 rounded-2xl bg-white/10 backdrop-blur border border-white/10">
                <Sparkle />
              </div>

              <div className="text-4xl sm:text-5xl font-bold tracking-tight mb-3">
                Incognito
              </div>

              <p className="text-zinc-400 max-w-md mb-8 text-sm sm:text-base">
                Anonymous video conversations with strangers worldwide.
                <br />
                No sign-up. No identity. Just pure connection.
              </p>

              <motion.button
                whileHover={{ scale: 1.09 }}
                whileTap={{ scale: 0.97 }}
                className="flex items-center gap-3 px-8 py-4 rounded-2xl bg-linear-to-r from-white to-zinc-200 text-black font-semibold text-lg shadow-xl cursor-pointer"
                onClick={startChat}
              >
                <Video size={20} /> Start Anonymous Chat
              </motion.button>
            </motion.div>
          )}

          {status === 'waiting' && (
            <motion.div
              key="waiting"
              initial={{ y: 40, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: 40, opacity: 0 }}
              transition={{ duration: 0.4, ease: "easeInOut" }}
              className="relative z-10 flex flex-col items-center justify-center min-h-screen px-6 text-center"
            >
              <motion.div
                animate={{ rotate: 360 }}
                transition={{ duration: 1, repeat: Infinity, ease: "linear" }}
                className="flex items-center justify-center w-16 h-16 rounded-2xl bg-white/10 backdrop-blur border border-white/10"
              >
                <Loader2 size={36} />
              </motion.div>

              <motion.p
                animate={{ opacity: [0.3, 1, 0.3] }}
                transition={{ duration: 1.5, repeat: Infinity, ease: "easeInOut" }}
                className="text-zinc-400 max-w-md mb-8 text-sm sm:text-base mt-6"
              >
                Waiting for a stranger to join...
              </motion.p>
            </motion.div>
          )}

          {status === 'chatting' && (
            <motion.div
              key="chatting"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="relative z-10 flex flex-col items-center justify-center min-h-screen p-4"
            >
              {/* onLeave aur onNext yahan pass karna zaruri hai */}
              <VideoRoom 
                roomId={roomId} 
                socket={socket} 
                initiator={initiator} 
                onLeave={handleLeave} 
                onNext={handleNext} 
              />
            </motion.div>
          )}
        </AnimatePresence>
      </main>
      <footer />
    </>
  );
}