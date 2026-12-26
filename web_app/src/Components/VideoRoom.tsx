'use client'

import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { Socket } from 'socket.io-client';
import {
  Mic,
  MicOff,
  Video as VideoIcon,
  VideoOff,
  ChevronUp,
  PhoneOff,
  Layout,
  Monitor,
  AppWindow,
  Layers,
  MessageSquare,
  Send,
  X,
  ShieldAlert,
  Loader2,
  RefreshCw,
} from 'lucide-react';

const SHOW_DEBUG_LOGS = process.env.NEXT_PUBLIC_DEBUG_LOGS === 'true';

const getIceServers = (): RTCConfiguration => {
  const iceServers: RTCIceServer[] = [
    {
      urls: [
        'stun:stun.l.google.com:19302',
        'stun:stun1.l.google.com:19302',
        'stun:stun2.l.google.com:19302',
      ],
    },
  ];

  const turnUrlEnv = process.env.NEXT_PUBLIC_TURN_URL;
  const turnUsername = process.env.NEXT_PUBLIC_TURN_USERNAME;
  const turnCredential = process.env.NEXT_PUBLIC_TURN_CREDENTIAL;

  if (turnUrlEnv) {
    const urls = turnUrlEnv
      .split(',')
      .map((u) => u.trim())
      .filter(Boolean);

    if (urls.length > 0) {
      iceServers.push({
        urls,
        ...(turnUsername ? { username: turnUsername } : {}),
        ...(turnCredential ? { credential: turnCredential } : {}),
      });
    }
  }

  return { iceServers };
};

const getErrorMessage = (err: unknown, fallback = 'Unknown error') =>
  err instanceof Error ? err.message : fallback;

type LayoutType = 'pip' | 'classic' | 'cards' | 'split';

interface Message {
  sender: 'me' | 'partner' | 'system' | 'error' | 'debug';
  text: string;
  time: string;
}

interface VideoRoomProps {
  roomId: string;
  socket: Socket;
  initiator: boolean;
  onLeave: () => void;
  onNext: () => void;
}

