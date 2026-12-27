import { useState, useEffect } from "react";
import {
  User,
  SmartIoTDevice,
  SecurityCameraFeed,
  BiometricAttendanceEvent,
  IoTHardwareAlert
} from "../types";
import { CampusDatabase } from "../services/api";
import { EthiopianFlag, UniversitySeal } from "./UniversityHeader";
import { UniversalHardwarePanel } from "./UniversalHardwarePanel";
import {
  Cpu,
  Video,
  Cctv,
  Fingerprint,
  Radio,
  Activity,
  ShieldCheck,
  ShieldAlert,
  Flame,
  Zap,
  Lock,
  Unlock,
  Bell,
  RefreshCw,
  Search,
  Filter,
  CheckCircle2,
  AlertTriangle,
  Play,
  Maximize2,
  Sliders,
  Power,
  Wifi,
  Eye,
  Camera,
  Server,
  Layers,
  Sparkles,
  Volume2
} from "lucide-react";
import { motion, AnimatePresence } from "motion/react";

interface SmartCampusHardwareHubProps {
  user: User;
}

export function SmartCampusHardwareHub({ user }: SmartCampusHardwareHubProps) {
  const [activeSubTab, setActiveSubTab] = useState<
    "CAMERAS" | "TELEMETRY" | "BIOMETRIC" | "ALERTS" | "SIMULATOR" | "UNIVERSAL"
  >("CAMERAS");

  // ✅ FIXED: Initialize with empty arrays, not Promises
  const [cameras, setCameras] = useState<SecurityCameraFeed[]>([]);
  const [devices, setDevices] = useState<SmartIoTDevice[]>([]);
  const [biometrics, setBiometrics] = useState<BiometricAttendanceEvent[]>([]);
  const [alerts, setAlerts] = useState<IoTHardwareAlert[]>([]);

  const [selectedCampus, setSelectedCampus] = useState<"ALL" | "Tulu Awulia (Main)" | "Masha Campus">("ALL");
  const [searchQuery, setSearchQuery] = useState("");
  const [activeCameraModal, setActiveCameraModal] = useState<SecurityCameraFeed | null>(null);

  // Hardware Simulation State
  const [simulatedDevice, setSimulatedDevice] = useState<string>("");
  const [simMetricValue, setSimMetricValue] = useState<number>(24);
  const [simTriggerAlarm, setSimTriggerAlarm] = useState<boolean>(false);

  // ✅ FIXED: Async loadData to correctly resolve Promises
  const loadData = async () => {
    try {
      const [cams, devs, bios, alrts] = await Promise.all([
        CampusDatabase.getCameraFeeds().catch(() => []),
        CampusDatabase.getIoTDevices().catch(() => []),
        CampusDatabase.getBiometricEvents().catch(() => []),
        CampusDatabase.getHardwareAlerts().catch(() => []),
      ]);

      setCameras(Array.isArray(cams) ? cams : []);
      setDevices(Array.isArray(devs) ? devs : []);
      setBiometrics(Array.isArray(bios) ? bios : []);
      setAlerts(Array.isArray(alrts) ? alrts : []);
    } catch (err) {
      console.error("[HardwareHub] loadData failed:", err);
    }
  };

  useEffect(() => {
    void loadData();

    const handleUpdate = () => void loadData();
    window.addEventListener("uscms_cameras_changed", handleUpdate);
    window.addEventListener("uscms_iot_devices_changed", handleUpdate);
    window.addEventListener("uscms_biometric_changed", handleUpdate);
    window.addEventListener("uscms_hardware_alerts_changed", handleUpdate);

    return () => {
      window.removeEventListener("uscms_cameras_changed", handleUpdate);
      window.removeEventListener("uscms_iot_devices_changed", handleUpdate);
      window.removeEventListener("uscms_biometric_changed", handleUpdate);
      window.removeEventListener("uscms_hardware_alerts_changed", handleUpdate);
    };
  }, []);

  const [refreshing, setRefreshing] = useState(false);
  const handleRefresh = async () => {
    setRefreshing(true);
    await loadData();
    setRefreshing(false);
  };

  // Ensure the simulated device dropdown selects the first device once loaded
  useEffect(() => {
    if (!simulatedDevice && devices.length > 0) {
      setSimulatedDevice(devices[0].id);
    }
  }, [devices, simulatedDevice]);

  // ✅ FIXED: Async handler for relay toggle
  const handleToggleRelay = async (deviceId: string, currentRelay?: SmartIoTDevice["relayState"]) => {
    let nextState: SmartIoTDevice["relayState"] = "UNLOCKED";
    if (currentRelay === "LOCKED") nextState = "UNLOCKED";
    else if (currentRelay === "UNLOCKED") nextState = "LOCKED";
    else if (currentRelay === "SIREN_OFF") nextState = "SIREN_ON";
    else if (currentRelay === "SIREN_ON") nextState = "SIREN_OFF";

    try {
      await CampusDatabase.updateDeviceRelay(deviceId, nextState);
      await loadData();
    } catch (err) {
      console.error("Failed to toggle relay:", err);
    }
  };

  // ✅ FIXED: Async handler for alert acknowledgment
  const handleAcknowledgeAlert = async (alertId: string) => {
    try {
      await CampusDatabase.acknowledgeHardwareAlert(alertId, user.fullName);
      await loadData();
    } catch (err) {
      console.error("Failed to acknowledge alert:", err);
    }
  };

  // ✅ FIXED: Async handler for simulated hardware tap
  const handleSimulateHardwareTap = async () => {
    const target = devices.find((d) => d.id === simulatedDevice) || devices[0];
    if (!target) return; // Guard clause if no devices exist yet

    const newEvent: BiometricAttendanceEvent = {
      id: `BIO-SIM-${Date.now()}`,
      deviceId: target.id,
      deviceCode: target.deviceCode,
      userId: user.id,
      userName: user.fullName,
      userRole: user.role,
      method: "FACIAL_RECOGNITION",
      timestamp: new Date().toISOString().replace("T", " ").substring(0, 19),
      direction: "ENTRY",
      gateName: target.roomOrZone,
      matchedScorePercent: 99.8,
      authStatus: "GRANTED"
    };

    try {
      await CampusDatabase.addBiometricEvent(newEvent);
      await loadData();
      alert(`Hardware Sensor Signal Ingested: Access Granted for ${user.fullName} at [${target.name}]!`);
    } catch (err) {
      console.error("Failed to simulate tap:", err);
      alert("Failed to transmit simulated signal.");
    }
  };

  const filteredCameras = cameras.filter((cam) => {
    const matchesCampus = selectedCampus === "ALL" || cam.campus === selectedCampus;
    const matchesSearch =
      cam.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
      cam.deviceCode.toLowerCase().includes(searchQuery.toLowerCase()) ||
      cam.buildingBlock.toLowerCase().includes(searchQuery.toLowerCase());
    return matchesCampus && matchesSearch;
  });

  const filteredDevices = devices.filter((dev) => {
    const matchesCampus = selectedCampus === "ALL" || dev.campus === selectedCampus;
    const matchesSearch =
      dev.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
      dev.deviceCode.toLowerCase().includes(searchQuery.toLowerCase()) ||
      dev.buildingBlock.toLowerCase().includes(searchQuery.toLowerCase());
    return matchesCampus && matchesSearch;
  });

  // Presentation-only helpers
  const onlineCameras = cameras.filter((c) => c.status === "ONLINE").length;
  const showFilters = activeSubTab === "CAMERAS" || activeSubTab === "TELEMETRY";
  const resultCount = activeSubTab === "CAMERAS" ? filteredCameras.length : filteredDevices.length;
  const totalCount = activeSubTab === "CAMERAS" ? cameras.length : devices.length;
  const hasFilters = searchQuery !== "" || selectedCampus !== "ALL";
  const clearFilters = () => {
    setSearchQuery("");
    setSelectedCampus("ALL");
  };
  const statusTone = (status: string) =>
    /OFFLINE|FAULT|ERROR|DOWN/i.test(status)
      ? "text-rose-600 dark:text-rose-400"
      : "text-emerald-600 dark:text-emerald-400";
  const emptyState = (title: string, hint: string, canClear: boolean) => (
    <div className="col-span-full flex flex-col items-center rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-6 py-12 text-center">
      <Search className="w-7 h-7 text-slate-400" />
      <h4 className="mt-3 text-sm font-bold text-slate-900 dark:text-white">{title}</h4>
      <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">{hint}</p>
      {canClear && (
        <button type="button" onClick={clearFilters} className="mt-4 cursor-pointer rounded-lg bg-indigo-600 px-3 py-2 text-xs font-medium text-white hover:bg-indigo-700">
          Clear filters
        </button>
      )}
    </div>
  );
  const unacknowledgedCount = alerts.filter((a) => !a.isAcknowledged).length;

  const subTabs = [
    { id: "CAMERAS", icon: Video, label: "Security Cameras & AI Vision", count: cameras.length },
    { id: "TELEMETRY", icon: Radio, label: "IoT Telemetry & Sensors", count: devices.length },
    { id: "BIOMETRIC", icon: Fingerprint, label: "Biometric Gate Access", count: biometrics.length },
    { id: "ALERTS", icon: Bell, label: "Edge Hardware Alerts", count: unacknowledgedCount },
    { id: "UNIVERSAL", icon: Server, label: "Device Connector", count: null },
    { id: "SIMULATOR", icon: Sliders, label: "Hardware Signal Simulator", count: null },
  ] as const;

  const kpis = [
    {
      tab: "CAMERAS" as const,
      icon: Video,
      label: "LIVE CAMERAS",
      value: `${cameras.filter((c) => c.status === "ONLINE").length}/${cameras.length}`,
      color: "text-emerald-400",
    },
    { tab: "TELEMETRY" as const, icon: Radio, label: "IoT NODES", value: devices.length, color: "text-indigo-400" },
    { tab: "ALERTS" as const, icon: Bell, label: "HARDWARE ALERTS", value: unacknowledgedCount, color: "text-amber-400" },
  ];

  return (
    <div className="min-w-0 space-y-5 pb-24 sm:pb-28">
      {/* Top Banner Header */}
      <div className="relative overflow-hidden rounded-2xl border border-slate-800 bg-slate-900 p-5 sm:p-6 text-white shadow-xl">
        <div className="absolute -right-10 -bottom-10 w-72 h-72 bg-indigo-500/10 rounded-full blur-3xl pointer-events-none" />
        <div className="relative z-10 flex flex-col gap-4 xl:flex-row xl:items-center xl:justify-between">
          <div className="min-w-0">
            <div className="mb-2 flex flex-wrap items-center gap-2">
              <span className="px-2.5 py-0.5 rounded text-[10px] font-bold font-mono tracking-wider bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 flex items-center gap-1.5">
                <span className="w-2 h-2 shrink-0 rounded-full bg-emerald-400 animate-pulse" />
                {onlineCameras}/{cameras.length} CAMERAS ONLINE
              </span>
              <span className="break-all text-xs text-slate-400 font-mono">MQTT Broker: mqtt.mau.edu.et:1883</span>
              <button type="button" onClick={handleRefresh} disabled={refreshing} className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-700 px-2.5 py-1 text-xs text-slate-200 hover:bg-slate-800 disabled:opacity-60">
                <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? "animate-spin" : ""}`} />
                {refreshing ? "Refreshing..." : "Refresh"}
              </button>
            </div>
            <h1 className="flex items-start gap-2.5 text-xl sm:text-2xl font-bold tracking-tight">
              <Cpu className="mt-1 w-6 h-6 shrink-0 text-indigo-400" />
              Unified Smart Campus Hardware & IoT Central Hub
            </h1>
            <p className="mt-1 max-w-2xl text-xs leading-relaxed text-slate-400">
              የስማርት ካምፓስ የሃርድዌር፣ አይኦቲ እና የደህንነት ካሜራዎች ማዕከል · Real-time CCTV streams, biometric facial recognition turnstiles, environmental micro-sensors, and remote actuator triggers.
            </p>
          </div>

          {/* Quick Metrics */}
          <div className="grid w-full grid-cols-3 gap-2 sm:gap-3 xl:w-auto xl:shrink-0">
            {kpis.map((kpi) => (
              <button
                type="button"
                key={kpi.label}
                onClick={() => setActiveSubTab(kpi.tab)}
                className="cursor-pointer transition hover:border-indigo-400 hover:bg-slate-800 focus-visible:ring-2 focus-visible:ring-indigo-400 flex min-w-0 flex-col items-center justify-between rounded-2xl border border-slate-700/80 bg-slate-800/80 p-3 text-center xl:min-w-[112px]"
              >
                <kpi.icon className={`mb-1 w-4 h-4 ${kpi.color}`} />
                <span className="block text-[10px] leading-tight text-slate-400 font-mono">{kpi.label}</span>
                <strong className={`mt-1 text-xl font-bold font-mono tabular-nums ${kpi.color}`}>
                  {kpi.value}
                </strong>
              </button>
            ))}
          </div>
        </div>

        {/* Subtab Navigation Bar */}
        <div className="relative z-10 mt-5 flex flex-nowrap items-center gap-1.5 overflow-x-auto border-t border-slate-800/80 pt-4 pb-1 text-xs font-medium">
          {subTabs.map(({ id, icon: Icon, label, count }) => {
            const isActive = activeSubTab === id;
            const tone =
              id === "UNIVERSAL"
                ? isActive ? "bg-emerald-600 text-white" : "text-emerald-300"
                : id === "SIMULATOR"
                ? isActive ? "bg-amber-600 text-white" : "text-amber-300"
                : isActive ? "bg-indigo-600 text-white" : "text-slate-400";

            return (
              <button
                key={id}
                type="button"
                onClick={() => setActiveSubTab(id)}
                className={`flex h-9 shrink-0 cursor-pointer items-center gap-2 whitespace-nowrap rounded-lg px-3.5 transition-colors ${tone} ${
                  isActive ? "shadow-sm" : "hover:bg-slate-800 hover:text-white"
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                {label}
                {count !== null && (
                  <span className={`rounded-full px-1.5 py-0.5 text-[10px] tabular-nums ${isActive ? "bg-white/20" : "bg-slate-800"}`}>
                    {count}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Filter Bar */}
      {showFilters && (
      <div className="flex flex-col gap-3 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3 shadow-sm md:flex-row md:items-center md:justify-between">
        <div className="relative w-full min-w-0 md:max-w-sm md:flex-1">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search name, device code or building..."
            className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 pl-9 pr-3 text-xs text-slate-900 dark:text-white placeholder-slate-400 focus:outline-none focus:ring-1 focus:ring-indigo-500"
          />
        </div>

        <div className="flex flex-nowrap items-center gap-2 overflow-x-auto md:shrink-0">
          {["ALL", "Tulu Awulia (Main)", "Masha Campus"].map((cmp) => (
            <button
              key={cmp}
              type="button"
              onClick={() => setSelectedCampus(cmp as any)}
              className={`h-9 shrink-0 cursor-pointer whitespace-nowrap rounded-lg px-3 text-xs font-medium transition-colors ${
                selectedCampus === cmp
                  ? "bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900"
                  : "text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
              }`}
            >
              {cmp}
            </button>
          ))}
          <span className="shrink-0 whitespace-nowrap pl-2 text-xs tabular-nums text-slate-400">
            {resultCount} of {totalCount}
          </span>
          {hasFilters && (
            <button type="button" onClick={clearFilters} className="shrink-0 cursor-pointer text-xs font-medium text-indigo-500 hover:underline">
              Clear
            </button>
          )}
        </div>
      </div>
      )}

      {/* TAB 1: SECURITY CAMERAS & AI VISION */}
      {activeSubTab === "CAMERAS" && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {filteredCameras.length === 0 &&
            emptyState("No cameras to show", hasFilters ? "Nothing matches your search or campus." : "No camera feeds were loaded. Try Refresh.", hasFilters)}
          {filteredCameras.map((cam) => (
            <div
              key={cam.id}
              className="min-w-0 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden shadow-sm transition hover:-translate-y-0.5 hover:shadow-lg motion-reduce:transform-none flex flex-col justify-between"
            >
              {/* Camera Video Simulation Box */}
              <div className="relative aspect-video bg-slate-950 overflow-hidden group">
                <img
                  src={cam.streamUrl}
                  alt={cam.name}
                  className="w-full h-full object-cover opacity-80 group-hover:opacity-95 transition-opacity duration-300"
                />

                {/* Scanline / Grid overlay */}
                <div className="absolute inset-0 bg-gradient-to-t from-slate-950/90 via-transparent to-slate-950/60 pointer-events-none" />

                {/* Live Badge & Timestamp */}
                <div className="absolute top-3 left-3 right-14 flex flex-wrap items-center gap-2 z-10">
                  <span className={`whitespace-nowrap px-2 py-0.5 rounded text-[10px] font-mono font-bold text-white flex items-center gap-1.5 shadow ${cam.status === "ONLINE" ? "bg-red-600" : "bg-slate-600"}`}>
                    <span className="w-1.5 h-1.5 rounded-full bg-white animate-pulse" />
                    {cam.status === "ONLINE" ? "LIVE REC" : cam.status}
                  </span>
                  <span className="whitespace-nowrap font-mono tabular-nums text-[10px] text-white/90 bg-black/60 px-2 py-0.5 rounded backdrop-blur-xs">
                    {cam.fps} FPS · {cam.resolution}
                  </span>
                </div>

                <div className="absolute top-3 right-3 z-10">
                  <button
                    type="button"
                    onClick={() => setActiveCameraModal(cam)}
                    className="cursor-pointer p-1.5 rounded-lg bg-black/60 text-white hover:bg-black/90 transition backdrop-blur-xs"
                    title="Fullscreen Feed"
                    aria-label="Fullscreen Feed"
                  >
                    <Maximize2 className="w-3.5 h-3.5" />
                  </button>
                </div>

                {/* AI Detection Overlay Tags */}
                {cam.aiObjectDetection && (
                  <div className="absolute bottom-3 left-3 right-3 z-10 flex flex-wrap items-center justify-between gap-2 text-[10px] font-mono text-white">
                    <div className="flex items-center gap-1.5 bg-black/70 px-2 py-1 rounded backdrop-blur-xs border border-white/10">
                      <Sparkles className="w-3 h-3 shrink-0 text-emerald-400" />
                      <span className="tabular-nums">
                        AI Vision: {cam.aiObjectDetection.peopleCount} Pedestrians ·{" "}
                        {cam.aiObjectDetection.vehiclesCount} Vehicles
                      </span>
                    </div>

                    {cam.motionDetected && (
                      <span className="px-2 py-0.5 rounded bg-amber-500/80 text-white font-bold animate-pulse">
                        MOTION DETECTED
                      </span>
                    )}
                  </div>
                )}
              </div>

              {/* Feed Meta Details */}
              <div className="p-5 space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h3 className="font-bold text-slate-900 dark:text-white text-sm">{cam.name}</h3>
                    <p className="text-xs text-slate-400">{cam.amharicName}</p>
                  </div>
                  <span className="shrink-0 whitespace-nowrap font-mono text-[11px] text-slate-500 bg-slate-100 dark:bg-slate-800 px-2 py-0.5 rounded">
                    {cam.deviceCode}
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-2 text-xs text-slate-600 dark:text-slate-300 pt-1">
                  <div className="min-w-0">
                    <span className="text-slate-400 block text-[10px]">Zone / Location:</span>
                    <span className="font-medium truncate block">{cam.roomOrZone}</span>
                  </div>
                  <div className="min-w-0">
                    <span className="text-slate-400 block text-[10px]">Campus & Block:</span>
                    <span className="font-medium truncate block">
                      {cam.campus} · {cam.buildingBlock}
                    </span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 text-xs pt-3 border-t border-slate-100 dark:border-slate-800">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 font-mono tabular-nums text-[11px] text-slate-400">
                    <span className="whitespace-nowrap">IP: {cam.ipAddress}</span>
                    <span className="whitespace-nowrap">MAC: {cam.macAddress}</span>
                  </div>

                  <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-400">
                    {cam.protocol}
                  </span>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* TAB 2: IoT TELEMETRY & MICRO-SENSORS */}
      {activeSubTab === "TELEMETRY" && (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {filteredDevices.length === 0 &&
            emptyState("No devices to show", hasFilters ? "Nothing matches your search or campus." : "No devices were loaded. Try Refresh.", hasFilters)}
          {filteredDevices.map((dev) => (
            <div
              key={dev.id}
              className="min-w-0 p-5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-sm flex flex-col justify-between"
            >
              <div>
                <div className="flex items-start justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <div className="w-8 h-8 shrink-0 rounded-lg bg-indigo-50 dark:bg-indigo-950/40 border border-indigo-200 dark:border-indigo-800 flex items-center justify-center text-indigo-600 dark:text-indigo-400">
                      {dev.deviceType === "ENVIRONMENTAL_SENSOR" && <Activity className="w-4 h-4" />}
                      {dev.deviceType === "FIRE_SMOKE_DETECTOR" && <Flame className="w-4 h-4" />}
                      {dev.deviceType === "RFID_GATE_TURNSTILE" && <Lock className="w-4 h-4" />}
                      {dev.deviceType === "SMART_POWER_METER" && <Zap className="w-4 h-4" />}
                      {dev.deviceType === "RFID_STORE_SCANNER" && <Radio className="w-4 h-4" />}
                    </div>
                    <div className="min-w-0">
                      <h3 className="font-bold text-slate-900 dark:text-white text-sm leading-tight">
                        {dev.name}
                      </h3>
                      <span className="font-mono text-[10px] text-slate-400 block mt-0.5">
                        {dev.deviceCode}
                      </span>
                    </div>
                  </div>

                  <span className={`inline-flex shrink-0 items-center gap-1 text-[10px] font-bold ${statusTone(dev.status)}`}>
                    <span className="w-1.5 h-1.5 rounded-full bg-current" />
                    {dev.status}
                  </span>
                </div>

                <div className="mt-3 text-xs text-slate-500 dark:text-slate-400">
                  {dev.roomOrZone} · {dev.buildingBlock}
                </div>

                {/* Telemetry Sensor Readout Grid */}
                <div className="mt-4 grid grid-cols-2 sm:grid-cols-3 gap-2 bg-slate-50 dark:bg-slate-800/40 p-3 rounded-2xl border border-slate-200 dark:border-slate-800">
                  {dev.telemetry.map((t, idx) => (
                    <div key={idx} className="min-w-0 text-center p-1.5">
                      <span className="text-[10px] text-slate-400 block truncate">{t.metric}</span>
                      <strong className="text-sm font-mono font-bold text-slate-900 dark:text-white tabular-nums block mt-0.5">
                        {t.value} <span className="text-[10px] font-normal text-slate-400">{t.unit}</span>
                      </strong>
                    </div>
                  ))}
                </div>

                {/* Signal & Firmware */}
                <div className="mt-3 grid grid-cols-2 gap-2 text-[11px] text-slate-400 font-mono tabular-nums">
                  <div>Proto: {dev.protocol}</div>
                  <div className="text-right">Signal: {dev.signalDbm || -50} dBm</div>
                </div>
              </div>

              {/* Relay Actuator Button */}
              {dev.relayState && (
                <div className="mt-4 pt-3 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs">
                    <span className="text-slate-400 block text-[10px]">Actuator State:</span>
                    <strong
                      className={`font-mono text-xs font-bold ${
                        dev.relayState === "LOCKED" || dev.relayState === "SIREN_ON"
                          ? "text-red-600 dark:text-red-400"
                          : "text-emerald-600 dark:text-emerald-400"
                      }`}
                    >
                      {dev.relayState}
                    </strong>
                  </div>

                  <button
                    type="button"
                    onClick={() => handleToggleRelay(dev.id, dev.relayState)}
                    className="cursor-pointer whitespace-nowrap inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-900 hover:bg-slate-800 text-white dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-slate-200 transition-colors shadow-xs"
                  >
                    <Power className="w-3.5 h-3.5" />
                    Toggle Relay
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {/* TAB 3: BIOMETRIC GATE ACCESS & ATTENDANCE */}
      {activeSubTab === "BIOMETRIC" && (
        <div className="min-w-0 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden shadow-sm">
          <div className="p-5 pr-4 sm:pr-6 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/40 flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
            <div className="min-w-0">
              <h3 className="font-bold text-slate-900 dark:text-white text-sm flex items-start gap-2">
                <Fingerprint className="w-4 h-4 mt-0.5 shrink-0 text-indigo-600 dark:text-indigo-400" />
                Live Biometric Attendance & Security Gate Ingress Ledger
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Integrated facial recognition scanners and Mifare RFID turnstile telemetry across campus gates.
              </p>
            </div>
            {biometrics.length > 0 && (
              <button
                type="button"
                onClick={() => handleSimulateHardwareTap()}
                disabled={devices.length === 0}
                className="self-start md:self-auto shrink-0 cursor-pointer whitespace-nowrap inline-flex items-center gap-1.5 px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-xs font-medium transition shadow-xs disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Fingerprint className="w-3.5 h-3.5" />
                Simulate Gate Tap
              </button>
            )}
          </div>

          {biometrics.length === 0 ? (
            <div className="flex flex-col items-center px-6 py-12 text-center">
              <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-indigo-50 dark:bg-indigo-950/40 text-indigo-600 dark:text-indigo-400">
                <Fingerprint className="w-6 h-6" />
              </div>
              <h4 className="mt-3 text-sm font-bold text-slate-900 dark:text-white">No gate access records</h4>
              <p className="mt-1 max-w-sm text-xs text-slate-500 dark:text-slate-400">
                {devices.length === 0
                  ? "No devices are loaded, so a gate tap cannot be simulated yet."
                  : "Gate scans will appear here. You can simulate one to test the ledger."}
              </p>
              <button
                type="button"
                onClick={() => handleSimulateHardwareTap()}
                disabled={devices.length === 0}
                className="mt-4 cursor-pointer whitespace-nowrap inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 transition hover:bg-slate-100 dark:hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Fingerprint className="w-3.5 h-3.5" />
                Simulate Gate Tap
              </button>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[860px] text-left text-xs">
                <thead className="whitespace-nowrap bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400 font-medium">
                  <tr>
                    <th className="py-3 px-4">Timestamp</th>
                    <th className="py-3 px-4">Subject Name & Role</th>
                    <th className="py-3 px-4">Gate Location</th>
                    <th className="py-3 px-4">Biometric Method</th>
                    <th className="py-3 px-4 text-center">Match Confidence</th>
                    <th className="py-3 px-4 text-right">Access Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-slate-700 dark:text-slate-300">
                  {biometrics.map((ev) => (
                    <tr key={ev.id} className="hover:bg-slate-50/60 dark:hover:bg-slate-800/40 transition-colors">
                      <td className="whitespace-nowrap py-3 px-4 font-mono tabular-nums text-[11px] text-slate-500">
                        {ev.timestamp}
                      </td>

                      <td className="py-3 px-4">
                        <strong className="text-slate-900 dark:text-white font-medium block">{ev.userName}</strong>
                        <span className="text-[10px] text-slate-400 font-mono">{ev.userRole}</span>
                      </td>

                      <td className="py-3 px-4">
                        <span className="font-medium text-slate-800 dark:text-slate-200 block">{ev.gateName}</span>
                        <span className="whitespace-nowrap text-[10px] text-slate-400 font-mono">
                          Device: {ev.deviceCode}
                        </span>
                      </td>

                      <td className="whitespace-nowrap py-3 px-4">
                        <span className="px-2 py-0.5 rounded text-[10px] font-mono font-medium bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
                          {ev.method.replace("_", " ")}
                        </span>
                      </td>

                      <td className="py-3 px-4 text-center font-mono tabular-nums font-bold text-slate-900 dark:text-white">
                        {ev.matchedScorePercent}%
                      </td>

                      <td className="whitespace-nowrap py-3 px-4 text-right">
                        {ev.authStatus === "GRANTED" ? (
                          <span className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-600 dark:text-emerald-400">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            Access Granted
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-[11px] font-bold text-red-600 dark:text-red-400">
                            <ShieldAlert className="w-3.5 h-3.5" />
                            Denied / Locked
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* TAB 4: EDGE HARDWARE ALERTS */}
      {activeSubTab === "ALERTS" && (
        <div className="space-y-3">
          {alerts.length === 0 && emptyState("No hardware alerts", "Nothing to review right now. Use Refresh to check again.", false)}
          {alerts.map((al) => (
            <div
              key={al.id}
              className={`p-5 rounded-2xl border transition-all flex flex-col md:flex-row md:items-center justify-between gap-4 ${
                al.severity === "CRITICAL" || al.severity === "EMERGENCY"
                  ? "bg-red-50/80 dark:bg-red-950/20 border-red-200 dark:border-red-900/60"
                  : al.severity === "WARNING"
                  ? "bg-amber-50/80 dark:bg-amber-950/20 border-amber-200 dark:border-amber-900/60"
                  : "bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800"
              }`}
            >
              <div className="flex min-w-0 items-start gap-3">
                <div
                  className={`p-2 rounded-lg mt-0.5 shrink-0 ${
                    al.severity === "CRITICAL" || al.severity === "EMERGENCY"
                      ? "bg-red-100 text-red-600 dark:bg-red-900/40 dark:text-red-400"
                      : al.severity === "WARNING"
                      ? "bg-amber-100 text-amber-600 dark:bg-amber-900/40 dark:text-amber-400"
                      : "bg-blue-100 text-blue-600 dark:bg-blue-900/40 dark:text-blue-400"
                  }`}
                >
                  <AlertTriangle className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`text-[10px] font-bold px-2 py-0.5 rounded font-mono ${
                        al.severity === "CRITICAL"
                          ? "bg-red-600 text-white"
                          : al.severity === "WARNING"
                          ? "bg-amber-600 text-white"
                          : "bg-blue-600 text-white"
                      }`}
                    >
                      {al.severity}
                    </span>
                    <h4 className="font-bold text-slate-900 dark:text-white text-sm">{al.title}</h4>
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-300 mt-1">{al.message}</p>
                  <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-400 font-mono tabular-nums mt-2">
                    <span>Node: {al.deviceCode}</span>
                    <span>·</span>
                    <span>{al.zone}</span>
                    <span>·</span>
                    <span>{al.timestamp}</span>
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0 pr-4 sm:pr-6 md:pr-0">
                {al.isAcknowledged ? (
                  <span className="text-xs text-slate-400 font-medium flex items-center gap-1">
                    <CheckCircle2 className="w-4 h-4 text-emerald-500" />
                    Acknowledged by {al.acknowledgedBy}
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() => handleAcknowledgeAlert(al.id)}
                    className="cursor-pointer whitespace-nowrap px-3 py-1.5 bg-slate-900 hover:bg-slate-800 text-white dark:bg-white dark:text-slate-900 dark:hover:bg-slate-100 rounded-lg text-xs font-semibold shadow-xs transition"
                  >
                    Acknowledge Alert
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* TAB 5: HARDWARE SIGNAL SIMULATOR (CREATIVE LAB) */}
      {activeSubTab === "SIMULATOR" && (
        <div className="bg-white dark:bg-slate-900 p-5 sm:p-6 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm space-y-6">
          <div>
            <h3 className="font-bold text-slate-900 dark:text-white text-base flex items-center gap-2">
              <Sliders className="w-5 h-5 shrink-0 text-amber-500" />
              Interactive Hardware Signal Ingestion Simulator
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              Simulate real-world IoT telemetry injections, smoke detection thresholds, and door barrier triggers without physical test hardware.
            </p>
            <p className="mt-2 rounded-lg bg-amber-50 dark:bg-amber-950/30 px-3 py-2 text-xs text-amber-800 dark:text-amber-300">
              The button records a granted gate entry under your name. The slider value is not sent yet.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="min-w-0">
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Target Edge Node
              </label>
              <select
                value={simulatedDevice}
                onChange={(e) => setSimulatedDevice(e.target.value)}
                className="w-full cursor-pointer px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white"
              >
                {devices.map((d) => (
                  <option key={d.id} value={d.id}>
                    [{d.deviceCode}] {d.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium tabular-nums text-slate-700 dark:text-slate-300 mb-1">
                Simulated Metric Reading: {simMetricValue}°C / ppm
              </label>
              <input
                type="range"
                min="10"
                max="80"
                value={simMetricValue}
                onChange={(e) => setSimMetricValue(parseInt(e.target.value))}
                className="w-full cursor-pointer accent-indigo-600 mt-2"
              />
            </div>

            <div className="flex items-end">
              <button
                type="button"
                onClick={handleSimulateHardwareTap}
                className="w-full cursor-pointer px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-xs font-bold transition shadow-xs flex items-center justify-center gap-2"
              >
                <Radio className="w-4 h-4" />
                Record Test Gate Entry
              </button>
            </div>
          </div>
        </div>
      )}

      {/* TAB 6: UNIVERSAL DEVICE CONNECTOR */}
      {activeSubTab === "UNIVERSAL" && <UniversalHardwarePanel />}

      {/* FULLSCREEN CAMERA MODAL */}
      <AnimatePresence>
        {activeCameraModal && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/85 backdrop-blur-md">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="w-full max-w-4xl max-h-[92vh] overflow-y-auto bg-slate-900 rounded-2xl shadow-2xl border border-slate-800 text-white"
            >
              <div className="p-4 border-b border-slate-800 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <h3 className="font-bold text-base flex items-center gap-2">
                    <Video className="w-5 h-5 shrink-0 text-emerald-400" />
                    {activeCameraModal.name}
                  </h3>
                  <span className="break-all text-xs text-slate-400 font-mono">
                    RTSP Stream: rtsp://10.140.10.101:554/live/ch0 · {activeCameraModal.resolution}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveCameraModal(null)}
                  aria-label="Close"
                  className="shrink-0 cursor-pointer p-1 rounded-lg text-slate-400 hover:text-white transition"
                >
                  ✕
                </button>
              </div>

              <div className="relative aspect-video bg-black flex items-center justify-center">
                <img
                  src={activeCameraModal.streamUrl}
                  alt={activeCameraModal.name}
                  className="w-full h-full object-cover"
                />
                <div className="absolute top-4 left-4 bg-red-600 px-2 py-0.5 rounded text-xs font-bold font-mono">
                  LIVE 4K PTZ
                </div>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}