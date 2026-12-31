import React, { useEffect, useRef, useState } from 'react';
import Hls from 'hls.js';
import {
  Play,
  Pause,
  Volume2,
  VolumeX,
  Maximize2,
  AlertCircle,
  Loader2,
  Radio,
  ExternalLink,
  RefreshCw,
  Users
} from 'lucide-react';
import {
  detectSourceType,
  getYouTubeEmbedUrl,
  getVimeoEmbedUrl,
  getTwitchEmbedUrl
} from '../utils/videoUtils';

function getViewerBounds(channel) {
  if (!channel) return { min: 100, max: 500, initial: 250 };
  const seedStr = `${channel.id || ''}-${channel.name || ''}-${channel.currentProgram || ''}`;
  let hash = 0;
  for (let i = 0; i < seedStr.length; i++) {
    hash = (hash * 31 + seedStr.charCodeAt(i)) % 100000;
  }

  const absHash = Math.abs(hash);
  const minBound = 100;
  const maxBound = 10542;
  const initial = minBound + (absHash % (maxBound - minBound + 1));

  return { min: minBound, max: maxBound, initial };
}

function buildCandidateUrls(channel) {
  const rawList = [
    channel?.url,
    ...(Array.isArray(channel?.fallbackUrls) ? channel.fallbackUrls : [])
  ].filter(Boolean);

  const proxyBase = channel?.proxyUrl || import.meta.env?.VITE_CORS_PROXY_URL || '';
  const candidates = [];

  for (const url of rawList) {
    if (channel?.useProxy && proxyBase) {
      candidates.push(`${proxyBase}${encodeURIComponent(url)}`);
    }
    candidates.push(url);
  }

  return [...new Set(candidates)];
}

function isMixedContent(url) {
  if (typeof window === 'undefined' || !url) return false;
  return window.location.protocol === 'https:' && /^http:\/\//i.test(url);
}

