import React, { useState, useEffect, useRef, useCallback } from 'react';
import Peer, { type DataConnection } from 'peerjs';
import { QRCodeSVG } from 'qrcode.react';
import { Html5Qrcode } from 'html5-qrcode';
import {
  Share2,
  Copy,
  QrCode,
  Camera,
  ArrowRight,
  UploadCloud,
  Check,
  Download,
  X,
  Info,
  AlertCircle,
  CheckCircle2,
  Wifi,
  WifiOff,
  File,
  RefreshCw,
} from 'lucide-react';

// --- Type Definitions ---
export interface TransferItem {
  id: string;
  name: string;
  size: number;
  type: 'incoming' | 'outgoing';
  progress: number;
  downloadUrl?: string;
  completed: boolean;
  error?: boolean;
}

interface FileMetadata {
  type: 'meta';
  id: string;
  name: string;
  size: number;
  mime: string;
  totalChunks: number;
}

interface FileChunkPayload {
  type: 'chunk';
  id: string;
  chunkIndex: number;
  data: ArrayBuffer;
}

type DataMessage = FileMetadata | FileChunkPayload;

interface ToastState {
  id: number;
  message: string;
  type: 'info' | 'success' | 'error';
}

const CHUNK_SIZE = 16384; // Safe WebRTC RTCDataChannel chunk limit (16KB)

function generateReadableId(): string {
  const words = ['LION', 'BEAR', 'EAGLE', 'WOLF', 'FOX', 'HAWK', 'PANDA', 'TIGER', 'SHARK', 'SWAN'];
  const word = words[Math.floor(Math.random() * words.length)];
  const num = Math.floor(1000 + Math.random() * 9000);
  return `${word}-${num}`;
}

function formatBytes(bytes: number, decimals = 2): string {
  if (bytes === 0) return '0 Bytes';
  const k = 1024;
  const dm = decimals < 0 ? 0 : decimals;
  const sizes = ['Bytes', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(dm)) + ' ' + sizes[i];
}

