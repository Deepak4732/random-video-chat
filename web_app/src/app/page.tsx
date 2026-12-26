'use client'

import Navbar from "@/Components/navbar";
import Footer from "@/Components/footer";
import { AnimatePresence, motion } from "motion/react";
import { Loader2, Sparkle, Video, X } from 'lucide-react';
import { io } from "socket.io-client";
import { useEffect, useRef, useState } from "react";
import VideoRoom from "@/Components/VideoRoom";

const socket = io(process.env.NEXT_PUBLIC_SOCKET_URL || "http://localhost:5000", {
  transports: ['websocket', 'polling'],
  autoConnect: false,
  reconnection: true,
});

export default function Home() {
  const [status, setStatus] = useState<'idle' | 'waiting' | 'chatting'>('idle');
  const [roomId, setRoomId] = useState("");
  const [initiator, setInitiator] = useState(false);
  const [isConnected, setIsConnected] = useState(false);
  const [onlineCount, setOnlineCount] = useState<number | null>(null);

  const nextTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingStartRef = useRef(false);
  const statusRef = useRef<'idle' | 'waiting' | 'chatting'>('idle');

  useEffect(() => {
    statusRef.current = status;
  }, [status]);

  const clearNextTimeout = () => {
    if (nextTimeoutRef.current) {
      clearTimeout(nextTimeoutRef.current);
      nextTimeoutRef.current = null;
    }
  };

  const emitStartChat = () => {
    if (socket.connected) {
      pendingStartRef.current = false;
      socket.emit('startChat');
    } else {
      pendingStartRef.current = true;
      socket.connect();
    }
  };

  const startChat = () => {
    clearNextTimeout();
    setStatus('waiting');
    emitStartChat();
  };

  const handleCancelWaiting = () => {
    clearNextTimeout();
    pendingStartRef.current = false;
    socket.emit('leaveChat', { roomId: "" });
    setStatus('idle');
  };

  const handleLeave = () => {
    clearNextTimeout();
    pendingStartRef.current = false;
    socket.emit('leaveChat', { roomId });
    setStatus('idle');
    setRoomId("");
  };

  const handleNext = () => {
    clearNextTimeout();
    socket.emit('leaveChat', { roomId });
    setStatus('waiting');
    setRoomId("");

    // 400ms delay taaki purana camera aur WebRTC connection cleanly close ho jaye
    nextTimeoutRef.current = setTimeout(() => {
      if (statusRef.current === 'waiting') {
        emitStartChat();
      }
    }, 400);
  };

  useEffect(() => {
    const handleConnect = () => {
      setIsConnected(true);
      if (pendingStartRef.current && statusRef.current === 'waiting') {
        pendingStartRef.current = false;
        socket.emit('startChat');
      }
    };

    const handleDisconnect = () => {
      setIsConnected(false);
      if (statusRef.current === 'waiting') {
        pendingStartRef.current = true;
      }
    };

    const handleMatched = ({
      roomId,
      initiator,
    }: {
      roomId: string;
      partner: string;
      initiator: boolean;
    }) => {
      clearNextTimeout();
      pendingStartRef.current = false;
      setRoomId(roomId);
      setInitiator(initiator);
      setStatus('chatting');
    };

    const handleOnlineCount = (count: number) => {
      setOnlineCount(count);
    };

    socket.on('connect', handleConnect);
    socket.on('disconnect', handleDisconnect);
    socket.on('matched', handleMatched);
    socket.on('online-count', handleOnlineCount);

    if (!socket.connected) {
      socket.connect();
    } else {
      setIsConnected(true);
    }

    return () => {
      clearNextTimeout();
      socket.off('connect', handleConnect);
      socket.off('disconnect', handleDisconnect);
      socket.off('matched', handleMatched);
      socket.off('online-count', handleOnlineCount);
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

              <p className="text-zinc-400 max-w-md mb-6 text-sm sm:text-base">
                Anonymous video conversations with strangers worldwide.
                <br />
                No sign-up. No identity. Just pure connection.
              </p>

              {/* Live Server / Online Users Status */}
              <div className="mb-8 inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-white/5 border border-white/10 text-xs text-zinc-300">
                <span
                  className={`w-2 h-2 rounded-full ${
                    isConnected ? 'bg-emerald-400 animate-pulse' : 'bg-amber-400 animate-pulse'
                  }`}
                />
                {isConnected
                  ? `${onlineCount ?? 1} ${onlineCount === 1 ? 'person' : 'people'} online`
                  : 'Connecting to server...'}
              </div>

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
                className="text-zinc-300 max-w-md mb-2 text-sm sm:text-base mt-6"
              >
                {isConnected
                  ? 'Waiting for a stranger to join...'
                  : 'Waking up server, please wait a moment...'}
              </motion.p>

              <button
                onClick={handleCancelWaiting}
                className="mt-6 inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-white/10 hover:bg-white/15 border border-white/10 text-sm text-zinc-200 transition-colors cursor-pointer"
              >
                <X size={16} /> Cancel
              </button>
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
              <VideoRoom
                key={roomId}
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
      {status !== 'chatting' && <Footer />}
    </>
  );
}