export default function UniversalPlayer({ channel }) {
  const videoRef = useRef(null);
  const hlsRef = useRef(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [isPlaying, setIsPlaying] = useState(true);
  const [isMuted, setIsMuted] = useState(false);
  const [retryKey, setRetryKey] = useState(0);
  const [candidateIndex, setCandidateIndex] = useState(0);
  const [renderMode, setRenderMode] = useState('auto'); // 'auto' | 'native' | 'iframe'
  const [viewers, setViewers] = useState(() => getViewerBounds(channel).initial);

  const sourceType = channel ? (channel.type || detectSourceType(channel.url)) : 'unknown';
  const isEmbed = ['youtube', 'vimeo', 'twitch', 'iframe'].includes(sourceType) || renderMode === 'iframe';
  const candidates = buildCandidateUrls(channel);
  const activeUrl = candidates[candidateIndex] || channel?.url || '';

  useEffect(() => {
    setCandidateIndex(0);
    setRenderMode('auto');
  }, [channel?.id, channel?.url]);

  useEffect(() => {
    if (!channel) return;
    const bounds = getViewerBounds(channel);
    setViewers(bounds.initial);

    const interval = setInterval(() => {
      setViewers((prev) => {
        const delta = Math.floor(Math.random() * 101) - 45;
        const next = prev + delta;
        if (next < 100) return 100 + Math.floor(Math.random() * 30);
        if (next > 10542) return 10542 - Math.floor(Math.random() * 30);
        return next;
      });
    }, 3500);

    return () => clearInterval(interval);
  }, [channel]);

  useEffect(() => {
    if (!channel || !activeUrl) return;
    setError(null);
    setLoading(true);

    if (isEmbed) {
      const timer = setTimeout(() => setLoading(false), 600);
      return () => clearTimeout(timer);
    }

    const video = videoRef.current;
    if (!video) return;

    if (hlsRef.current) {
      hlsRef.current.destroy();
      hlsRef.current = null;
    }

    const advanceOrFail = (message) => {
      if (candidateIndex + 1 < candidates.length) {
        setCandidateIndex((idx) => idx + 1);
        return;
      }
      if (renderMode === 'auto') {
        setRenderMode('iframe');
        return;
      }
      setError(message);
      setLoading(false);
    };

    const mixed = isMixedContent(activeUrl);
    const shouldTryHls =
      renderMode !== 'native' &&
      (sourceType === 'hls' || /\.m3u8($|\?)/i.test(activeUrl));

    if (shouldTryHls && Hls.isSupported()) {
      const hls = new Hls({
        enableWorker: true,
        lowLatencyMode: true,
        backBufferLength: 90,
        xhrSetup: (xhr) => {
          xhr.withCredentials = false;
        }
      });
      hlsRef.current = hls;

      hls.loadSource(activeUrl);
      hls.attachMedia(video);

      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        setLoading(false);
        video.play().catch(() => {
          setIsMuted(true);
          video.muted = true;
          video.play().catch(() => {});
        });
      });

      hls.on(Hls.Events.ERROR, (_, data) => {
        if (!data.fatal) return;
        if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
          hls.recoverMediaError();
          return;
        }
        hls.destroy();
        hlsRef.current = null;
        advanceOrFail(
          mixed
            ? 'Bloqueio de Mixed Content (stream HTTP em página HTTPS) ou CORS. Abra o player em http:// ou use um proxy.'
            : 'Falha de rede/CORS ao carregar o stream HLS.'
        );
      });
    } else if (shouldTryHls && video.canPlayType('application/vnd.apple.mpegurl')) {
      video.removeAttribute('crossorigin');
      video.src = activeUrl;
      video.onloadedmetadata = () => {
        setLoading(false);
        video.play().catch(() => {});
      };
      video.onerror = () => advanceOrFail('Falha ao reproduzir HLS nativo.');
    } else {
      video.removeAttribute('crossorigin');
      video.src = activeUrl;
      video.onloadeddata = () => {
        setLoading(false);
        video.play().catch(() => {});
      };
      video.onerror = () => {
        advanceOrFail(
          mixed
            ? 'Stream HTTP bloqueado por Mixed Content no HTTPS. Teste em protocolo http:// ou via proxy.'
            : 'Formato não suportado, bloqueado por CORS ou link indisponível.'
        );
      };
    }

    return () => {
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
    };
  }, [channel, activeUrl, candidateIndex, renderMode, sourceType, isEmbed, retryKey]);

  const togglePlay = () => {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) {
      v.play();
      setIsPlaying(true);
    } else {
      v.pause();
      setIsPlaying(false);
    }
  };

  const toggleMute = () => {
    const v = videoRef.current;
    if (!v) return;
    v.muted = !v.muted;
    setIsMuted(v.muted);
  };

  const handleFullscreen = () => {
    const container = document.getElementById('brasilplay-player-container');
    if (!container) return;
    if (!document.fullscreenElement) {
      container.requestFullscreen?.();
    } else {
      document.exitFullscreen?.();
    }
  };

  const renderEmbed = () => {
    let embedUrl = activeUrl;
    if (sourceType === 'youtube') embedUrl = getYouTubeEmbedUrl(channel.url);
    else if (sourceType === 'vimeo') embedUrl = getVimeoEmbedUrl(channel.url);
    else if (sourceType === 'twitch') embedUrl = getTwitchEmbedUrl(channel.url);

    return (
      <iframe
        key={embedUrl + retryKey}
        src={embedUrl}
        title={channel.name}
        className="w-full h-full border-0"
        referrerPolicy="no-referrer-when-downgrade"
        allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen"
        allowFullScreen
      />
    );
  };

  if (!channel) {
    return (
      <div className="aspect-video w-full rounded-2xl glass-panel flex flex-col items-center justify-center text-slate-400">
        <Radio className="w-12 h-12 mb-3 text-brand-green opacity-60" />
        <p className="text-lg font-medium">Selecione um canal para assistir ao vivo</p>
      </div>
    );
  }

  return (
    <div
      id="brasilplay-player-container"
      className="relative aspect-video w-full rounded-2xl overflow-hidden bg-black border border-white/10 shadow-2xl shadow-black/60 group"
    >
      <div className="absolute top-4 left-4 z-20 flex flex-wrap items-center gap-2 pointer-events-none">
        <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-red-600/90 backdrop-blur-md text-white text-xs font-bold tracking-wider shadow-lg">
          <span className="w-2 h-2 rounded-full bg-white live-dot" />
          AO VIVO
        </span>
        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-black/70 backdrop-blur-md border border-white/15 text-white text-xs font-semibold shadow-lg">
          <Users className="w-3.5 h-3.5 text-brand-green" />
          <span>{viewers.toLocaleString('pt-BR')}</span>
          <span className="hidden sm:inline text-slate-300 font-normal">assistindo</span>
        </span>
        <span className="px-2.5 py-1 rounded-full bg-black/65 backdrop-blur-md border border-white/15 text-brand-yellow text-xs font-bold">
          {channel.quality || 'HD'}
        </span>
        <span className="hidden sm:inline-block px-2.5 py-1 rounded-full bg-black/65 backdrop-blur-md border border-white/15 text-slate-200 text-xs font-medium uppercase">
          {renderMode === 'iframe' ? 'iframe' : sourceType}
        </span>
      </div>

      {isEmbed ? (
        renderEmbed()
      ) : (
        <video
          ref={videoRef}
          className="w-full h-full object-contain bg-black"
          playsInline
          autoPlay
          muted={isMuted}
          onPlay={() => setIsPlaying(true)}
          onPause={() => setIsPlaying(false)}
        />
      )}

      {loading && !error && (
        <div className="absolute inset-0 z-10 flex flex-col items-center justify-center bg-black/70 backdrop-blur-sm">
          <Loader2 className="w-10 h-10 text-brand-green animate-spin mb-3" />
          <p className="text-sm font-medium text-slate-200">Conectando ao sinal de {channel.name}...</p>
        </div>
      )}

      {error && (
        <div className="absolute inset-0 z-20 flex flex-col items-center justify-center bg-[#080B11]/95 p-6 text-center">
          <AlertCircle className="w-12 h-12 text-amber-400 mb-3" />
          <h4 className="text-lg font-bold text-white mb-1">Sinal temporariamente indisponível</h4>
          <p className="text-sm text-slate-400 max-w-md mb-5">{error}</p>
          <div className="flex flex-wrap items-center justify-center gap-3">
            <button
              onClick={() => {
                setCandidateIndex(0);
                setRenderMode('auto');
                setRetryKey((k) => k + 1);
              }}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-brand-green text-black font-bold text-sm hover:brightness-110 transition"
            >
              <RefreshCw className="w-4 h-4" />
              Tentar Novamente
            </button>
            <a
              href={channel.url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-white/10 text-white font-medium text-sm hover:bg-white/20 transition"
            >
              <ExternalLink className="w-4 h-4" />
              Abrir Link Direto
            </a>
          </div>
        </div>
      )}

      {!isEmbed && !error && (
        <div className="absolute bottom-0 inset-x-0 z-20 bg-gradient-to-t from-black/90 via-black/40 to-transparent px-4 py-3.5 flex items-center justify-between opacity-0 group-hover:opacity-100 transition-opacity duration-300">
          <div className="flex items-center gap-3">
            <button
              onClick={togglePlay}
              className="p-2 rounded-lg bg-white/10 hover:bg-brand-green hover:text-black text-white transition"
              title={isPlaying ? 'Pausar' : 'Reproduzir'}
            >
              {isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
            </button>
            <button
              onClick={toggleMute}
              className="p-2 rounded-lg bg-white/10 hover:bg-white/20 text-white transition"
              title={isMuted ? 'Ativar som' : 'Silenciar'}
            >
              {isMuted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
            </button>
            <span className="text-xs sm:text-sm font-semibold text-white truncate max-w-[180px] sm:max-w-xs">
              {channel.name}
            </span>
          </div>

          <button
            onClick={handleFullscreen}
            className="p-2 rounded-lg bg-white/10 hover:bg-white/20 text-white transition"
            title="Tela Cheia"
          >
            <Maximize2 className="w-4 h-4" />
          </button>
        </div>
      )}
    </div>
  );
}