export default function VideoRoom({
  roomId,
  socket,
  initiator,
  onLeave,
  onNext,
}: VideoRoomProps) {
  const localVideoRef = useRef<HTMLVideoElement>(null);
  const remoteVideoRef = useRef<HTMLVideoElement>(null);

  const peerConnectionRef = useRef<RTCPeerConnection | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const remoteStreamRef = useRef<MediaStream | null>(null);
  const selectedMicIdRef = useRef<string>('');
  const chatEndRef = useRef<HTMLDivElement>(null);

  const [hasRemoteStream, setHasRemoteStream] = useState(false);
  const [isPartnerDisconnected, setIsPartnerDisconnected] = useState(false);

  const [layoutMode, setLayoutMode] = useState<LayoutType>('pip');
  const [showLayoutMenu, setShowLayoutMenu] = useState(false);
  const [isSwapped, setIsSwapped] = useState(false);

  const [isChatOpen, setIsChatOpen] = useState(false);
  const [messages, setMessages] = useState<Message[]>([]);
  const [newMessage, setNewMessage] = useState('');

  const [isAudioEnabled, setIsAudioEnabled] = useState(true);
  const [isVideoEnabled, setIsVideoEnabled] = useState(true);
  const [audioDevices, setAudioDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedMicId, setSelectedMicId] = useState<string>('');
  const [showMicMenu, setShowMicMenu] = useState(false);

  const logToChat = useCallback(
    (text: string, type: 'system' | 'error' | 'debug' = 'system') => {
      if (type === 'debug' && !SHOW_DEBUG_LOGS) return;
      setMessages((prev) => [
        ...prev,
        {
          sender: type,
          text,
          time: new Date().toLocaleTimeString([], {
            hour: '2-digit',
            minute: '2-digit',
          }),
        },
      ]);
    },
    []
  );

  const refreshAudioDevices = useCallback(async () => {
    if (!navigator?.mediaDevices?.enumerateDevices) return;
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const mics = devices.filter((device) => device.kind === 'audioinput');
      setAudioDevices(mics);
    } catch (err) {
      console.error('Device enumeration error:', err);
    }
  }, []);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, isChatOpen, layoutMode]);

  useEffect(() => {
    selectedMicIdRef.current = selectedMicId;
  }, [selectedMicId]);

  // Socket Listeners for Disconnect and Chat
  useEffect(() => {
    if (!socket) return;

    const handlePartnerDisconnect = () => {
      setIsPartnerDisconnected(true);
      setHasRemoteStream(false);
      remoteStreamRef.current = null;
      logToChat('Partner has left the chat.', 'system');
      if (remoteVideoRef.current) {
        remoteVideoRef.current.srcObject = null;
      }
    };

    const handleIncomingMessage = (data: { text: string }) => {
      if (!data?.text) return;
      setMessages((prev) => [
        ...prev,
        {
          sender: 'partner',
          text: data.text,
          time: new Date().toLocaleTimeString([], {
            hour: '2-digit',
            minute: '2-digit',
          }),
        },
      ]);
    };

    socket.on('partner-disconnected', handlePartnerDisconnect);
    socket.on('receive-message', handleIncomingMessage);

    return () => {
      socket.off('partner-disconnected', handlePartnerDisconnect);
      socket.off('receive-message', handleIncomingMessage);
    };
  }, [socket, logToChat]);

  // ==========================================
  // WEBRTC SIGNALING & MEDIA CONNECTION
  // ==========================================
  useEffect(() => {
    if (!socket || !roomId) return;

    let isCancelled = false;
    let iceQueue: RTCIceCandidateInit[] = [];
    let localStream: MediaStream | null = null;

    remoteStreamRef.current = null;
    const pc = new RTCPeerConnection(getIceServers());
    peerConnectionRef.current = pc;

    pc.ontrack = (event) => {
      logToChat(`Track received: ${event.track.kind}`, 'debug');

      if (!remoteStreamRef.current) {
        remoteStreamRef.current = new MediaStream();
      }

      const alreadyAdded = remoteStreamRef.current
        .getTracks()
        .some((t) => t.id === event.track.id);

      if (!alreadyAdded) {
        remoteStreamRef.current.addTrack(event.track);
      }

      setHasRemoteStream(true);

      if (remoteVideoRef.current) {
        remoteVideoRef.current.srcObject = remoteStreamRef.current;
        remoteVideoRef.current.muted = false;
        remoteVideoRef.current.volume = 1;
        remoteVideoRef.current.play().catch(() => {});
      }
    };

    pc.onicecandidate = (event) => {
      if (event.candidate && !isCancelled) {
        socket.emit('ice-candidate', { candidate: event.candidate, roomId });
      }
    };

    pc.oniceconnectionstatechange = () => {
      logToChat(`ICE State: ${pc.iceConnectionState}`, 'debug');
      if (pc.iceConnectionState === 'failed' && !isCancelled) {
        logToChat(
          'Connection blocked by network. Try clicking Next.',
          'error'
        );
      }
    };

    pc.onconnectionstatechange = () => {
      logToChat(`Connection: ${pc.connectionState}`, 'debug');
    };

    let resolveMediaReady: () => void = () => {};
    const mediaReadyPromise = new Promise<void>((resolve) => {
      resolveMediaReady = resolve;
    });

    const flushIceQueue = async () => {
      for (const candidate of iceQueue) {
        try {
          if (candidate && pc.signalingState !== 'closed') {
            await pc.addIceCandidate(new RTCIceCandidate(candidate));
          }
        } catch (err) {
          console.error('Queued ICE error:', err);
        }
      }
      iceQueue = [];
    };

    const handleOffer = async (data: { offer: RTCSessionDescriptionInit }) => {
      if (initiator || isCancelled || pc.signalingState === 'closed') return;
      try {
        logToChat('Offer received, waiting for camera...', 'debug');
        await mediaReadyPromise;
        if (isCancelled || (pc.signalingState as string) === 'closed') return;

        await pc.setRemoteDescription(new RTCSessionDescription(data.offer));
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        socket.emit('answer', { answer, roomId });
        logToChat('Sent Answer', 'debug');

        await flushIceQueue();
      } catch (err: unknown) {
        logToChat(`Offer Error: ${getErrorMessage(err)}`, 'error');
      }
    };

    const handleAnswer = async (data: { answer: RTCSessionDescriptionInit }) => {
      if (isCancelled || pc.signalingState === 'closed') return;
      try {
        logToChat('Received Answer', 'debug');
        await pc.setRemoteDescription(new RTCSessionDescription(data.answer));
        await flushIceQueue();
      } catch (err: unknown) {
        logToChat(`Answer Error: ${getErrorMessage(err)}`, 'error');
      }
    };

    const handleIceCandidate = async (data: {
      candidate: RTCIceCandidateInit;
    }) => {
      if (!data.candidate || isCancelled || pc.signalingState === 'closed') return;
      try {
        if (pc.remoteDescription) {
          await pc.addIceCandidate(new RTCIceCandidate(data.candidate));
        } else {
          iceQueue.push(data.candidate);
        }
      } catch (err) {
        console.error('ICE Error:', err);
      }
    };

    socket.on('offer', handleOffer);
    socket.on('answer', handleAnswer);
    socket.on('ice-candidate', handleIceCandidate);

    const startCall = async () => {
      try {
        logToChat('Starting camera/mic...', 'debug');

        try {
          if (navigator.mediaDevices) {
            localStream = await navigator.mediaDevices.getUserMedia({
              video: true,
              audio: selectedMicIdRef.current
                ? { deviceId: { exact: selectedMicIdRef.current } }
                : true,
            });
          }
        } catch {
          logToChat('Mic unavailable. Continuing with video only.', 'system');
          if (navigator.mediaDevices) {
            localStream = await navigator.mediaDevices.getUserMedia({
              video: true,
              audio: false,
            });
            setIsAudioEnabled(false);
          }
        }

        if (isCancelled) {
          localStream?.getTracks().forEach((track) => track.stop());
          return;
        }

        await refreshAudioDevices();

        localStreamRef.current = localStream;
        if (localVideoRef.current && localStream) {
          localVideoRef.current.srcObject = localStream;
          localVideoRef.current.play().catch(() => {});
        }

        if (pc.signalingState !== 'closed' && localStream) {
          localStream.getTracks().forEach((track) => {
            try {
              pc.addTrack(track, localStream!);
            } catch (err) {
              console.error('Error adding track:', err);
            }
          });
        }
      } catch (err: unknown) {
        if (!isCancelled) {
          logToChat(
            `Camera/Mic Error: ${getErrorMessage(err, 'Permissions denied')}`,
            'error'
          );
          try {
            pc.addTransceiver('video', { direction: 'recvonly' });
            pc.addTransceiver('audio', { direction: 'recvonly' });
          } catch {
            // Ignore if peer connection is closed
          }
        }
      } finally {
        resolveMediaReady();
      }

      if (initiator && !isCancelled && pc.signalingState !== 'closed') {
        try {
          logToChat('Creating Offer...', 'debug');
          const offer = await pc.createOffer();
          await pc.setLocalDescription(offer);
          socket.emit('offer', { offer, roomId });
        } catch (err: unknown) {
          logToChat(`Create Offer Error: ${getErrorMessage(err)}`, 'error');
        }
      }
    };

    startCall();

    return () => {
      isCancelled = true;
      if (localStream) {
        localStream.getTracks().forEach((track) => track.stop());
      }
      localStreamRef.current = null;
      remoteStreamRef.current = null;
      pc.close();
      peerConnectionRef.current = null;
      socket.off('offer', handleOffer);
      socket.off('answer', handleAnswer);
      socket.off('ice-candidate', handleIceCandidate);
    };
  }, [roomId, socket, initiator, logToChat, refreshAudioDevices]);

  // Re-attach & play streams smoothly on layout change or PiP swap
  useEffect(() => {
    if (localVideoRef.current && localStreamRef.current) {
      localVideoRef.current.srcObject = localStreamRef.current;
      localVideoRef.current.play().catch(() => {});
    }
    if (remoteVideoRef.current && remoteStreamRef.current) {
      remoteVideoRef.current.srcObject = remoteStreamRef.current;
      remoteVideoRef.current.play().catch(() => {});
    }
  }, [layoutMode, isSwapped]);

  const handleSendMessage = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!newMessage.trim() || isPartnerDisconnected) return;
    const msgText = newMessage.trim();
    const time = new Date().toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
    });
    setMessages((prev) => [...prev, { sender: 'me', text: msgText, time }]);
    socket.emit('send-message', { roomId, text: msgText });
    setNewMessage('');
  };

  const toggleVideo = () => {
    const track = localStreamRef.current?.getVideoTracks()?.[0];
    if (track) {
      track.enabled = !track.enabled;
      setIsVideoEnabled(track.enabled);
    }
  };

  const toggleAudio = () => {
    const track = localStreamRef.current?.getAudioTracks()?.[0];
    if (track) {
      track.enabled = !track.enabled;
      setIsAudioEnabled(track.enabled);
    }
  };

  const changeMicrophone = async (deviceId: string) => {
    setSelectedMicId(deviceId);
    setShowMicMenu(false);
    if (!localStreamRef.current || !peerConnectionRef.current) return;

    try {
      const newStream = await navigator.mediaDevices.getUserMedia({
        audio: { deviceId: { exact: deviceId } },
      });
      const newAudioTrack = newStream.getAudioTracks()?.[0];
      if (!newAudioTrack) return;

      const audioSender = peerConnectionRef.current
        .getSenders()
        .find((s) => s.track?.kind === 'audio');

      if (audioSender) {
        await audioSender.replaceTrack(newAudioTrack);
      } else {
        peerConnectionRef.current.addTrack(newAudioTrack, localStreamRef.current);
      }

      const oldAudioTrack = localStreamRef.current.getAudioTracks()?.[0];
      if (oldAudioTrack) {
        oldAudioTrack.stop();
        localStreamRef.current.removeTrack(oldAudioTrack);
      }

      localStreamRef.current.addTrack(newAudioTrack);
      newAudioTrack.enabled = isAudioEnabled;
    } catch (err: unknown) {
      logToChat(`Mic Switch Error: ${getErrorMessage(err, 'Failed')}`, 'error');
    }
  };

  const getContainerStyles = () => {
    switch (layoutMode) {
      case 'cards':
        return 'bg-linear-to-br from-purple-700 via-indigo-800 to-purple-900 p-4 flex flex-col md:flex-row gap-4 items-center justify-center';
      case 'split':
        return 'bg-[#0f1115] p-4 flex flex-col md:flex-row gap-4 items-center justify-center';
      case 'classic':
        return 'bg-[#e4e4e5] overflow-hidden text-black shadow-none';
      case 'pip':
      default:
        return 'bg-[#0d1117] flex flex-row relative overflow-hidden';
    }
  };

  const renderRemoteOverlay = () => {
    if (isPartnerDisconnected) {
      return (
        <div className="absolute inset-0 z-10 flex flex-col items-center justify-center bg-black/75 backdrop-blur-xs text-center p-4">
          <p className="text-white font-semibold text-base sm:text-lg mb-3">
            Partner disconnected
          </p>
          <button
            onClick={onNext}
            className="inline-flex items-center gap-2 px-5 py-2.5 bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-semibold rounded-xl transition-colors cursor-pointer"
          >
            <RefreshCw size={16} /> Find Next Stranger
          </button>
        </div>
      );
    }

    if (!hasRemoteStream) {
      return (
        <div className="absolute inset-0 z-10 flex flex-col items-center justify-center bg-black/60 text-white/70 gap-2 pointer-events-none">
          <Loader2 className="animate-spin" size={36} />
          <span className="text-xs">Connecting video...</span>
        </div>
      );
    }

    return null;
  };

  const renderMessage = (
    msg: Message,
    idx: number,
    userStyle: string,
    partnerStyle: string
  ) => {
    if (msg.sender === 'system') {
      return (
        <div
          key={idx}
          className="w-full text-center text-amber-500 text-[11px] my-2 font-medium bg-amber-500/10 py-1.5 px-2 rounded-lg border border-amber-500/20"
        >
          {msg.text}
        </div>
      );
    }
    if (msg.sender === 'error') {
      return (
        <div
          key={idx}
          className="w-full text-center text-red-500 text-[11px] my-2 font-bold bg-red-500/10 py-1.5 px-2 rounded-lg border border-red-500/30"
        >
          {msg.text}
        </div>
      );
    }
    if (msg.sender === 'debug') {
      return (
        <div
          key={idx}
          className="w-full text-center text-blue-400 text-[10px] my-1 font-mono opacity-80"
        >
          {msg.text}
        </div>
      );
    }
    return (
      <div
        key={idx}
        className={`flex flex-col ${
          msg.sender === 'me' ? 'items-end' : 'items-start'
        }`}
      >
        <div
          className={`max-w-[85%] px-3 py-2 break-words ${
            msg.sender === 'me' ? userStyle : partnerStyle
          }`}
        >
          {msg.text}
        </div>
        <span className="text-[10px] text-zinc-500 mt-1 px-1">{msg.time}</span>
      </div>
    );
  };

  const renderLayoutDropdown = () => (
    <div className="absolute right-0 top-11 w-48 bg-[#1f232a] border border-zinc-700 rounded-xl shadow-2xl py-1 z-50 text-xs sm:text-sm text-white">
      <button
        onClick={() => {
          setLayoutMode('pip');
          setShowLayoutMenu(false);
        }}
        className={`w-full text-left px-4 py-2 flex items-center gap-2 hover:bg-zinc-700 cursor-pointer ${
          layoutMode === 'pip' ? 'text-green-400 font-semibold' : 'text-zinc-200'
        }`}
      >
        <AppWindow size={16} /> PiP (Swap View)
      </button>
      <button
        onClick={() => {
          setLayoutMode('classic');
          setShowLayoutMenu(false);
        }}
        className={`w-full text-left px-4 py-2 flex items-center gap-2 hover:bg-zinc-700 cursor-pointer ${
          layoutMode === 'classic'
            ? 'text-green-400 font-semibold'
            : 'text-zinc-200'
        }`}
      >
        <Monitor size={16} /> Classic View
      </button>
      <button
        onClick={() => {
          setLayoutMode('cards');
          setShowLayoutMenu(false);
        }}
        className={`w-full text-left px-4 py-2 flex items-center gap-2 hover:bg-zinc-700 cursor-pointer ${
          layoutMode === 'cards'
            ? 'text-green-400 font-semibold'
            : 'text-zinc-200'
        }`}
      >
        <Layers size={16} /> Cards View
      </button>
      <button
        onClick={() => {
          setLayoutMode('split');
          setShowLayoutMenu(false);
        }}
        className={`w-full text-left px-4 py-2 flex items-center gap-2 hover:bg-zinc-700 cursor-pointer ${
          layoutMode === 'split'
            ? 'text-green-400 font-semibold'
            : 'text-zinc-200'
        }`}
      >
        <Layout size={16} /> Split View
      </button>
    </div>
  );

  return (
    <div
      className={`w-full max-w-6xl h-[85vh] rounded-2xl overflow-hidden shadow-2xl relative transition-all duration-300 ${getContainerStyles()}`}
    >
      {/* Top Bar */}
      {layoutMode !== 'classic' && (
        <div className="absolute top-0 left-0 w-full p-4 z-30 flex justify-between items-center bg-linear-to-b from-black/80 to-transparent pointer-events-none">
          <div className="text-white font-medium bg-black/60 backdrop-blur-md px-3 py-1.5 rounded-xl text-xs sm:text-sm border border-white/10 pointer-events-auto">
            Incognito • {roomId.slice(0, 6)}
          </div>
          <div className="flex items-center gap-2 pointer-events-auto">
            {layoutMode === 'pip' && (
              <button
                onClick={() => setIsChatOpen(!isChatOpen)}
                className="flex items-center gap-2 bg-black/60 backdrop-blur-md hover:bg-black/80 text-white text-xs sm:text-sm font-medium px-3 py-1.5 rounded-xl border border-white/10 transition-all cursor-pointer"
              >
                <MessageSquare size={16} /> <span>Chat</span>
              </button>
            )}
            <div className="relative">
              <button
                onClick={() => setShowLayoutMenu(!showLayoutMenu)}
                className="flex items-center gap-2 bg-black/60 backdrop-blur-md hover:bg-black/80 text-white text-xs sm:text-sm font-medium px-3 py-1.5 rounded-xl border border-white/10 transition-all cursor-pointer"
              >
                <Layout size={16} />{' '}
                <span className="capitalize">{layoutMode} View</span>
              </button>
              {showLayoutMenu && renderLayoutDropdown()}
            </div>
          </div>
        </div>
      )}

      {layoutMode === 'classic' && (
        <div className="absolute top-4 right-4 z-50">
          <button
            onClick={() => setShowLayoutMenu(!showLayoutMenu)}
            className="flex items-center gap-2 bg-black/60 backdrop-blur-md hover:bg-black/80 text-white text-xs sm:text-sm font-medium px-3 py-1.5 rounded-xl border border-white/10 transition-all cursor-pointer"
          >
            <Layout size={16} /> <span>Switch View</span>
          </button>
          {showLayoutMenu && renderLayoutDropdown()}
        </div>
      )}

      {/* PIP VIEW */}
      {layoutMode === 'pip' && (
        <div className="w-full h-full flex flex-row relative">
          <div className="flex-1 relative h-full bg-black flex items-center justify-center overflow-hidden">
            <div
              className={`absolute transition-all duration-500 ease-in-out ${
                !isSwapped
                  ? 'inset-0 z-0'
                  : 'bottom-24 right-6 w-36 sm:w-52 aspect-4/3 z-20 rounded-2xl overflow-hidden border-2 border-white/20 shadow-2xl cursor-pointer hover:scale-105 group bg-zinc-900'
              }`}
              onClick={() => isSwapped && setIsSwapped(false)}
            >
              <video
                ref={remoteVideoRef}
                autoPlay
                playsInline
                controls={false}
                className="w-full h-full object-cover bg-black"
              />
              {!isSwapped && renderRemoteOverlay()}
              {isSwapped && (
                <>
                  <div className="absolute inset-0 bg-black/30 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center text-white text-[11px] font-medium">
                    Click to Swap
                  </div>
                  <div className="absolute bottom-2 left-2 bg-black/70 backdrop-blur-xs text-white text-[10px] px-2 py-0.5 rounded">
                    Stranger
                  </div>
                </>
              )}
            </div>

            <div
              className={`absolute transition-all duration-500 ease-in-out ${
                isSwapped
                  ? 'inset-0 z-0'
                  : 'bottom-24 right-6 w-36 sm:w-52 aspect-4/3 z-20 rounded-2xl overflow-hidden border-2 border-white/20 shadow-2xl cursor-pointer hover:scale-105 group bg-zinc-900'
              }`}
              onClick={() => !isSwapped && setIsSwapped(true)}
            >
              <video
                ref={localVideoRef}
                autoPlay
                playsInline
                muted
                controls={false}
                className="w-full h-full object-cover scale-x-[-1] bg-black"
              />
              {!isSwapped && (
                <>
                  <div className="absolute inset-0 bg-black/30 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center text-white text-[11px] font-medium">
                    Click to Swap
                  </div>
                  <div className="absolute bottom-2 left-2 bg-black/70 backdrop-blur-xs text-white text-[10px] px-2 py-0.5 rounded">
                    You
                  </div>
                </>
              )}
            </div>

            <div className="absolute top-16 left-4 bg-black/60 backdrop-blur-md text-white text-xs px-3 py-1 rounded-lg border border-white/10 pointer-events-none z-20">
              {isSwapped ? 'You (Main View)' : 'Stranger'}
            </div>
          </div>

          {isChatOpen && (
            <div className="w-full sm:w-80 absolute sm:static inset-y-0 right-0 bg-[#161b22] border-l border-zinc-800 flex flex-col justify-between z-40 transition-all duration-300">
              <div className="p-4 border-b border-zinc-800 flex justify-between items-center text-white font-medium text-sm">
                <span>Chat</span>
                <button
                  onClick={() => setIsChatOpen(false)}
                  className="text-zinc-400 hover:text-white cursor-pointer"
                >
                  <X size={18} />
                </button>
              </div>
              <div className="flex-1 p-4 overflow-y-auto space-y-3 text-xs">
                {messages.length === 0 ? (
                  <div className="h-full flex flex-col items-center justify-center text-zinc-500 gap-2 text-center">
                    <MessageSquare size={32} />
                    <p>
                      No messages yet
                      <br />
                      Start a conversation!
                    </p>
                  </div>
                ) : (
                  messages.map((msg, idx) =>
                    renderMessage(
                      msg,
                      idx,
                      'bg-indigo-600 text-white rounded-2xl rounded-br-none',
                      'bg-zinc-800 text-zinc-200 rounded-2xl rounded-bl-none'
                    )
                  )
                )}
                <div ref={chatEndRef} />
              </div>
              <form
                onSubmit={handleSendMessage}
                className="p-3 border-t border-zinc-800 flex gap-2"
              >
                <input
                  type="text"
                  placeholder={
                    isPartnerDisconnected ? 'Stranger left...' : 'Type a message...'
                  }
                  value={newMessage}
                  onChange={(e) => setNewMessage(e.target.value)}
                  disabled={isPartnerDisconnected}
                  className="flex-1 bg-zinc-900 disabled:opacity-50 border border-zinc-700/80 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-indigo-500"
                />
                <button
                  type="submit"
                  disabled={isPartnerDisconnected}
                  className="bg-indigo-600 disabled:opacity-50 hover:bg-indigo-500 text-white p-2 rounded-xl cursor-pointer"
                >
                  <Send size={16} />
                </button>
              </form>
            </div>
          )}
        </div>
      )}

      {/* CLASSIC VIEW */}
      {layoutMode === 'classic' && (
        <div className="w-full h-full flex flex-col md:flex-row bg-[#e9e9eb] min-h-0">
          <div className="w-full md:w-1/2 flex flex-col p-2 gap-2 flex-1 md:h-full min-h-0 border-r border-gray-300">
            <div className="flex-1 min-h-0 bg-[#222222] rounded-lg overflow-hidden relative shadow-inner">
              <video
                ref={localVideoRef}
                autoPlay
                playsInline
                muted
                controls={false}
                className="w-full h-full object-cover scale-x-[-1] bg-black"
              />
              <div className="absolute top-3 left-3 bg-black/80 backdrop-blur-xs px-3 py-1 rounded-xl shadow-md border border-white/10 flex items-center">
                <span className="text-white font-extrabold text-base tracking-tight">
                  Incog
                </span>
                <span className="text-emerald-400 font-extrabold text-base tracking-tight">
                  nito
                </span>
              </div>
            </div>
            <div className="h-20 sm:h-24 flex gap-2 shrink-0">
              <button
                onClick={onNext}
                className="flex-[1.5] bg-linear-to-b from-[#7bcda7] to-[#5db38b] text-white font-bold text-lg sm:text-2xl rounded-xl shadow-[0_4px_0_#46936f] active:shadow-none active:translate-y-1 transition-all flex items-center justify-center cursor-pointer"
              >
                Next
              </button>
              <button
                onClick={onLeave}
                className="flex-[1.5] bg-linear-to-b from-[#f0ab9f] to-[#e49080] text-white font-bold text-lg sm:text-2xl rounded-xl shadow-[0_4px_0_#c56f60] active:shadow-none active:translate-y-1 transition-all flex items-center justify-center cursor-pointer"
              >
                Stop
              </button>
            </div>
          </div>

          <div className="w-full md:w-1/2 flex flex-col p-2 gap-2 flex-1 md:h-full min-h-0">
            <div className="flex-[3] min-h-0 bg-black rounded-lg overflow-hidden relative shadow-inner flex items-center justify-center">
              <video
                ref={remoteVideoRef}
                autoPlay
                playsInline
                controls={false}
                className="w-full h-full object-cover bg-black"
              />
              {renderRemoteOverlay()}
            </div>
            <div className="flex-[2] min-h-0 bg-white rounded-lg flex flex-col border border-gray-300 shadow-sm overflow-hidden">
              <div className="p-2.5 bg-gray-50 flex items-start gap-2 border-b border-gray-200">
                <div className="mt-0.5 w-5 h-5 shrink-0 bg-white border border-orange-200 rounded flex items-center justify-center">
                  <ShieldAlert size={12} className="text-orange-500" />
                </div>
                <p className="text-[11px] text-gray-500 font-medium leading-relaxed">
                  Be respectful on Incognito. Please follow community guidelines
                  and keep your camera safe for everyone.
                </p>
              </div>
              <div className="flex-1 overflow-y-auto p-3 space-y-2 text-xs">
                {messages.map((msg, idx) => (
                  <React.Fragment key={idx}>
                    {renderMessage(
                      msg,
                      idx,
                      'bg-emerald-600 text-white ml-auto rounded-xl rounded-br-none',
                      'bg-zinc-700 text-zinc-200 mr-auto rounded-xl rounded-bl-none'
                    )}
                  </React.Fragment>
                ))}
                <div ref={chatEndRef} />
              </div>
              <form
                onSubmit={handleSendMessage}
                className="border-t border-gray-200 p-2 flex items-center gap-2"
              >
                <input
                  type="text"
                  placeholder={
                    isPartnerDisconnected ? 'Stranger left...' : 'Write a message'
                  }
                  value={newMessage}
                  onChange={(e) => setNewMessage(e.target.value)}
                  disabled={isPartnerDisconnected}
                  className="flex-1 bg-transparent text-gray-800 placeholder-gray-400 focus:outline-none px-2 text-sm disabled:opacity-50"
                />
                <button
                  type="submit"
                  disabled={isPartnerDisconnected}
                  className="text-emerald-600 hover:text-emerald-700 p-1.5 disabled:opacity-50 cursor-pointer"
                >
                  <Send size={18} />
                </button>
              </form>
            </div>
          </div>
        </div>
      )}

      {/* CARDS VIEW */}
      {layoutMode === 'cards' && (
        <div className="w-full h-full flex flex-col md:flex-row gap-4 pt-14 pb-16 items-center justify-center min-h-0">
          <div className="w-full md:w-1/3 flex-1 md:h-full min-h-0 bg-black/40 backdrop-blur-md rounded-3xl overflow-hidden border-2 border-white/20 relative shadow-2xl">
            <video
              ref={localVideoRef}
              autoPlay
              playsInline
              muted
              controls={false}
              className="w-full h-full object-cover scale-x-[-1] bg-black"
            />
            <div className="absolute bottom-3 left-3 bg-black/60 text-white text-xs px-3 py-1 rounded-full">
              You
            </div>
          </div>

          <div className="w-full md:w-1/3 flex-1 md:h-full min-h-0 bg-black/40 backdrop-blur-md rounded-3xl overflow-hidden border-2 border-white/20 relative shadow-2xl">
            <video
              ref={remoteVideoRef}
              autoPlay
              playsInline
              controls={false}
              className="w-full h-full object-cover bg-black"
            />
            {renderRemoteOverlay()}
            <div className="absolute bottom-3 left-3 bg-black/60 text-white text-xs px-3 py-1 rounded-full z-20">
              Stranger
            </div>
          </div>

          <div className="w-full md:w-1/3 flex-1 md:h-full min-h-0 bg-[#6941c6]/30 backdrop-blur-xl rounded-3xl border-2 border-white/20 flex flex-col p-4 shadow-2xl justify-between">
            <div className="flex items-center gap-2 border-b border-white/10 pb-3 text-xs text-white font-semibold">
              <MessageSquare size={16} /> Live Chat
            </div>
            <div className="flex-1 my-2 overflow-y-auto space-y-2 pr-1 text-xs">
              {messages.map((msg, idx) =>
                renderMessage(
                  msg,
                  idx,
                  'bg-purple-600 text-white ml-auto rounded-2xl rounded-br-none',
                  'bg-white/20 text-white mr-auto rounded-2xl rounded-bl-none'
                )
              )}
              <div ref={chatEndRef} />
            </div>
            <form
              onSubmit={handleSendMessage}
              className="bg-white/10 backdrop-blur-md rounded-2xl p-2 flex items-center gap-2 border border-white/20"
            >
              <input
                type="text"
                placeholder={
                  isPartnerDisconnected ? 'Stranger left...' : 'Send Message'
                }
                value={newMessage}
                onChange={(e) => setNewMessage(e.target.value)}
                disabled={isPartnerDisconnected}
                className="flex-1 bg-transparent text-white placeholder-white/60 text-xs focus:outline-none px-2 disabled:opacity-50"
              />
              <button
                type="submit"
                disabled={isPartnerDisconnected}
                className="bg-purple-600 hover:bg-purple-500 text-white p-1.5 rounded-xl disabled:opacity-50 cursor-pointer"
              >
                <Send size={14} />
              </button>
            </form>
          </div>
        </div>
      )}

      {/* SPLIT VIEW */}
      {layoutMode === 'split' && (
        <div className="w-full h-full flex flex-col md:flex-row gap-4 pt-14 pb-16 items-center justify-center min-h-0">
          <div className="w-full md:w-1/2 flex-1 md:h-full min-h-0 bg-[#16181d] rounded-2xl overflow-hidden border border-zinc-800 relative shadow-xl">
            <video
              ref={localVideoRef}
              autoPlay
              playsInline
              muted
              controls={false}
              className="w-full h-full object-cover scale-x-[-1] bg-black"
            />
            <div className="absolute bottom-4 left-4 bg-black/70 text-white text-xs px-3 py-1 rounded-xl">
              You
            </div>
          </div>

          <div className="w-full md:w-1/2 flex-1 md:h-full min-h-0 bg-[#16181d] rounded-2xl overflow-hidden border border-zinc-800 relative shadow-xl flex">
            <video
              ref={remoteVideoRef}
              autoPlay
              playsInline
              controls={false}
              className="w-full h-full object-cover bg-black"
            />
            {renderRemoteOverlay()}
            <div className="absolute bottom-4 left-4 right-4 flex justify-between items-center z-20">
              <div className="bg-black/70 backdrop-blur-md text-white text-xs px-3 py-1.5 rounded-xl border border-white/10">
                Stranger
              </div>
              <button
                onClick={() => setIsChatOpen(!isChatOpen)}
                className="bg-black/70 hover:bg-black/90 text-white p-2.5 rounded-full backdrop-blur-md border border-white/10 transition-all cursor-pointer"
              >
                <MessageSquare size={18} />
              </button>
            </div>

            {isChatOpen && (
              <div className="absolute right-0 top-0 w-72 h-full bg-[#181a20]/95 backdrop-blur-md border-l border-zinc-800 flex flex-col justify-between p-4 z-30">
                <div className="flex justify-between items-center border-b border-zinc-800 pb-3">
                  <span className="text-white font-medium text-xs">
                    Stranger Chat
                  </span>
                  <button
                    onClick={() => setIsChatOpen(false)}
                    className="text-zinc-400 hover:text-white cursor-pointer"
                  >
                    <X size={16} />
                  </button>
                </div>
                <div className="text-[11px] text-emerald-400 bg-emerald-500/10 p-2.5 rounded-xl border border-emerald-500/20 my-2">
                  Incognito cares about your safety. Be respectful and follow
                  our community guidelines.
                </div>
                <div className="flex-1 overflow-y-auto space-y-2 py-2 text-xs">
                  {messages.map((msg, idx) =>
                    renderMessage(
                      msg,
                      idx,
                      'bg-zinc-700 text-white ml-auto rounded-xl',
                      'bg-zinc-800 text-zinc-300 rounded-xl'
                    )
                  )}
                  <div ref={chatEndRef} />
                </div>
                <form onSubmit={handleSendMessage} className="mt-2 flex gap-2">
                  <input
                    type="text"
                    placeholder={
                      isPartnerDisconnected
                        ? 'Stranger left...'
                        : 'Enter your message'
                    }
                    value={newMessage}
                    onChange={(e) => setNewMessage(e.target.value)}
                    disabled={isPartnerDisconnected}
                    className="flex-1 bg-[#23262f] border border-zinc-700/60 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-zinc-500 disabled:opacity-50"
                  />
                  <button
                    type="submit"
                    disabled={isPartnerDisconnected}
                    className="bg-emerald-600 hover:bg-emerald-500 text-white p-2 rounded-xl disabled:opacity-50 cursor-pointer"
                  >
                    <Send size={14} />
                  </button>
                </form>
              </div>
            )}
          </div>
        </div>
      )}

      {/* COMMON BOTTOM CALL CONTROLS */}
      <div
        className={`absolute bottom-3 left-1/2 -translate-x-1/2 flex items-center gap-3 bg-[#1e2126]/90 backdrop-blur-md px-5 py-2.5 rounded-2xl border border-zinc-700/60 shadow-2xl z-40 transition-all ${
          layoutMode === 'classic' ? 'scale-90 opacity-60 hover:opacity-100' : ''
        }`}
      >
        <div className="relative flex items-center">
          <button
            onClick={toggleAudio}
            title={isAudioEnabled ? 'Mute Mic' : 'Unmute Mic'}
            className={`p-2.5 rounded-l-xl flex items-center justify-center transition-colors cursor-pointer ${
              isAudioEnabled
                ? 'bg-zinc-700 hover:bg-zinc-600 text-white'
                : 'bg-red-500/20 text-red-500'
            }`}
          >
            {isAudioEnabled ? <Mic size={18} /> : <MicOff size={18} />}
          </button>
          <button
            onClick={() => setShowMicMenu(!showMicMenu)}
            title="Switch Microphone"
            className="p-2.5 bg-zinc-700 hover:bg-zinc-600 rounded-r-xl border-l border-zinc-600 text-white transition-colors cursor-pointer"
          >
            <ChevronUp size={18} />
          </button>
          {showMicMenu && (
            <div className="absolute bottom-[120%] left-0 w-56 bg-[#23262b] rounded-xl border border-zinc-700 shadow-2xl py-2 z-50">
              <div className="px-3 py-1 text-[10px] font-semibold text-zinc-400 uppercase tracking-wider border-b border-zinc-700 pb-2 mb-1">
                Select Microphone
              </div>
              {audioDevices.length === 0 ? (
                <div className="px-4 py-2 text-xs text-zinc-400">
                  No microphones found
                </div>
              ) : (
                audioDevices.map((device, index) => (
                  <button
                    key={device.deviceId || index}
                    onClick={() => changeMicrophone(device.deviceId)}
                    className={`w-full text-left px-4 py-2 text-xs hover:bg-zinc-600 cursor-pointer truncate ${
                      selectedMicId === device.deviceId
                        ? 'text-green-400 bg-zinc-700/50'
                        : 'text-zinc-300'
                    }`}
                  >
                    {device.label || `Microphone ${index + 1}`}
                  </button>
                ))
              )}
            </div>
          )}
        </div>

        <button
          onClick={toggleVideo}
          title={isVideoEnabled ? 'Turn Off Camera' : 'Turn On Camera'}
          className={`p-2.5 rounded-xl flex items-center justify-center transition-colors cursor-pointer ${
            isVideoEnabled
              ? 'bg-zinc-700 hover:bg-zinc-600 text-white'
              : 'bg-red-500/20 text-red-500'
          }`}
        >
          {isVideoEnabled ? <VideoIcon size={18} /> : <VideoOff size={18} />}
        </button>

        {layoutMode !== 'classic' && (
          <>
            <button
              onClick={onLeave}
              title="End Call"
              className="p-2.5 bg-red-500 hover:bg-red-600 text-white rounded-xl flex items-center justify-center transition-colors ml-1 shadow-lg shadow-red-500/20 cursor-pointer"
            >
              <PhoneOff size={18} />
            </button>
            <button
              onClick={onNext}
              className="ml-2 px-5 py-2.5 bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-semibold rounded-xl flex items-center justify-center transition-colors shadow-lg shadow-emerald-500/20 cursor-pointer"
            >
              Next
            </button>
          </>
        )}
      </div>
    </div>
  );
}