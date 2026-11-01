'use client'

import React, { useEffect, useRef, useState } from 'react';
import { 
  Mic, MicOff, Video as VideoIcon, VideoOff, ChevronUp, PhoneOff, 
  Layout, Monitor, AppWindow, Layers, MessageSquare, Send, Smile, Gift, X, ShieldAlert, Loader2 
} from 'lucide-react';

// Production mein STUN ke saath ek TURN server bhi add karna — restrictive
// NAT/mobile-data users ke liye zaroori hota hai. Localhost testing ke liye STUN kaafi hai.
const ICE_SERVERS = {
  iceServers: [
    { urls: ["stun:stun.l.google.com:19302", "stun:stun1.l.google.com:19302", "stun:stun2.l.google.com:19302"] },
  ],
};

type LayoutType = 'pip' | 'ometv' | 'monkey' | 'azar';

interface Message {
  sender: 'me' | 'partner' | 'system' | 'error' | 'debug'; 
  text: string;
  time: string;
}

interface VideoRoomProps {
  roomId: string;
  socket: any;
  initiator: boolean;
  onLeave: () => void;
  onNext: () => void;
}

export default function VideoRoom({ roomId, socket, initiator, onLeave, onNext }: VideoRoomProps) {
  const localVideoRef = useRef<HTMLVideoElement>(null);
  const remoteVideoRef = useRef<HTMLVideoElement>(null);
  
  const peerConnectionRef = useRef<RTCPeerConnection | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const remoteStreamRef = useRef<MediaStream | null>(null); 

  const [isPartnerDisconnected, setIsPartnerDisconnected] = useState(false);
  const chatEndRef = useRef<HTMLDivElement>(null);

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

  // --- LOGGING FUNCTION ---
  const logToChat = (text: string, type: 'system' | 'error' | 'debug' = 'system') => {
    setMessages((prev) => [
      ...prev,
      { sender: type, text, time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) },
    ]);
  };

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, isChatOpen, layoutMode]);

  useEffect(() => {
    if (navigator?.mediaDevices?.enumerateDevices) {
      navigator.mediaDevices.enumerateDevices().then((devices) => {
        const mics = devices.filter((device) => device.kind === 'audioinput');
        setAudioDevices(mics);
      }).catch(err => console.error("Device enumeration error:", err));
    }
  }, []);

  // Socket Listeners for Disconnect and Chat
  useEffect(() => {
    if (!socket) return;
    const handlePartnerDisconnect = () => {
      setIsPartnerDisconnected(true);
      logToChat('⚠️ Partner has disconnected.', 'system');
      if (remoteVideoRef.current) remoteVideoRef.current.srcObject = null;
    };
    const handleIncomingMessage = (data: { text: string }) => {
      setMessages((prev) => [
        ...prev,
        { sender: 'partner', text: data.text, time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) },
      ]);
    };

    socket.on('partner-disconnected', handlePartnerDisconnect);
    socket.on('receive-message', handleIncomingMessage);
    socket.on('chat-message', handleIncomingMessage);

    return () => { 
      socket.off('partner-disconnected', handlePartnerDisconnect); 
      socket.off('receive-message', handleIncomingMessage);
      socket.off('chat-message', handleIncomingMessage);
    };
  }, [socket]);

  // ==========================================
  // 👇 WEBRTC LOGIC — HANDLERS ATTACHED FIRST, ANSWER WAITS FOR MEDIA 👇
  // ==========================================
  useEffect(() => {
    if (!socket || !roomId) return;

    let isCancelled = false;
    let iceQueue: RTCIceCandidateInit[] = [];
    let localStream: MediaStream | null = null;

    const pc = new RTCPeerConnection(ICE_SERVERS);
    peerConnectionRef.current = pc;

    // --------------------------------------------------------------
    // FIX #1 — Saare pc.on* handlers YAHIN turant attach ho rahe hain,
    // getUserMedia() ke await se PEHLE. Pehle 'ontrack' aur
    // 'onicecandidate' startCall() ke andar, await ke BAAD set ho
    // rahe the. Localhost par socket.io signaling, camera khulne
    // (getUserMedia) se kaafi tez hota hai — isliye jab tak humara
    // apna camera ready hota, dusre peer ka track/ICE candidate already
    // aa chuka hota tha, aur bina handler ke woh event hamesha ke liye
    // miss ho jaata tha. Isi wajah se Partner ka video kabhi nahi aata.
    // --------------------------------------------------------------
    pc.ontrack = (event) => {
      logToChat(`🎥 Track received: ${event.track.kind}`, 'debug');

      if (!remoteStreamRef.current) {
        remoteStreamRef.current = new MediaStream();
      }
      if (event.track) {
        remoteStreamRef.current.addTrack(event.track);
      }
      if (remoteVideoRef.current) {
        remoteVideoRef.current.srcObject = remoteStreamRef.current;
        remoteVideoRef.current.onloadedmetadata = () => {
          remoteVideoRef.current?.play().catch(console.error);
        };
        remoteVideoRef.current.muted = false;
        remoteVideoRef.current.volume = 1;
      }
    };

    pc.onicecandidate = (event) => {
      if (event.candidate && !isCancelled) {
        socket.emit('ice-candidate', { candidate: event.candidate, roomId });
      }
    };

    pc.oniceconnectionstatechange = () => {
      logToChat(`🌐 ICE State: ${pc.iceConnectionState}`, 'debug');
    };
    pc.onconnectionstatechange = () => {
      logToChat(`🔗 Connection: ${pc.connectionState}`, 'debug');
    };

    // --------------------------------------------------------------
    // FIX #2 — Ye promise resolve hoga jab apna camera/mic ready ho
    // jaaye (chahe kaamyab ho ya fail). 'handleOffer' (answerer side)
    // ab answer banane se PEHLE isko await karega, taaki hamara track
    // pehle hi pc mein add ho chuka ho. Pehle answer turant ban jaata
    // tha (track add hone se pehle hi) — jisse SDP mein 'recvonly' chala
    // jaata tha, aur baad mein track add hone par bhi (renegotiation
    // ke bina) woh dusre peer tak kabhi pahochta hi nahi tha.
    // --------------------------------------------------------------
    let resolveMediaReady: () => void;
    const mediaReadyPromise = new Promise<void>((resolve) => { resolveMediaReady = resolve; });

    // --- SOCKET EVENTS ---
    const handleOffer = async (data: { offer: RTCSessionDescriptionInit }) => {
      if (initiator || isCancelled || pc.signalingState === 'closed') return;
      try {
        logToChat('📥 Offer mila, apna camera ready hone ka wait kar rahe hain...', 'debug');
        await mediaReadyPromise;
        // Type note: pc.signalingState can genuinely change while we were awaiting
        // (user left mid-wait) — the (as string) cast just stops TS from assuming
        // it's still narrowed to its pre-await value.
        if (isCancelled || (pc.signalingState as string) === 'closed') return;

        await pc.setRemoteDescription(new RTCSessionDescription(data.offer));
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        socket.emit('answer', { answer, roomId });
        logToChat('📤 Sent Answer', 'debug');

        iceQueue.forEach(c => {
          if (c) pc.addIceCandidate(new RTCIceCandidate(c)).catch(e => console.error(e));
        });
        iceQueue = [];
      } catch (e: any) { logToChat(`Offer Error: ${e?.message || 'Unknown'}`, 'error'); }
    };

    const handleAnswer = async (data: { answer: RTCSessionDescriptionInit }) => {
      if (isCancelled || pc.signalingState === 'closed') return;
      try {
        logToChat('📥 Received Answer', 'debug');
        await pc.setRemoteDescription(new RTCSessionDescription(data.answer));
        iceQueue.forEach(c => {
          if (c) pc.addIceCandidate(new RTCIceCandidate(c)).catch(e => console.error(e));
        });
        iceQueue = [];
      } catch (e: any) { logToChat(`Answer Error: ${e?.message || 'Unknown'}`, 'error'); }
    };

    const handleIceCandidate = async (data: { candidate: RTCIceCandidateInit }) => {
      if (!data.candidate || isCancelled || pc.signalingState === 'closed') return;
      try {
        if (pc.remoteDescription) {
          await pc.addIceCandidate(new RTCIceCandidate(data.candidate));
        } else {
          iceQueue.push(data.candidate);
        }
      } catch (e: any) { console.error("ICE Error", e); }
    };

    socket.on('offer', handleOffer);
    socket.on('answer', handleAnswer);
    socket.on('ice-candidate', handleIceCandidate);

    // --- MEDIA INITIALIZATION ---
    const startCall = async () => {
      try {
        logToChat('Starting camera/mic...', 'debug');

        try {
          if (navigator.mediaDevices) {
            localStream = await navigator.mediaDevices.getUserMedia({ 
              video: true, 
              audio: selectedMicId ? { deviceId: { exact: selectedMicId } } : true 
            });
          }
        } catch (mediaErr) {
          logToChat("Mic locked by another app/tab. Sending video only.", 'system');
          if (navigator.mediaDevices) {
            localStream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
          }
        }

        if (isCancelled) {
          localStream?.getTracks()?.forEach(track => track.stop());
          return;
        }

        localStreamRef.current = localStream;
        if (localVideoRef.current && localStream) {
          localVideoRef.current.srcObject = localStream;
        }

        // FIX #3 — addTrack() istemal kar rahe hain (addTransceiver ki jagah).
        // addTrack() agar koi purana matching transceiver maujood ho to usko
        // REUSE karta hai; addTransceiver hamesha NAYA transceiver bana deta
        // — jo duplicate/extra m-line create karke SDP ko confuse kar sakta hai.
        if (pc.signalingState !== 'closed' && localStream) {
          localStream.getTracks().forEach((track) => {
            try {
              pc.addTrack(track, localStream!);
            } catch (err) { console.error("Error adding track", err); }
          });
        }

      } catch (error: any) {
        if (!isCancelled) {
          logToChat(`Hardware Error: ${error?.message || 'Permissions denied'}`, 'error');
          try {
            pc.addTransceiver('video', { direction: 'recvonly' });
            pc.addTransceiver('audio', { direction: 'recvonly' });
          } catch (e) { /* Ignore if PC is closed */ }
        }
      } finally {
        // Chahe camera mile ya na mile — aage badhne do, warna handleOffer
        // hamesha ke liye is promise par atka reh jaayega.
        resolveMediaReady();
      }

      if (initiator && !isCancelled && pc.signalingState !== 'closed') {
        try {
          logToChat('📤 Creating Offer...', 'debug');
          const offer = await pc.createOffer();
          await pc.setLocalDescription(offer);
          socket.emit('offer', { offer, roomId });
        } catch (e: any) { logToChat(`Create Offer Error: ${e?.message || 'Unknown'}`, 'error'); }
      }
    };

    startCall();

    return () => {
      isCancelled = true;
      if (localStream) {
        localStream.getTracks()?.forEach((track) => track.stop());
      }
      pc.close();
      socket.off('offer', handleOffer);
      socket.off('answer', handleAnswer);
      socket.off('ice-candidate', handleIceCandidate);
    };
  }, [roomId, socket, initiator]); 

  // UI LAYOUT SWITCH
  useEffect(() => {
    if (localVideoRef.current && localStreamRef.current) {
      localVideoRef.current.srcObject = localStreamRef.current;
    }
    if (remoteVideoRef.current && remoteStreamRef.current) {
      remoteVideoRef.current.srcObject = remoteStreamRef.current;
    }
  }, [layoutMode, isSwapped]); 

  const handleSendMessage = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!newMessage.trim() || isPartnerDisconnected) return;
    const msgText = newMessage.trim();
    const time = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    setMessages((prev) => [...prev, { sender: 'me', text: msgText, time }]);
    if (socket) socket.emit('send-message', { roomId, text: msgText });
    setNewMessage('');
  };

  const toggleVideo = () => {
    if (localStreamRef.current) {
      const track = localStreamRef.current.getVideoTracks()?.[0];
      if (track) { track.enabled = !track.enabled; setIsVideoEnabled(track.enabled); }
    }
  };

  const toggleAudio = () => {
    if (localStreamRef.current) {
      const track = localStreamRef.current.getAudioTracks()?.[0];
      if (track) { track.enabled = !track.enabled; setIsAudioEnabled(track.enabled); }
    }
  };

  const changeMicrophone = async (deviceId: string) => {
    setSelectedMicId(deviceId);
    setShowMicMenu(false);
    if (!localStreamRef.current || !peerConnectionRef.current) return;
    try {
      const newStream = await navigator.mediaDevices.getUserMedia({ audio: { deviceId: { exact: deviceId } } });
      const newAudioTrack = newStream.getAudioTracks()?.[0];
      
      const audioSender = peerConnectionRef.current.getSenders()?.find(s => s.track?.kind === 'audio');
      if (audioSender && newAudioTrack) {
        audioSender.replaceTrack(newAudioTrack);
      }
      
      const oldAudioTrack = localStreamRef.current.getAudioTracks()?.[0];
      if (oldAudioTrack) {
        oldAudioTrack.stop();
        localStreamRef.current.removeTrack(oldAudioTrack);
      }
      
      if (newAudioTrack) {
        localStreamRef.current.addTrack(newAudioTrack);
        newAudioTrack.enabled = isAudioEnabled;
      }
    } catch (error: any) { logToChat(`Mic Switch Error: ${error?.message || 'Failed'}`, 'error'); }
  };

  const getContainerStyles = () => {
    switch (layoutMode) {
      case 'monkey': return 'bg-gradient-to-br from-purple-700 via-indigo-800 to-purple-900 p-4 flex flex-col md:flex-row gap-4 items-center justify-center';
      case 'azar': return 'bg-[#0f1115] p-4 flex flex-col md:flex-row gap-4 items-center justify-center';
      case 'ometv': return 'bg-[#e4e4e5] overflow-hidden text-black shadow-none';
      case 'pip': default: return 'bg-[#0d1117] flex flex-row relative overflow-hidden';
    }
  };

  const renderMessage = (msg: Message, idx: number, userStyle: string, partnerStyle: string) => {
    if (msg.sender === 'system') {
      return <div key={idx} className="w-full text-center text-amber-500 text-[11px] my-2 font-medium bg-amber-500/10 py-1.5 rounded-lg border border-amber-500/20">{msg.text}</div>;
    }
    if (msg.sender === 'error') {
      return <div key={idx} className="w-full text-center text-red-500 text-[11px] my-2 font-bold bg-red-500/10 py-1.5 rounded-lg border border-red-500/30">{msg.text}</div>;
    }
    if (msg.sender === 'debug') {
      return <div key={idx} className="w-full text-center text-blue-400 text-[10px] my-1 font-mono opacity-80">{msg.text}</div>;
    }
    return (
      <div key={idx} className={`flex flex-col ${msg.sender === 'me' ? 'items-end' : 'items-start'}`}>
        <div className={`max-w-[85%] px-3 py-2 ${msg.sender === 'me' ? userStyle : partnerStyle}`}>{msg.text}</div>
        <span className="text-[10px] text-zinc-500 mt-1 px-1">{msg.time}</span>
      </div>
    );
  };

  return (
    <div className={`w-full max-w-6xl h-[85vh] rounded-2xl overflow-hidden shadow-2xl relative transition-all duration-300 ${getContainerStyles()}`}>
      
      {layoutMode !== 'ometv' && (
        <div className="absolute top-0 left-0 w-full p-4 z-30 flex justify-between items-center bg-gradient-to-b from-black/80 to-transparent pointer-events-none">
          <div className="text-white font-medium bg-black/60 backdrop-blur-md px-3 py-1.5 rounded-xl text-xs sm:text-sm border border-white/10 pointer-events-auto">Room ID: {roomId.slice(0, 8)}...</div>
          <div className="flex items-center gap-2 pointer-events-auto">
            {layoutMode === 'pip' && (
              <button onClick={() => setIsChatOpen(!isChatOpen)} className="flex items-center gap-2 bg-black/60 backdrop-blur-md hover:bg-black/80 text-white text-xs sm:text-sm font-medium px-3 py-1.5 rounded-xl border border-white/10 transition-all">
                <MessageSquare size={16} /> <span>Chat</span>
              </button>
            )}
            <div className="relative">
              <button onClick={() => setShowLayoutMenu(!showLayoutMenu)} className="flex items-center gap-2 bg-black/60 backdrop-blur-md hover:bg-black/80 text-white text-xs sm:text-sm font-medium px-3 py-1.5 rounded-xl border border-white/10 transition-all">
                <Layout size={16} /> <span className="capitalize">{layoutMode} View</span>
              </button>
              {showLayoutMenu && (
                <div className="absolute right-0 top-11 w-48 bg-[#1f232a] border border-zinc-700 rounded-xl shadow-2xl py-1 z-50 text-xs sm:text-sm text-white">
                  <button onClick={() => { setLayoutMode('pip'); setShowLayoutMenu(false); }} className={`w-full text-left px-4 py-2 flex items-center gap-2 hover:bg-zinc-700 ${layoutMode === 'pip' ? 'text-green-400 font-semibold' : 'text-zinc-200'}`}><AppWindow size={16} /> PiP (WhatsApp Swap)</button>
                  <button onClick={() => { setLayoutMode('ometv'); setShowLayoutMenu(false); }} className={`w-full text-left px-4 py-2 flex items-center gap-2 hover:bg-zinc-700 ${layoutMode === 'ometv' ? 'text-green-400 font-semibold' : 'text-zinc-200'}`}><Monitor size={16} /> OmeTV Style</button>
                  <button onClick={() => { setLayoutMode('monkey'); setShowLayoutMenu(false); }} className={`w-full text-left px-4 py-2 flex items-center gap-2 hover:bg-zinc-700 ${layoutMode === 'monkey' ? 'text-green-400 font-semibold' : 'text-zinc-200'}`}><Layers size={16} /> Monkey Style</button>
                  <button onClick={() => { setLayoutMode('azar'); setShowLayoutMenu(false); }} className={`w-full text-left px-4 py-2 flex items-center gap-2 hover:bg-zinc-700 ${layoutMode === 'azar' ? 'text-green-400 font-semibold' : 'text-zinc-200'}`}><Layout size={16} /> Azar Style</button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {layoutMode === 'ometv' && (
        <div className="absolute top-4 right-4 z-50">
          <button onClick={() => setShowLayoutMenu(!showLayoutMenu)} className="flex items-center gap-2 bg-black/60 backdrop-blur-md hover:bg-black/80 text-white text-xs sm:text-sm font-medium px-3 py-1.5 rounded-xl border border-white/10 transition-all">
            <Layout size={16} /> <span>Switch View</span>
          </button>
          {showLayoutMenu && (
             <div className="absolute right-0 top-11 w-48 bg-[#1f232a] border border-zinc-700 rounded-xl shadow-2xl py-1 text-xs sm:text-sm text-white">
                <button onClick={() => { setLayoutMode('pip'); setShowLayoutMenu(false); }} className="w-full text-left px-4 py-2 flex items-center gap-2 hover:bg-zinc-700 text-zinc-200"><AppWindow size={16} /> PiP (WhatsApp Swap)</button>
                <button onClick={() => { setLayoutMode('ometv'); setShowLayoutMenu(false); }} className="w-full text-left px-4 py-2 flex items-center gap-2 hover:bg-zinc-700 text-green-400 font-semibold"><Monitor size={16} /> OmeTV Style</button>
                <button onClick={() => { setLayoutMode('monkey'); setShowLayoutMenu(false); }} className="w-full text-left px-4 py-2 flex items-center gap-2 hover:bg-zinc-700 text-zinc-200"><Layers size={16} /> Monkey Style</button>
                <button onClick={() => { setLayoutMode('azar'); setShowLayoutMenu(false); }} className="w-full text-left px-4 py-2 flex items-center gap-2 hover:bg-zinc-700 text-zinc-200"><Layout size={16} /> Azar Style</button>
             </div>
          )}
        </div>
      )}

      {/* PIP VIEW */}
      {layoutMode === 'pip' && (
        <div className="w-full h-full flex flex-row relative">
          <div className="flex-1 relative h-full bg-black flex items-center justify-center overflow-hidden">
            <div 
              className={`absolute transition-all duration-500 ease-in-out ${!isSwapped ? 'inset-0 z-0' : 'bottom-24 right-6 w-36 sm:w-52 aspect-[4/3] z-20 rounded-2xl overflow-hidden border-2 border-white/20 shadow-2xl cursor-pointer hover:scale-105 group bg-zinc-900'}`}
              onClick={() => isSwapped && setIsSwapped(false)}
            >
              <video ref={remoteVideoRef} autoPlay playsInline controls={false} style={{ background: "black" }} className="w-full h-full object-cover" />
              {isSwapped && (
                <>
                  <div className="absolute inset-0 bg-black/30 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center text-white text-[11px] font-medium">Click to Swap</div>
                  <div className="absolute bottom-2 left-2 bg-black/70 backdrop-blur-sm text-white text-[10px] px-2 py-0.5 rounded">Partner</div>
                </>
              )}
            </div>

            <div 
              className={`absolute transition-all duration-500 ease-in-out ${isSwapped ? 'inset-0 z-0' : 'bottom-24 right-6 w-36 sm:w-52 aspect-[4/3] z-20 rounded-2xl overflow-hidden border-2 border-white/20 shadow-2xl cursor-pointer hover:scale-105 group bg-zinc-900'}`}
              onClick={() => !isSwapped && setIsSwapped(true)}
            >
              <video ref={localVideoRef} autoPlay playsInline muted controls={false} style={{ background: "black" }} className="w-full h-full object-cover scale-x-[-1]" />
              {!isSwapped && (
                <>
                  <div className="absolute inset-0 bg-black/30 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center text-white text-[11px] font-medium">Click to Swap</div>
                  <div className="absolute bottom-2 left-2 bg-black/70 backdrop-blur-sm text-white text-[10px] px-2 py-0.5 rounded">You</div>
                </>
              )}
            </div>

            <div className="absolute top-16 left-4 bg-black/60 backdrop-blur-md text-white text-xs px-3 py-1 rounded-lg border border-white/10 pointer-events-none">
              {isSwapped ? 'You (Main View)' : 'Partner'}
            </div>
          </div>

          {isChatOpen && (
            <div className="w-80 bg-[#161b22] border-l border-zinc-800 flex flex-col justify-between z-30 transition-all duration-300">
              <div className="p-4 border-b border-zinc-800 flex justify-between items-center text-white font-medium text-sm">
                <span>Chat</span>
                <button onClick={() => setIsChatOpen(false)} className="text-zinc-400 hover:text-white"><X size={18} /></button>
              </div>
              <div className="flex-1 p-4 overflow-y-auto space-y-3 text-xs">
                {messages.length === 0 ? (
                  <div className="h-full flex flex-col items-center justify-center text-zinc-500 gap-2"><MessageSquare size={32} /> <p>No messages yet<br/>Start a conversation!</p></div>
                ) : (
                  messages.map((msg, idx) => renderMessage(msg, idx, 'bg-indigo-600 text-white rounded-2xl rounded-br-none', 'bg-zinc-800 text-zinc-200 rounded-2xl rounded-bl-none'))
                )}
                <div ref={chatEndRef} />
              </div>
              <form onSubmit={handleSendMessage} className="p-3 border-t border-zinc-800 flex gap-2">
                <input type="text" placeholder={isPartnerDisconnected ? "Partner left..." : "Type a message..."} value={newMessage} onChange={(e) => setNewMessage(e.target.value)} disabled={isPartnerDisconnected} className="flex-1 bg-zinc-900 disabled:opacity-50 border border-zinc-700/80 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-indigo-500" />
                <button type="submit" disabled={isPartnerDisconnected} className="bg-indigo-600 disabled:opacity-50 hover:bg-indigo-500 text-white p-2 rounded-xl"><Send size={16} /></button>
              </form>
            </div>
          )}
        </div>
      )}

      {/* OMETV STYLE VIEW */}
      {layoutMode === 'ometv' && (
        <div className="w-full h-full flex flex-col md:flex-row bg-[#e9e9eb]">
          <div className="w-full md:w-1/2 flex flex-col p-2 gap-2 h-full border-r border-gray-300">
            <div className="flex-1 bg-[#222222] rounded-lg overflow-hidden relative shadow-inner">
              <video ref={localVideoRef} autoPlay playsInline muted controls={false} style={{ background: "black" }} className="w-full h-full object-cover scale-x-[-1]" />
              <div className="absolute top-4 left-4 bg-white/95 px-3 py-1 rounded-xl shadow-md border border-gray-100 flex items-center">
                <span className="text-orange-500 font-extrabold text-xl tracking-tight">Ome</span><span className="text-[#6bb58d] font-extrabold text-xl tracking-tight">TV</span>
              </div>
            </div>
            <div className="h-28 flex gap-2">
              <button onClick={onNext} className="flex-[1.5] bg-gradient-to-b from-[#7bcda7] to-[#5db38b] active:from-[#5db38b] active:to-[#5db38b] text-white font-bold text-2xl rounded-xl shadow-[0_5px_0_#46936f] active:shadow-none active:translate-y-[5px] transition-all flex items-center justify-center">Start</button>
              <button onClick={onLeave} className="flex-[1.5] bg-gradient-to-b from-[#f0ab9f] to-[#e49080] active:from-[#e49080] active:to-[#e49080] text-white font-bold text-2xl rounded-xl shadow-[0_5px_0_#c56f60] active:shadow-none active:translate-y-[5px] transition-all flex items-center justify-center">Stop</button>
              <div className="hidden sm:flex flex-[2] bg-[#f8f8f8] border border-gray-300 rounded-xl items-center justify-center gap-4 text-gray-600 font-medium text-lg shadow-sm">
                <div className="flex items-center gap-2 border-r border-gray-300 pr-4">Country <span className="text-2xl">🇮🇳</span></div>
                <div className="flex items-center gap-2">I am <span className="text-2xl">🧑</span></div>
              </div>
            </div>
          </div>
          <div className="w-full md:w-1/2 flex flex-col p-2 gap-2 h-full">
            <div className="flex-[3] bg-black rounded-lg overflow-hidden relative shadow-inner flex items-center justify-center">
              {!remoteStreamRef.current && !isPartnerDisconnected && <Loader2 className="animate-spin text-white/50" size={48} />}
              {isPartnerDisconnected && <div className="text-white/60 font-medium">Partner disconnected</div>}
              <video ref={remoteVideoRef} autoPlay playsInline controls={false} style={{ background: "black" }} className="w-full h-full object-cover" />
            </div>
            <div className="flex-[2] bg-white rounded-lg flex flex-col border border-gray-300 shadow-sm overflow-hidden">
              <div className="p-3 bg-gray-50 flex items-start gap-2 border-b border-gray-200">
                <div className="mt-0.5 w-5 h-5 shrink-0 bg-white border border-orange-200 rounded flex items-center justify-center"><ShieldAlert size={12} className="text-orange-500" /></div>
                <p className="text-[11px] sm:text-xs text-gray-500 font-medium leading-relaxed">By pressing "Start", you agree to our <span className="text-[#6bb58d] underline cursor-pointer">rules</span>. Rule violators will be banned. Please keep your face visible in the camera frame.</p>
              </div>
              <div className="flex-1 overflow-y-auto p-3 space-y-2">
                {messages.map((msg, idx) => (
                  <React.Fragment key={idx}>{renderMessage(msg, idx, 'bg-emerald-600 text-white ml-auto rounded-xl rounded-br-none', 'bg-zinc-700 text-zinc-200 mr-auto rounded-xl rounded-bl-none')}</React.Fragment>
                ))}
                <div ref={chatEndRef} />
              </div>
              <form onSubmit={handleSendMessage} className="border-t border-gray-200 p-2 flex items-center">
                <input type="text" placeholder={isPartnerDisconnected ? "" : "Write a message"} value={newMessage} onChange={(e) => setNewMessage(e.target.value)} disabled={isPartnerDisconnected} className="flex-1 bg-transparent text-gray-800 placeholder-gray-400 focus:outline-none px-2 text-sm disabled:opacity-0" />
                <button type="button" disabled={isPartnerDisconnected} className="text-gray-400 hover:text-gray-600 p-2 disabled:opacity-50"><Smile size={20} /></button>
              </form>
            </div>
          </div>
        </div>
      )}

      {/* MONKEY STYLE VIEW */}
      {layoutMode === 'monkey' && (
        <div className="w-full h-full flex flex-col md:flex-row gap-4 pt-14 pb-16 items-center justify-center">
          <div className="w-full md:w-1/3 h-full bg-black/40 backdrop-blur-md rounded-3xl overflow-hidden border-2 border-white/20 relative shadow-2xl">
            <video ref={localVideoRef} autoPlay playsInline muted controls={false} style={{ background: "black" }} className="w-full h-full object-cover scale-x-[-1]" />
            <div className="absolute bottom-3 left-3 bg-black/60 text-white text-xs px-3 py-1 rounded-full">You</div>
          </div>
          <div className="w-full md:w-1/3 h-full bg-black/40 backdrop-blur-md rounded-3xl overflow-hidden border-2 border-white/20 relative shadow-2xl">
            <video ref={remoteVideoRef} autoPlay playsInline controls={false} style={{ background: "black" }} className="w-full h-full object-cover" />
            <div className="absolute bottom-3 left-3 bg-black/60 text-white text-xs px-3 py-1 rounded-full">Partner</div>
          </div>
          <div className="w-full md:w-1/3 h-full bg-[#6941c6]/30 backdrop-blur-xl rounded-3xl border-2 border-white/20 flex flex-col p-4 shadow-2xl justify-between">
            <div className="flex items-center gap-2 border-b border-white/10 pb-3">
              <div className="w-8 h-8 rounded-full bg-indigo-500 border border-white/40 flex items-center justify-center text-xs text-white font-bold">You</div>
              <div className="w-8 h-8 rounded-full bg-purple-500 border border-white/40 flex items-center justify-center text-xs text-white font-bold">Partner</div>
            </div>
            <div className="flex-1 my-2 overflow-y-auto space-y-2 pr-1">
              {messages.map((msg, idx) => renderMessage(msg, idx, 'bg-purple-600 text-white ml-auto rounded-2xl rounded-br-none', 'bg-white/20 text-white mr-auto rounded-2xl rounded-bl-none'))}
              <div ref={chatEndRef} />
            </div>
            <form onSubmit={handleSendMessage} className="bg-white/10 backdrop-blur-md rounded-2xl p-2 flex items-center gap-2 border border-white/20">
              <input type="text" placeholder={isPartnerDisconnected ? "Partner left..." : "Send Message"} value={newMessage} onChange={(e) => setNewMessage(e.target.value)} disabled={isPartnerDisconnected} className="flex-1 bg-transparent text-white placeholder-white/60 text-xs focus:outline-none px-2 disabled:opacity-50" />
              <button type="button" disabled={isPartnerDisconnected} className="text-yellow-300 hover:scale-110 transition-transform disabled:opacity-50"><Smile size={18} /></button>
              <button type="button" disabled={isPartnerDisconnected} className="text-pink-400 hover:scale-110 transition-transform disabled:opacity-50"><Gift size={18} /></button>
              <button type="submit" disabled={isPartnerDisconnected} className="bg-purple-600 hover:bg-purple-500 text-white p-1.5 rounded-xl disabled:opacity-50"><Send size={14} /></button>
            </form>
          </div>
        </div>
      )}

      {/* AZAR STYLE VIEW */}
      {layoutMode === 'azar' && (
        <div className="w-full h-full flex flex-col md:flex-row gap-4 pt-14 pb-16 items-center justify-center">
          <div className="w-full md:w-1/2 h-full bg-[#16181d] rounded-2xl overflow-hidden border border-zinc-800 relative shadow-xl">
            <video ref={localVideoRef} autoPlay playsInline muted controls={false} style={{ background: "black" }} className="w-full h-full object-cover scale-x-[-1]" />
            <div className="absolute bottom-4 left-4 bg-black/70 text-white text-xs px-3 py-1 rounded-xl">You</div>
          </div>
          <div className="w-full md:w-1/2 h-full bg-[#16181d] rounded-2xl overflow-hidden border border-zinc-800 relative shadow-xl flex">
            <video ref={remoteVideoRef} autoPlay playsInline controls={false} style={{ background: "black" }} className="w-full h-full object-cover" />
            <div className="absolute bottom-4 left-4 right-4 flex justify-between items-center z-10">
              <div className="bg-black/70 backdrop-blur-md text-white text-xs px-3 py-1.5 rounded-xl border border-white/10">Partner</div>
              <button onClick={() => setIsChatOpen(!isChatOpen)} className="bg-black/70 hover:bg-black/90 text-white p-2.5 rounded-full backdrop-blur-md border border-white/10 transition-all"><MessageSquare size={18} /></button>
            </div>
            {isChatOpen && (
              <div className="absolute right-0 top-0 w-72 h-full bg-[#181a20]/95 backdrop-blur-md border-l border-zinc-800 flex flex-col justify-between p-4 z-20">
                <div className="flex justify-between items-center border-b border-zinc-800 pb-3">
                  <span className="text-white font-medium text-xs">Partner Chat</span>
                  <button onClick={() => setIsChatOpen(false)} className="text-zinc-400 hover:text-white"><X size={16} /></button>
                </div>
                <div className="text-[11px] text-emerald-400 bg-emerald-500/10 p-2.5 rounded-xl border border-emerald-500/20 my-2">Azar cares about your safety. Check out our Community Guidelines!</div>
                <div className="flex-1 overflow-y-auto space-y-2 py-2">
                  {messages.map((msg, idx) => renderMessage(msg, idx, 'bg-zinc-700 text-white ml-auto rounded-xl', 'bg-zinc-800 text-zinc-300 rounded-xl'))}
                  <div ref={chatEndRef} />
                </div>
                <form onSubmit={handleSendMessage} className="mt-2">
                  <input type="text" placeholder={isPartnerDisconnected ? "Partner left..." : "Enter your message"} value={newMessage} onChange={(e) => setNewMessage(e.target.value)} disabled={isPartnerDisconnected} className="w-full bg-[#23262f] border border-zinc-700/60 rounded-xl px-3 py-2.5 text-xs text-white focus:outline-none focus:border-zinc-500 disabled:opacity-50" />
                </form>
              </div>
            )}
          </div>
        </div>
      )}

      {/* --- COMMON BOTTOM CALL CONTROLS --- */}
      <div className={`absolute bottom-3 left-1/2 -translate-x-1/2 flex items-center gap-3 bg-[#1e2126]/90 backdrop-blur-md px-5 py-2.5 rounded-2xl border border-zinc-700/60 shadow-2xl z-40 transition-all ${layoutMode === 'ometv' ? 'scale-90 opacity-60 hover:opacity-100' : ''}`}>
        <div className="relative flex items-center">
          <button onClick={toggleAudio} className={`p-2.5 rounded-l-xl flex items-center justify-center transition-colors ${isAudioEnabled ? 'bg-zinc-700 hover:bg-zinc-600 text-white' : 'bg-red-500/20 text-red-500'}`}>
            {isAudioEnabled ? <Mic size={18} /> : <MicOff size={18} />}
          </button>
          <button onClick={() => setShowMicMenu(!showMicMenu)} className="p-2.5 bg-zinc-700 hover:bg-zinc-600 rounded-r-xl border-l border-zinc-600 text-white transition-colors">
            <ChevronUp size={18} />
          </button>
          {showMicMenu && (
            <div className="absolute bottom-[120%] left-0 w-56 bg-[#23262b] rounded-xl border border-zinc-700 shadow-2xl py-2 z-50">
              <div className="px-3 py-1 text-[10px] font-semibold text-zinc-400 uppercase tracking-wider border-b border-zinc-700 pb-2 mb-1">Select Microphone</div>
              {audioDevices.map((device) => (
                <button key={device.deviceId} onClick={() => changeMicrophone(device.deviceId)} className={`w-full text-left px-4 py-2 text-xs hover:bg-zinc-600 ${selectedMicId === device.deviceId ? 'text-green-400 bg-zinc-700/50' : 'text-zinc-300'}`}>
                  {device.label || `Microphone ${audioDevices.indexOf(device) + 1}`}
                </button>
              ))}
            </div>
          )}
        </div>
        <button onClick={toggleVideo} className={`p-2.5 rounded-xl flex items-center justify-center transition-colors ${isVideoEnabled ? 'bg-zinc-700 hover:bg-zinc-600 text-white' : 'bg-red-500/20 text-red-500'}`}>
          {isVideoEnabled ? <VideoIcon size={18} /> : <VideoOff size={18} />}
        </button>

        {layoutMode !== 'ometv' && (
          <>
            <button onClick={onLeave} title="End Call" className="p-2.5 bg-red-500 hover:bg-red-600 text-white rounded-xl flex items-center justify-center transition-colors ml-1 shadow-lg shadow-red-500/20"><PhoneOff size={18} /></button>
            <button onClick={onNext} className="ml-2 px-5 py-2.5 bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-semibold rounded-xl flex items-center justify-center transition-colors shadow-lg shadow-emerald-500/20">Next</button>
          </>
        )}
      </div>
    </div>
  );
}