export default function App() {
  const [myId, setMyId] = useState<string>('');
  const [targetIdInput, setTargetIdInput] = useState<string>('');
  const [connectedPeerId, setConnectedPeerId] = useState<string | null>(null);
  const [connectionStatus, setConnectionStatus] = useState<'disconnected' | 'connecting' | 'connected'>('disconnected');
  
  const [transfers, setTransfers] = useState<TransferItem[]>([]);
  const [showQrModal, setShowQrModal] = useState<boolean>(false);
  const [showScannerModal, setShowScannerModal] = useState<boolean>(false);
  const [toasts, setToasts] = useState<ToastState[]>([]);
  const [isDragOver, setIsDragOver] = useState<boolean>(false);

  // WebRTC & Transfer Refs
  const peerRef = useRef<Peer | null>(null);
  const connectionRef = useRef<DataConnection | null>(null);
  const incomingBuffersRef = useRef<{
    [fileId: string]: {
      meta: FileMetadata;
      chunks: ArrayBuffer[];
      receivedSize: number;
    };
  }>({});

  const addToast = useCallback((message: string, type: 'info' | 'success' | 'error' = 'info') => {
    const id = Date.now() + Math.random();
    setToasts((prev) => [...prev, { id, message, type }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3500);
  }, []);

  useEffect(() => {
    const newId = generateReadableId();
    setMyId(newId);

    const peer = new Peer(newId, { debug: 1 });
    peerRef.current = peer;

    peer.on('open', (id) => {
      setMyId(id);
      // Auto-connect if URL contains hash (#PEER-ID)
      const hash = window.location.hash.replace('#', '').trim();
      if (hash && hash !== id) {
        setTargetIdInput(hash);
        connectToPeer(hash, peer);
      }
    });

    peer.on('connection', (conn) => {
      setupConnection(conn);
      addToast(`${conn.peer} 기기와 연결이 들어왔습니다.`, 'info');
    });

    peer.on('error', (err) => {
      console.error('PeerJS Error:', err);
      addToast(`네트워크 오류가 발생했습니다: ${err.type}`, 'error');
    });

    return () => {
      peer.destroy();
    };
  }, [addToast]);

  const setupConnection = useCallback((conn: DataConnection) => {
    if (connectionRef.current) {
      connectionRef.current.close();
    }
    connectionRef.current = conn;
    setConnectionStatus('connecting');

    conn.on('open', () => {
      setConnectionStatus('connected');
      setConnectedPeerId(conn.peer);
      addToast(`${conn.peer} 기기와 P2P 연결 성공!`, 'success');
    });

    conn.on('data', (data: unknown) => {
      handleIncomingData(data as DataMessage);
    });

    conn.on('close', () => {
      setConnectionStatus('disconnected');
      setConnectedPeerId(null);
      connectionRef.current = null;
      addToast('P2P 연결이 해제되었습니다.', 'error');
    });

    conn.on('error', (err) => {
      console.error('Connection Data Error:', err);
      addToast('연결 도중 에러가 발생했습니다.', 'error');
    });
  }, [addToast]);

  const connectToPeer = (targetPeerId: string, customPeerObj?: Peer) => {
    const activePeer = customPeerObj || peerRef.current;
    const cleanId = targetPeerId.trim().toUpperCase();

    if (!cleanId || cleanId === myId) {
      addToast('올바른 상대방의 ID를 입력하세요.', 'error');
      return;
    }

    if (!activePeer) return;

    setConnectionStatus('connecting');
    addToast(`${cleanId} 번으로 연결을 시도합니다...`, 'info');
    const conn = activePeer.connect(cleanId, { reliable: true });
    setupConnection(conn);
  };

  const disconnectPeer = () => {
    if (connectionRef.current) {
      connectionRef.current.close();
    }
  };

  const handleIncomingData = useCallback((data: DataMessage) => {
    if (data.type === 'meta') {
      incomingBuffersRef.current[data.id] = {
        meta: data,
        chunks: [],
        receivedSize: 0,
      };

      setTransfers((prev) => [
        {
          id: data.id,
          name: data.name,
          size: data.size,
          type: 'incoming',
          progress: 0,
          completed: false,
        },
        ...prev,
      ]);
    } else if (data.type === 'chunk') {
      const bufferObj = incomingBuffersRef.current[data.id];
      if (!bufferObj) return;

      bufferObj.chunks[data.chunkIndex] = data.data;
      bufferObj.receivedSize += data.data.byteLength;

      const progress = Math.min(100, Math.round((bufferObj.receivedSize / bufferObj.meta.size) * 100));

      setTransfers((prev) =>
        prev.map((item) => (item.id === data.id ? { ...item, progress } : item))
      );

      // Complete Assembly Check
      if (bufferObj.chunks.length === bufferObj.meta.totalChunks) {
        const blob = new Blob(bufferObj.chunks, { type: bufferObj.meta.mime });
        const downloadUrl = URL.createObjectURL(blob);

        setTransfers((prev) =>
          prev.map((item) =>
            item.id === data.id
              ? { ...item, progress: 100, completed: true, downloadUrl }
              : item
          )
        );

        addToast(`${bufferObj.meta.name} 파일 수신 완료!`, 'success');
        delete incomingBuffersRef.current[data.id];
      }
    }
  }, [addToast]);

  const sendFiles = useCallback((files: FileList | File[]) => {
    const conn = connectionRef.current;
    if (!conn || !conn.open) {
      addToast('파일을 전송하려면 먼저 상대방과 연결하세요.', 'error');
      return;
    }

    Array.from(files).forEach((file) => {
      const fileId = 'file_' + Math.random().toString(36).substring(2, 11);
      const totalChunks = Math.ceil(file.size / CHUNK_SIZE);

      // Add to state
      setTransfers((prev) => [
        {
          id: fileId,
          name: file.name,
          size: file.size,
          type: 'outgoing',
          progress: 0,
          completed: false,
        },
        ...prev,
      ]);

      // 1. Send Meta
      conn.send({
        type: 'meta',
        id: fileId,
        name: file.name,
        size: file.size,
        mime: file.type || 'application/octet-stream',
        totalChunks,
      } as FileMetadata);

      // 2. Send Chunks via FileReader
      let currentChunk = 0;
      const reader = new FileReader();

      const readNextChunk = () => {
        const start = currentChunk * CHUNK_SIZE;
        const end = Math.min(start + CHUNK_SIZE, file.size);
        const slice = file.slice(start, end);
        reader.readAsArrayBuffer(slice);
      };

      reader.onload = (e) => {
        if (!conn || !conn.open) return;

        if (e.target?.result) {
          conn.send({
            type: 'chunk',
            id: fileId,
            chunkIndex: currentChunk,
            data: e.target.result as ArrayBuffer,
          } as FileChunkPayload);

          currentChunk++;
          const progress = Math.min(100, Math.round((currentChunk / totalChunks) * 100));

          setTransfers((prev) =>
            prev.map((item) => (item.id === fileId ? { ...item, progress } : item))
          );

          if (currentChunk < totalChunks) {
            readNextChunk();
          } else {
            setTransfers((prev) =>
              prev.map((item) =>
                item.id === fileId ? { ...item, completed: true } : item
              )
            );
            addToast(`${file.name} 전송 완료!`, 'success');
          }
        }
      };

      readNextChunk();
    });
  }, [addToast]);

  const copyMyId = () => {
    navigator.clipboard.writeText(myId);
    addToast('접속 키가 클립보드에 복사되었습니다.', 'success');
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragOver(true);
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragOver(false);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragOver(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      sendFiles(e.dataTransfer.files);
    }
  };

  const getShareUrl = () => {
    const origin = window.location.origin + window.location.pathname;
    return `${origin}#${myId}`;
  };

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col font-sans antialiased">
      {/* Header Bar */}
      <header className="border-b border-slate-800 bg-slate-900/60 backdrop-blur sticky top-0 z-40">
        <div className="max-w-5xl mx-auto px-4 py-3.5 flex justify-between items-center">
          <div className="flex items-center space-x-3">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-tr from-blue-600 to-indigo-500 flex items-center justify-center shadow-lg shadow-blue-500/20">
              <Share2 className="w-5 h-5 text-white" />
            </div>
            <div>
              <h1 className="font-bold text-lg leading-tight tracking-wide">AirP2P Share</h1>
              <p className="text-xs text-slate-400">WebRTC 기반 다이렉트 파일 전송</p>
            </div>
          </div>

          {/* Status Indicator */}
          <div
            className={`flex items-center space-x-2 px-3.5 py-1.5 rounded-full text-xs font-semibold border transition ${
              connectionStatus === 'connected'
                ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20'
                : connectionStatus === 'connecting'
                ? 'bg-blue-500/10 text-blue-400 border-blue-500/20 animate-pulse'
                : 'bg-amber-500/10 text-amber-400 border-amber-500/20'
            }`}
          >
            {connectionStatus === 'connected' ? (
              <Wifi className="w-3.5 h-3.5 text-emerald-400" />
            ) : (
              <WifiOff className="w-3.5 h-3.5" />
            )}
            <span>
              {connectionStatus === 'connected'
                ? `연결됨: ${connectedPeerId}`
                : connectionStatus === 'connecting'
                ? '연결 시도 중...'
                : '연결 대기 중'}
            </span>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-5xl w-full mx-auto p-4 md:p-6 grid grid-cols-1 md:grid-cols-12 gap-6">
        {/* LEFT COLUMN: My Peer Info & Remote Connect */}
        <section className="md:col-span-5 space-y-6">
          {/* My Device Info Card */}
          <div className="bg-slate-900/80 backdrop-blur border border-slate-800 rounded-2xl p-5 shadow-xl space-y-4">
            <div className="flex justify-between items-center">
              <h2 className="text-xs font-bold uppercase tracking-wider text-slate-400">내 기기 연결 정보</h2>
              <span className="text-[11px] text-blue-400 font-mono px-2 py-0.5 rounded bg-blue-500/10 border border-blue-500/20">
                PeerJS WebRTC
              </span>
            </div>

            <div className="p-4 bg-slate-950/80 rounded-xl border border-slate-800 flex items-center justify-between">
              <div>
                <p className="text-xs text-slate-500">내 접속 키 (Peer ID)</p>
                <p className="text-xl font-mono font-bold tracking-wider text-blue-400 mt-0.5">
                  {myId || <RefreshCw className="w-5 h-5 animate-spin text-slate-500" />}
                </p>
              </div>
              <button
                onClick={copyMyId}
                className="p-2.5 hover:bg-slate-800 rounded-lg text-slate-400 hover:text-white transition active:scale-95"
                title="접속 키 복사"
              >
                <Copy className="w-5 h-5" />
              </button>
            </div>

            {/* QR Action Buttons */}
            <div className="grid grid-cols-2 gap-3 pt-1">
              <button
                onClick={() => setShowQrModal(true)}
                className="flex items-center justify-center space-x-2 py-2.5 px-4 bg-slate-800 hover:bg-slate-700 active:scale-95 text-slate-200 rounded-xl text-sm font-medium transition border border-slate-700/60 shadow-sm"
              >
                <QrCode className="w-4 h-4 text-blue-400" />
                <span>내 QR 보기</span>
              </button>
              <button
                onClick={() => setShowScannerModal(true)}
                className="flex items-center justify-center space-x-2 py-2.5 px-4 bg-slate-800 hover:bg-slate-700 active:scale-95 text-slate-200 rounded-xl text-sm font-medium transition border border-slate-700/60 shadow-sm"
              >
                <Camera className="w-4 h-4 text-indigo-400" />
                <span>QR 스캔하기</span>
              </button>
            </div>
          </div>

          {/* Connect Remote Peer Card */}
          <div className="bg-slate-900/80 backdrop-blur border border-slate-800 rounded-2xl p-5 shadow-xl space-y-4">
            <h2 class="text-xs font-bold uppercase tracking-wider text-slate-400">상대방 기기에 연결</h2>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                connectToPeer(targetIdInput);
              }}
              className="space-y-3"
            >
              <div>
                <label className="block text-xs text-slate-400 mb-1 rounded">상대방 접속 키 입력</label>
                <div className="relative">
                  <input
                    type="text"
                    placeholder="예: LION-4821"
                    value={targetIdInput}
                    onChange={(e) => setTargetIdInput(e.target.value.toUpperCase())}
                    className="w-full bg-slate-950/80 border border-slate-700 rounded-xl px-4 py-3 text-slate-100 font-mono uppercase focus:outline-none focus:border-blue-500 transition placeholder:text-slate-600 text-sm"
                  />
                  <button
                    type="submit"
                    disabled={connectionStatus === 'connecting'}
                    className="absolute right-1.5 top-1.5 bottom-1.5 px-4 bg-blue-600 hover:bg-blue-500 disabled:bg-blue-800 text-white rounded-lg text-xs font-semibold transition flex items-center space-x-1"
                  >
                    <span>연결</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </form>

            {/* Connection Status Card */}
            {connectionStatus === 'connected' && (
              <div className="p-4 bg-emerald-950/40 border border-emerald-500/30 rounded-xl flex items-center justify-between">
                <div className="flex items-center space-x-3">
                  <span className="w-2.5 h-2.5 rounded-full bg-emerald-400 animate-ping" />
                  <div>
                    <p className="text-xs text-emerald-400 font-medium">연결 활성화됨</p>
                    <p className="text-sm font-mono font-bold text-white">{connectedPeerId}</p>
                  </div>
                </div>
                <button
                  onClick={disconnectPeer}
                  className="px-3 py-1.5 bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 rounded-lg text-xs font-medium border border-rose-500/20 transition"
                >
                  해제
                </button>
              </div>
            )}
          </div>
        </section>

        <section className="md:col-span-7 flex flex-col space-y-6">
          {/* Dropzone */}
          <div
            onDragOver={handleDragOver}
            onDragLeave={handleDragLeave}
            onDrop={handleDrop}
            className={`bg-slate-900/60 border-2 border-dashed rounded-2xl p-8 text-center transition-all duration-200 flex flex-col items-center justify-center cursor-pointer relative group min-h-[200px] ${
              isDragOver
                ? 'border-blue-500 bg-blue-500/10 scale-[1.01]'
                : 'border-slate-700 hover:border-slate-500'
            }`}
          >
            <input
              type="file"
              multiple
              onChange={(e) => {
                if (e.target.files) sendFiles(e.target.files);
                e.target.value = '';
              }}
              className="absolute inset-0 w-full h-full opacity-0 cursor-pointer z-10"
            />
            <div className="w-14 h-14 rounded-full bg-blue-500/10 text-blue-400 flex items-center justify-center mb-3 group-hover:scale-110 transition duration-200">
              <UploadCloud className="w-7 h-7" />
            </div>
            <h3 className="text-sm font-semibold text-slate-200">공유할 파일 드래그 & 드롭</h3>
            <p className="text-xs text-slate-400 mt-1">또는 여기를 클릭하여 파일 선택 (다중 선택 지원)</p>
            <span className="mt-3 px-3 py-1 bg-slate-800 rounded-full text-[11px] text-slate-400 border border-slate-700">
              상대방과 연결이 완료되면 즉시 전송됩니다
            </span>
          </div>

          {/* Transfers Log Panel */}
          <div className="bg-slate-900/80 backdrop-blur border border-slate-800 rounded-2xl p-5 shadow-xl flex-1 flex flex-col">
            <div className="flex justify-between items-center mb-4">
              <h2 className="text-xs font-bold uppercase tracking-wider text-slate-400">전송 내역</h2>
              <span className="text-xs bg-slate-800 text-slate-400 px-2.5 py-0.5 rounded-full font-mono">
                {transfers.length} 개의 항목
              </span>
            </div>

            <div className="flex-1 overflow-y-auto space-y-3 max-h-[360px] pr-1">
              {transfers.length === 0 ? (
                <div className="h-40 flex flex-col items-center justify-center text-slate-500 space-y-2">
                  <File className="w-8 h-8 opacity-40" />
                  <p className="text-xs">아직 전송되거나 수신된 파일이 없습니다.</p>
                </div>
              ) : (
                transfers.map((item) => (
                  <div key={item.id} className="p-3 bg-slate-950/60 rounded-xl border border-slate-800 space-y-2">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center space-x-3 overflow-hidden">
                        <div className="w-8 h-8 rounded-lg bg-slate-800 flex items-center justify-center shrink-0">
                          {item.type === 'outgoing' ? (
                            <UploadCloud className="w-4 h-4 text-blue-400" />
                          ) : (
                            <Download className="w-4 h-4 text-emerald-400" />
                          )}
                        </div>
                        <div className="truncate">
                          <p className="text-xs font-semibold text-slate-200 truncate">{item.name}</p>
                          <p className="text-[11px] text-slate-500">{formatBytes(item.size)}</p>
                        </div>
                      </div>

                      <div className="shrink-0 text-xs">
                        {item.completed ? (
                          item.downloadUrl ? (
                            <a
                              href={item.downloadUrl}
                              download={item.name}
                              className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg text-xs font-medium flex items-center space-x-1 shadow transition"
                            >
                              <Download className="w-3.5 h-3.5" />
                              <span>저장</span>
                            </a>
                          ) : (
                            <span className="text-emerald-400 font-medium flex items-center space-x-1">
                              <Check className="w-3.5 h-3.5" />
                              <span>완료</span>
                            </span>
                          )
                        ) : (
                          <span className="font-mono text-slate-400">{item.progress}%</span>
                        )}
                      </div>
                    </div>

                    {/* Progress Bar */}
                    <div className="w-full bg-slate-800 h-1.5 rounded-full overflow-hidden">
                      <div
                        className={`h-full transition-all duration-150 ${
                          item.completed ? 'bg-emerald-500' : 'bg-blue-500'
                        }`}
                        style={{ width: `${item.progress}%` }}
                      />
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </section>
      </main>

      {showQrModal && (
        <div className="fixed inset-0 bg-slate-950/80 backdrop-blur-md z-50 flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-slate-800 max-w-sm w-full rounded-2xl p-6 text-center space-y-4 shadow-2xl">
            <div className="flex justify-between items-center border-b border-slate-800 pb-3">
              <h3 className="font-bold text-slate-200 text-sm">내 연결 QR 코드</h3>
              <button
                onClick={() => setShowQrModal(false)}
                className="text-slate-400 hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <p className="text-xs text-slate-400">
              상대방 스마트폰 카메라로 아래 QR 코드를 스캔하세요.
            </p>

            <div className="bg-white p-4 rounded-xl inline-block shadow-inner my-2">
              <QRCodeSVG value={getShareUrl()} size={180} />
            </div>

            <div className="p-3 bg-slate-950 rounded-xl border border-slate-800 font-mono text-center">
              <span className="text-[10px] text-slate-500 uppercase block">내 접속 키</span>
              <span className="text-base font-bold text-blue-400">{myId}</span>
            </div>

            <button
              onClick={() => setShowQrModal(false)}
              className="w-full py-2.5 bg-slate-800 hover:bg-slate-700 text-slate-200 font-medium rounded-xl text-xs transition"
            >
              닫기
            </button>
          </div>
        </div>
      )}

      {showScannerModal && (
        <QrScannerModal
          onClose={() => setShowScannerModal(false)}
          onScanSuccess={(decodedText) => {
            setShowScannerModal(false);
            let target = decodedText;
            if (decodedText.includes('#')) {
              target = decodedText.split('#')[1];
            }
            setTargetIdInput(target);
            connectToPeer(target);
          }}
        />
      )}

      <div className="fixed bottom-5 right-5 space-y-2 z-50 max-w-sm w-full pointer-events-none px-4">
        {toasts.map((toast) => (
          <div
            key={toast.id}
            className={`pointer-events-auto flex items-center space-x-3 px-4 py-3 rounded-xl shadow-2xl border text-xs font-medium backdrop-blur transition-all duration-300 ${
              toast.type === 'error'
                ? 'bg-rose-950/90 border-rose-500/30 text-rose-200'
                : toast.type === 'success'
                ? 'bg-emerald-950/90 border-emerald-500/30 text-emerald-200'
                : 'bg-slate-900/90 border-slate-700 text-slate-100'
            }`}
          >
            {toast.type === 'error' ? (
              <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
            ) : toast.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            ) : (
              <Info className="w-4 h-4 text-blue-400 shrink-0" />
            )}
            <span className="flex-1">{toast.message}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function QrScannerModal({
  onClose,
  onScanSuccess,
}: {
  onClose: () => void;
  onScanSuccess: (text: string) => void;
}) {
  const scannerRef = useRef<Html5Qrcode | null>(null);

  useEffect(() => {
    const html5QrCode = new Html5Qrcode('reader-element');
    scannerRef.current = html5QrCode;

    html5QrCode
      .start(
        { facingMode: 'environment' },
        { fps: 10, qrbox: { width: 200, height: 200 } },
        (decodedText) => {
          onScanSuccess(decodedText);
        },
        () => {
          // ignore scan frame errors
        }
      )
      .catch((err) => {
        console.error('Camera permissions error:', err);
      });

    return () => {
      if (scannerRef.current && scannerRef.current.isScanning) {
        scannerRef.current.stop().catch((e) => console.error(e));
      }
    };
  }, [onScanSuccess]);

  return (
    <div className="fixed inset-0 bg-slate-950/80 backdrop-blur-md z-50 flex items-center justify-center p-4">
      <div className="bg-slate-900 border border-slate-800 max-w-md w-full rounded-2xl p-6 text-center space-y-4 shadow-2xl">
        <div className="flex justify-between items-center border-b border-slate-800 pb-3">
          <h3 className="font-bold text-slate-200 text-sm">QR 코드 스캔</h3>
          <button onClick={onClose} className="text-slate-400 hover:text-white">
            <X className="w-5 h-5" />
          </button>
        </div>

        <p className="text-xs text-slate-400">
          상대방 화면의 QR 코드를 카메라 중앙 영역에 맞춰주세요.
        </p>

        <div className="overflow-hidden rounded-xl border border-slate-800 bg-slate-950 min-h-[240px] flex items-center justify-center">
          <div id="reader-element" className="w-full"></div>
        </div>

        <button
          onClick={onClose}
          className="w-full py-2.5 bg-slate-800 hover:bg-slate-700 text-slate-200 font-medium rounded-xl text-xs transition"
        >
          취소
        </button>
      </div>
    </div>
  );
}