import { useEffect, useRef, useState } from "react";
import axios from "axios";

interface DemoDevice {
  id: number | string;
  name: string;
  device_code: string;
  protocol?: string;
  status?: string;
}

interface DemoSimulationModalProps {
  isOpen: boolean;
  onClose: () => void;
  onTelemetrySent?: () => void;
}

type ScenarioId = "smoke" | "temperature" | "water_leak" | "battery_low";

interface ScenarioConfig {
  id: ScenarioId;
  label: string;
  metricKey: string;
  unit: string;
  sequence: number[];
  spikeValue: number;
  warningThreshold: number;
  criticalThreshold: number;
  commandName: string;
}

const SCENARIOS: Record<ScenarioId, ScenarioConfig> = {
  smoke: {
    id: "smoke",
    label: "Smoke Sensor",
    metricKey: "smoke",
    unit: "ppm",
    sequence: [15, 28, 55, 74, 88, 96],
    spikeValue: 95,
    warningThreshold: 50,
    criticalThreshold: 80,
    commandName: "SOUND_SIREN",
  },
  temperature: {
    id: "temperature",
    label: "Server Room Temp",
    metricKey: "temp_c",
    unit: "°C",
    sequence: [24, 31, 42, 56, 68, 76],
    spikeValue: 78,
    warningThreshold: 45,
    criticalThreshold: 65,
    commandName: "TRIGGER_COOLING",
  },
  water_leak: {
    id: "water_leak",
    label: "Water Leak Flow",
    metricKey: "flow_rate",
    unit: "L/min",
    sequence: [0, 2, 14, 28, 46, 60],
    spikeValue: 65,
    warningThreshold: 15,
    criticalThreshold: 40,
    commandName: "CLOSE_VALVE",
  },
  battery_low: {
    id: "battery_low",
    label: "Battery Drain",
    metricKey: "battery",
    unit: "%",
    sequence: [96, 78, 52, 31, 18, 9],
    spikeValue: 5,
    warningThreshold: 35,
    criticalThreshold: 20,
    commandName: "LOW_POWER_MODE",
  },
};

const isLocalHost =
  typeof window !== "undefined" &&
  (window.location.hostname === "localhost" ||
    window.location.hostname === "127.0.0.1");

const RAW_DEMO_BASE =
  import.meta.env.VITE_DEMO_API_URL ||
  (isLocalHost
    ? "http://127.0.0.1:8000"
    : import.meta.env.VITE_API_URL || "https://unifed-smart-campus.onrender.com");

// Strip trailing slashes, then a trailing "/api", so paths never become /api/api/...
const API_BASE = RAW_DEMO_BASE.replace(/\/+$/, "").replace(/\/api\/?$/, "");

function getAuthHeaders(): Record<string, string> {
  const token =
    localStorage.getItem("access_token") ||
    localStorage.getItem("access") ||
    localStorage.getItem("token") ||
    "";
  return token ? { Authorization: `Bearer ${token}` } : {};
}

