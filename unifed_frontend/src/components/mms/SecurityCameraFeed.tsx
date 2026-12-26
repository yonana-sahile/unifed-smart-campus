import { useState, FormEvent } from "react";
import { Camera, ShieldCheck, Wifi, AlertCircle } from "lucide-react";

const API = import.meta.env.VITE_API_BASE_URL || "http://127.0.0.1:8000/api";

const getAuthHeaders = (): Record<string, string> => {
  const token =
    localStorage.getItem("access_token") ||
    localStorage.getItem("access") ||
    localStorage.getItem("token");
  return token ? { Authorization: `Bearer ${token}` } : {};
};

export function SecurityCameraFeed() {
  const [ip, setIp] = useState("192.168.3.1");
  const [username, setUsername] = useState("admin");
  const [password, setPassword] = useState("");
  const [deviceId, setDeviceId] = useState<string | number | null>(null);
  const [streamUrl, setStreamUrl] = useState("");
  const [streamError, setStreamError] = useState("");
  const [loading, setLoading] = useState(false);

  const handleConnect = async (e: FormEvent) => {
    e.preventDefault();
    setStreamError("");
    setLoading(true);
    try {
      const res = await fetch(`${API}/iot/devices/connect_camera/`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getAuthHeaders() },
        body: JSON.stringify({ ipAddress: ip, username, password }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || data.detail || "Connection failed");

      setPassword("");
      setDeviceId(data.deviceId);

      // ✅ BUILD THE REAL-TIME MJPEG STREAM URL
      const token = localStorage.getItem("access_token") || localStorage.getItem("access");
      setStreamUrl(`${API}/iot/devices/${data.deviceId}/video_stream/?token=${token}`);

    } catch (err: any) {
      setStreamError(err.message);
    } finally {
      setLoading(false);
    }
  };

  // If connected, show the LIVE VIDEO STREAM
  if (deviceId !== null) {
    return (
      <div className="bg-slate-900 rounded-2xl overflow-hidden border border-slate-700 shadow-xl">
        <div className="p-3 bg-slate-800 flex items-center justify-between border-b border-slate-700">
          <div className="flex items-center space-x-2">
            <div className="w-2 h-2 rounded-full bg-red-500 animate-pulse" />
            <span className="text-xs font-mono font-bold text-red-400">LIVE STREAM</span>
          </div>
          <span className="text-xs font-mono text-slate-400">{ip}</span>
        </div>

        <div className="relative aspect-video bg-black flex items-center justify-center">
          {streamUrl ? (
            <img
              src={streamUrl}
              alt="Security camera live stream"
              className="w-full h-full object-cover"
              onError={() => setStreamError("Stream lost. Check camera connection or credentials.")}
            />
          ) : streamError ? (
            <div className="text-center text-red-400 p-4">
              <AlertCircle className="w-8 h-8 mx-auto mb-2" />
              <p className="text-xs">{streamError}</p>
            </div>
          ) : (
            <span className="text-xs text-slate-500 animate-pulse">Connecting to live stream…</span>
          )}

          {streamUrl && !streamError && (
            <div className="absolute top-3 left-3 bg-red-600/90 px-2 py-0.5 rounded text-[10px] font-mono font-bold text-white flex items-center gap-1">
              <span className="w-1.5 h-1.5 rounded-full bg-white animate-pulse" /> LIVE
            </div>
          )}
        </div>

        <div className="p-4 bg-slate-800 flex justify-between items-center">
          <span className="text-[10px] text-slate-400 font-mono">MJPEG Stream Active • 25 FPS</span>
          <button
            onClick={() => {
              setDeviceId(null);
              setStreamUrl("");
              setStreamError("");
            }}
            className="px-4 py-2 bg-red-600 hover:bg-red-500 text-white text-xs font-bold rounded-lg transition"
          >
            Disconnect
          </button>
        </div>
      </div>
    );
  }

  // If not connected, show the Login Form
  return (
    <div className="bg-white dark:bg-slate-900 p-8 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm max-w-md mx-auto mt-10">
      <div className="text-center mb-6">
        <Camera className="w-12 h-12 text-primary mx-auto mb-2" />
        <h2 className="text-lg font-bold text-slate-900 dark:text-white">Connect Dahua Camera</h2>
        <p className="text-xs text-slate-500">Enter the camera credentials to access the live RTSP/MJPEG feed.</p>
      </div>

      <form onSubmit={handleConnect} className="space-y-4">
        {streamError && (
          <div className="p-3 bg-red-50 text-red-700 text-xs rounded-lg border border-red-200 flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            {streamError}
          </div>
        )}

        <div>
          <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">Camera IP</label>
          <div className="relative">
            <Wifi className="absolute left-3 top-2.5 w-4 h-4 text-slate-400" />
            <input
              type="text"
              value={ip}
              onChange={(e) => setIp(e.target.value)}
              className="w-full pl-9 pr-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono text-slate-900 dark:text-white"
              required
            />
          </div>
        </div>

        <div>
          <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">Username</label>
          <div className="relative">
            <ShieldCheck className="absolute left-3 top-2.5 w-4 h-4 text-slate-400" />
            <input
              type="text"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              className="w-full pl-9 pr-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white"
              required
            />
          </div>
        </div>

        <div>
          <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">Password</label>
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="off"
            className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white"
            required
          />
        </div>

        <button
          type="submit"
          disabled={loading}
          className="w-full py-2.5 bg-primary hover:bg-primary-dark disabled:opacity-60 text-white text-xs font-bold rounded-xl transition shadow-sm flex items-center justify-center gap-2"
        >
          {loading ? (
            <>Connecting…</>
          ) : (
            <>
              <Camera className="w-4 h-4" />
              Connect & View Live Stream
            </>
          )}
        </button>
      </form>
    </div>
  );
}