export default function DemoSimulationModal({
  isOpen,
  onClose,
  onTelemetrySent,
}: DemoSimulationModalProps) {
  const [devices, setDevices] = useState<DemoDevice[]>([]);
  const [loadingDevices, setLoadingDevices] = useState(false);
  const [deviceCode, setDeviceCode] = useState("SMOKE-BLK-A-01");
  const [deviceToken, setDeviceToken] = useState("");
  const [scenarioId, setScenarioId] = useState<ScenarioId>("smoke");
  const [intervalMs, setIntervalMs] = useState(2500);
  const [autoCommandOnCritical, setAutoCommandOnCritical] = useState(true);
  const [running, setRunning] = useState(false);
  const [paused, setPaused] = useState(false);
  const [currentValue, setCurrentValue] = useState<number | null>(null);
  const [lastPayloadPreview, setLastPayloadPreview] = useState<string>("");
  const [logs, setLogs] = useState<string[]>([]);

  const timerRef = useRef<number | null>(null);
  const runningRef = useRef(false);
  const pausedRef = useRef(false);
  const stepIndexRef = useRef(0);

  const scenario = SCENARIOS[scenarioId];

  const pushLog = (msg: string) => {
    const ts = new Date().toLocaleTimeString();
    setLogs((prev) => [`[${ts}] ${msg}`, ...prev.slice(0, 119)]);
  };

  const clearTimer = () => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
  };

  const stopSimulation = (reason = "Simulation stopped.") => {
    clearTimer();
    runningRef.current = false;
    pausedRef.current = false;
    stepIndexRef.current = 0;
    setRunning(false);
    setPaused(false);
    pushLog(reason);
  };

  useEffect(() => {
    if (!isOpen) return;
    let active = true;
    setLoadingDevices(true);

    axios
      .get(`${API_BASE}/api/iot/universal/demo/devices/`, {
        headers: getAuthHeaders(),
        timeout: 12000,
      })
      .then((res) => {
        if (!active) return;
        const list: DemoDevice[] = Array.isArray(res.data?.devices) ? res.data.devices : [];
        setDevices(list);
        if (list.length > 0) {
          setDeviceCode((prev) =>
            list.some((d) => d.device_code === prev) ? prev : list[0].device_code
          );
        }
      })
      .catch((err: any) => {
        if (!active) return;
        // Manual device_code input stays available; log why the list failed
        const status = err?.response?.status ?? "no response";
        pushLog(
          `[ERR] Device list (${status}): ${API_BASE}/api/iot/universal/demo/devices/ -> ${err?.message}`
        );
      })
      .finally(() => {
        if (active) setLoadingDevices(false);
      });

    return () => {
      active = false;
    };
  }, [isOpen]);

  useEffect(() => {
    return () => {
      runningRef.current = false;
      clearTimer();
    };
  }, []);

  const getSeverity = (val: number): "NORMAL" | "WARNING" | "CRITICAL" => {
    if (scenario.id === "battery_low") {
      if (val <= scenario.criticalThreshold) return "CRITICAL";
      if (val <= scenario.warningThreshold) return "WARNING";
      return "NORMAL";
    }
    if (val >= scenario.criticalThreshold) return "CRITICAL";
    if (val >= scenario.warningThreshold) return "WARNING";
    return "NORMAL";
  };

  const sendTelemetry = async (value: number, stepIdx: number) => {
    const severity = getSeverity(value);
    const isCritical = severity === "CRITICAL";

    const payload: Record<string, unknown> = {
      device_code: deviceCode.trim(),
      [scenario.metricKey]: value,
      battery: scenario.id === "battery_low" ? value : Math.max(65, 98 - stepIdx * 2),
      siren_on: scenario.id === "smoke" && isCritical ? 1 : 0,
      trigger_siren: autoCommandOnCritical && isCritical,
      source: "demo_ui",
    };

    const trimmedToken = deviceToken.trim();
    if (trimmedToken) {
      payload.token = trimmedToken;
    }

    setLastPayloadPreview(
      JSON.stringify(
        {
          ...payload,
          token: trimmedToken ? "***" : undefined,
        },
        null,
        2
      )
    );

    try {
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
        ...getAuthHeaders(),
      };
      if (trimmedToken) {
        headers["X-Device-Token"] = trimmedToken;
      }

      const res = await axios.post(
        `${API_BASE}/api/iot/universal/demo/telemetry/`,
        payload,
        { headers, timeout: 12000 }
      );

      setCurrentValue(value);
      const cmdStatus = res.data?.command?.status;
      pushLog(
        `[${res.status}] ${deviceCode} ${scenario.metricKey}=${value} ${scenario.unit} (${severity})` +
          (cmdStatus ? ` | cmd=${cmdStatus}` : "")
      );
      onTelemetrySent?.();
    } catch (err: any) {
      const status = err?.response?.status ?? "no response";
      const detail =
        err?.response?.data?.detail ||
        err?.response?.data?.error ||
        err?.message ||
        "Telemetry request failed";
      pushLog(`[ERR ${status}] ${deviceCode} -> ${detail}`);
    }
  };

  const startSimulation = async () => {
    if (!deviceCode.trim()) {
      pushLog("[ERR] Please select or enter a device_code first.");
      return;
    }
    if (runningRef.current) return;

    clearTimer();
    runningRef.current = true;
    pausedRef.current = false;
    stepIndexRef.current = 0;

    setRunning(true);
    setPaused(false);
    setLogs([]);

    pushLog(`Started ${scenario.label} simulation for ${deviceCode}...`);
    await sendTelemetry(scenario.sequence[0], 0);

    // Stop or Close may have been clicked while the first request was in flight
    if (!runningRef.current) return;
    stepIndexRef.current = 1;
    clearTimer();

    timerRef.current = window.setInterval(async () => {
      if (!runningRef.current || pausedRef.current) return;

      const idx = stepIndexRef.current;
      if (idx >= scenario.sequence.length) {
        stopSimulation("Completed NORMAL -> WARNING -> CRITICAL sequence.");
        return;
      }

      stepIndexRef.current = idx + 1;
      await sendTelemetry(scenario.sequence[idx], idx);
    }, Math.max(800, intervalMs));
  };

  const togglePause = () => {
    if (!runningRef.current) return;
    const nextPaused = !pausedRef.current;
    pausedRef.current = nextPaused;
    setPaused(nextPaused);
    pushLog(nextPaused ? "Simulation paused." : "Simulation resumed.");
  };

  const sendSpike = async () => {
    if (!deviceCode.trim()) return;
    pushLog(
      `Sending critical spike (${scenario.metricKey}=${scenario.spikeValue} ${scenario.unit})...`
    );
    await sendTelemetry(scenario.spikeValue, 5);
  };

  if (!isOpen) return null;

  const activeSeverity = currentValue === null ? null : getSeverity(currentValue);
  const statusStyles =
    activeSeverity === "CRITICAL"
      ? "border-red-700 bg-red-950/80 text-red-300"
      : activeSeverity === "WARNING"
      ? "border-amber-700 bg-amber-950/80 text-amber-300"
      : activeSeverity === "NORMAL"
      ? "border-emerald-700 bg-emerald-950/80 text-emerald-300"
      : "border-slate-700 bg-slate-800/80 text-slate-300";

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-xs">
      <div className="max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-slate-700 bg-slate-900 p-6 text-slate-100 shadow-2xl">
        <div className="mb-4 flex items-start justify-between gap-4 border-b border-slate-800 pb-3">
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-lg font-bold text-amber-400">Universal IoT Live Demo</h2>
              <span className="rounded-full border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 text-[11px] font-semibold text-amber-300">
                SIMULATED
              </span>
            </div>
            <p className="mt-0.5 text-xs text-slate-400">
              Sends telemetry through the backend pipeline to trigger alerts & commands
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              stopSimulation("Modal closed.");
              onClose();
            }}
            className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-300 hover:bg-slate-800"
          >
            Close
          </button>
        </div>

        <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs text-slate-400">
              Device Code {loadingDevices ? "(loading...)" : ""}
            </label>
            {devices.length > 0 ? (
              <select
                value={deviceCode}
                onChange={(e) => setDeviceCode(e.target.value)}
                disabled={running}
                className="w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-slate-100 focus:border-amber-400 focus:outline-none"
              >
                {devices.map((d) => (
                  <option key={d.id} value={d.device_code}>
                    {d.device_code} — {d.name}
                  </option>
                ))}
              </select>
            ) : (
              <input
                type="text"
                value={deviceCode}
                onChange={(e) => setDeviceCode(e.target.value)}
                disabled={running}
                placeholder="SMOKE-BLK-A-01"
                className="w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-slate-100 focus:border-amber-400 focus:outline-none"
              />
            )}
          </div>

          <div>
            <label className="mb-1 block text-xs text-slate-400">Scenario Preset</label>
            <select
              value={scenarioId}
              onChange={(e) => setScenarioId(e.target.value as ScenarioId)}
              disabled={running}
              className="w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-slate-100 focus:border-amber-400 focus:outline-none"
            >
              {Object.values(SCENARIOS).map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label} ({s.metricKey})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="mb-1 block text-xs text-slate-400">
              Device Token (optional fallback from DB)
            </label>
            <input
              type="password"
              value={deviceToken}
              onChange={(e) => setDeviceToken(e.target.value)}
              disabled={running}
              placeholder="Paste device_token if required"
              className="w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-slate-100 focus:border-amber-400 focus:outline-none"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs text-slate-400">Step Interval (ms)</label>
            <input
              type="number"
              min={800}
              step={500}
              value={intervalMs}
              onChange={(e) => setIntervalMs(Math.max(800, Number(e.target.value) || 2500))}
              disabled={running}
              className="w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-slate-100 focus:border-amber-400 focus:outline-none"
            />
          </div>
        </div>

        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-950/60 px-4 py-2.5">
          <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-300">
            <input
              type="checkbox"
              checked={autoCommandOnCritical}
              onChange={(e) => setAutoCommandOnCritical(e.target.checked)}
              disabled={running}
              className="rounded border-slate-600 bg-slate-800"
            />
            Auto-dispatch <span className="font-mono text-amber-300">{scenario.commandName}</span> on CRITICAL
          </label>
          <span className="text-[11px] text-slate-400">
            Seq: {scenario.sequence.join(" → ")} {scenario.unit}
          </span>
        </div>

        <div className={`mb-4 flex items-center justify-between rounded-xl border px-4 py-3 text-sm ${statusStyles}`}>
          <div>
            <div className="text-xs opacity-80">Latest Telemetry Reading</div>
            <div className="font-mono text-lg font-bold">
              {currentValue === null ? "— " : `${currentValue} `}
              <span className="text-xs font-normal">{scenario.unit}</span>
            </div>
          </div>
          <span className="rounded-md border border-current/30 px-2.5 py-1 text-xs font-bold">
            {activeSeverity ?? "IDLE"}
          </span>
        </div>

        <div className="mb-4 flex flex-wrap gap-2">
          {!running ? (
            <button
              type="button"
              onClick={startSimulation}
              className="flex-1 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-500"
            >
              Start Demo Sequence
            </button>
          ) : (
            <>
              <button
                type="button"
                onClick={togglePause}
                className="flex-1 rounded-lg bg-sky-600 px-4 py-2 text-sm font-semibold text-white hover:bg-sky-500"
              >
                {paused ? "Resume" : "Pause"}
              </button>
              <button
                type="button"
                onClick={() => stopSimulation("Stopped by user.")}
                className="flex-1 rounded-lg bg-red-600 px-4 py-2 text-sm font-semibold text-white hover:bg-red-500"
              >
                Stop
              </button>
            </>
          )}

          <button
            type="button"
            onClick={sendSpike}
            className="rounded-lg bg-amber-500 px-4 py-2 text-sm font-semibold text-slate-950 hover:bg-amber-400"
          >
            Trigger Spike ({scenario.spikeValue} {scenario.unit})
          </button>
        </div>

        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          <div>
            <div className="mb-1 text-xs text-slate-400">Live Telemetry Logs</div>
            <div className="h-44 overflow-y-auto rounded-xl border border-slate-800 bg-black/60 p-3 font-mono text-xs text-slate-200">
              {logs.length === 0 ? (
                <div className="text-slate-500">Logs will appear here...</div>
              ) : (
                logs.map((line, i) => (
                  <div key={i} className="mb-1 leading-relaxed">
                    {line}
                  </div>
                ))
              )}
            </div>
          </div>

          <div>
            <div className="mb-1 text-xs text-slate-400">Last Payload Sent</div>
            <pre className="h-44 overflow-auto rounded-xl border border-slate-800 bg-black/60 p-3 font-mono text-xs text-emerald-300">
              {lastPayloadPreview || "{\n  \"status\": \"waiting\"\n}"}
            </pre>
          </div>
        </div>
      </div>
    </div>
  );
}